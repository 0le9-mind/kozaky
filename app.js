// Серце гри на телефоні: зв'язок із Telegram, мова, дії гравця й оновлення екрана.
// Самі екрани — у screens.js, правила — у game.js, зв'язок із базою — у firebase.js.

import { screen } from './screens.js';

const config = await import('./config.js').catch((error) => ({ mistake: error }));

const LANGUAGES = {
  uk: 'Українська', en: 'English', es: 'Español', fr: 'Français', de: 'Deutsch', pt: 'Português', ru: 'Русский', it: 'Italiano',
  el: 'Ελληνικά', tr: 'Türkçe', ar: 'العربية', hi: 'हिन्दी', zh: '中文', ja: '日本語', ko: '한국어',
};

// ───────────────────────── Telegram ─────────────────────────

const tg = window.Telegram?.WebApp;
const user = tg?.initDataUnsafe?.user; // поза Telegram його немає, але гра працює і в браузері
const since = (version) => Boolean(user && tg.isVersionAtLeast(version));
const buzz = (kind) => since('6.1') && (kind === 'tap' ? tg.HapticFeedback.selectionChanged() : tg.HapticFeedback.notificationOccurred(kind));

const bot = String(config.BOT_USERNAME ?? '').trim().replace(/^(https?:\/\/)?(t\.me\/)?@?/i, '');
const miniApp = String(config.MINI_APP_SHORT_NAME ?? '').trim();
/** Посилання, яке відкриває гру: room_КОД веде в кімнату, claim_КОД повертає старий баланс. */
const linkTo = (start) => (bot ? `https://t.me/${bot}${miniApp && `/${miniApp}`}` : location.origin + location.pathname) + `?startapp=${start}`;

function dressTelegram() {
  if (!user) return;
  tg.ready();
  tg.expand();
  if (since('6.1')) tg.BackButton.onClick(() => (state.sheet ? actions.shut() : actions.back()));
  if (since('6.9')) { tg.setHeaderColor('#0d1420'); tg.setBackgroundColor('#0d1420'); }
  if (since('7.7')) tg.disableVerticalSwipes();
  if (since('7.10')) tg.setBottomBarColor('#0d1420');
}

// ───────────────────────── Сховище ─────────────────────────
// Ключ гравця лежить у хмарі Telegram, тому той самий гаманець відкриється й на
// новому телефоні. Копія в браузері — на випадок, якщо хмари немає.

const mine = (key) => `${key}:${user?.id ?? 'browser'}`;
const local = {
  get(key) { try { return localStorage.getItem(mine(key)); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(mine(key), value); } catch { /* сховище вимкнено */ } },
};
const cloud = (method, ...args) => new Promise((ok, fail) => {
  setTimeout(() => fail(new Error('app.offline')), 8_000);
  tg.CloudStorage[method](...args, (error, value) => (error ? fail(new Error('app.offline', { cause: error })) : ok(value)));
});
const vault = {
  async get(key) {
    const copy = local.get(key);
    if (!since('6.9')) return copy;
    let kept = null;
    // Якщо хмара не відповіла, краще спробувати ще раз, ніж завести другий порожній гаманець
    try { kept = (await cloud('getItem', key)) || ''; } catch (error) { if (!copy) throw error; }
    // У нового бота й хмара нова: переносимо туди ключ, щоб гаманець відкрився і на інших пристроях
    if (kept === '' && copy) cloud('setItem', key, copy).catch(() => {});
    return kept || copy;
  },
  async set(key, value) { local.set(key, value); if (since('6.9')) await cloud('setItem', key, value); },
};

// ───────────────────────── Стан ─────────────────────────

let words = {};
let ukrainian = {};
const t = (key, values = {}) => (words[key] ?? key).replace(/\{(\w+)\}/g, (_, name) => values[name] ?? '');

const state = {
  t, lang: 'uk', languages: LANGUAGES, suggest: null,
  me: { name: user ? [user.first_name, user.last_name].filter(Boolean).join(' ').slice(0, 64) : local.get('name') ?? '', photo: /^https:\/\/t\.me\/i\/userpic\//.test(user?.photo_url) ? user.photo_url : null },
  status: 'loading', // loading — під'єднуємось, ready — готово, setup — config.js ще порожній, broken — помилка
  problem: null, online: true, canPractice: config.PRACTICE !== false,
  wallet: null, room: null, last: local.get('room'),
  sheet: null, toast: null, pick: null, mode: 'check', busy: false, drafts: {},
};
let link = null; // спільна гра
let practice = null; // тренування з ботами
let afterName = null; // що зробити, коли гравець назве себе (лише поза Telegram)

async function speak(lang) {
  const load = async (code) => (await fetch(`${code}.json`)).json();
  if (!ukrainian['app.title']) ukrainian = await load('uk');
  words = lang === 'uk' ? ukrainian : { ...ukrainian, ...await load(lang) };
  state.lang = lang;
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  document.title = t('app.title');
}

// ───────────────────────── Малювання ─────────────────────────

const root = document.getElementById('app');
const sketch = document.createElement('template');
let planned = false;

function show() {
  if (planned) return;
  planned = true;
  setTimeout(draw);
}

function draw() {
  planned = false;
  // чат лишається внизу, якщо його не прогорнули вгору
  const tails = [...root.querySelectorAll('[data-tail]')].filter((list) => list.scrollHeight - list.scrollTop - list.clientHeight < 50);
  const known = new Set(root.querySelectorAll('[data-tail]'));
  sketch.innerHTML = screen(state).text.replace(/>\s+</g, '><');
  morph(root, sketch.content);
  for (const list of root.querySelectorAll('[data-tail]')) if (tails.includes(list) || !known.has(list)) list.scrollTop = list.scrollHeight;
  if (since('6.1')) tg.BackButton[state.room || state.sheet ? 'show' : 'hide']();
  tick();
}

/** Перенести на екран лише те, що змінилося: анімації не смикаються, текст у полях не губиться. */
function morph(from, to) {
  const next = [...to.childNodes];
  const wanted = new Set(next.map((node) => node.dataset?.key));
  const keyed = new Map([...from.children].filter((node) => node.dataset.key).map((node) => [node.dataset.key, node]));
  for (const [key, node] of keyed) if (!wanted.has(key)) node.remove();
  next.forEach((node, i) => {
    const key = node.dataset?.key;
    let old = from.childNodes[i];
    const twin = key && keyed.get(key);
    if (twin && twin !== old) { from.insertBefore(twin, old ?? null); old = twin; }
    if (!old) from.append(node);
    else if (old.nodeName !== node.nodeName || old.dataset?.key !== key) {
      if (key) from.insertBefore(node, old); else old.replaceWith(node);
    } else if (node.nodeType === Node.TEXT_NODE) { if (old.data !== node.data) old.data = node.data; } else {
      for (const { name } of [...old.attributes]) if (!node.hasAttribute(name)) old.removeAttribute(name);
      for (const { name, value } of node.attributes) if (old.getAttribute(name) !== value) old.setAttribute(name, value);
      morph(old, node);
    }
  });
  while (from.childNodes.length > next.length) from.lastChild.remove();
}

/** Свічка догорає: щомиті оновлюємо лише її. */
function tick() {
  for (const candle of root.querySelectorAll('.candle')) {
    const { from, until } = candle.dataset;
    const left = Math.max(0, until - (state.room?.now() ?? 0));
    const seconds = Math.ceil(left / 1000);
    candle.style.setProperty('--left', Math.min(1, left / (until - from)));
    candle.classList.toggle('low', seconds <= 10);
    candle.lastElementChild.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  }
}

function toast(text) {
  state.toast = { text, id: (state.toast?.id ?? 0) + 1 };
  const { id } = state.toast;
  setTimeout(() => { if (state.toast?.id === id) { state.toast = null; show(); } }, 2_800);
  show();
}
function openSheet(name, more) {
  state.sheet = { name, ...more };
  show();
  setTimeout(() => root.querySelector('.sheet')?.focus()); // щоб клавіатура й читач екрана були вже у вікні
}

// ───────────────────────── Кімнати ─────────────────────────

const remember = (code) => { state.last = code; local.set('room', code ?? ''); };

function enterRoom(home, code) {
  state.room?.close();
  Object.assign(state, { room: home.openRoom(code, roomChanged), sheet: null, pick: null, drafts: {} });
  seen = {};
  if (!home.practice) { remember(code); keepRoom(code); }
  roomChanged();
}

function goHome() {
  state.room?.close();
  practice = null;
  Object.assign(state, { room: null, sheet: null, wallet: link?.wallet ?? null });
  if (since('6.2')) tg.disableClosingConfirmation();
  show();
}

// Кімнати, у яких я був: старі прибираємо з бази, щоб вона не розросталася
function keepRoom(code) {
  const rooms = { ...JSON.parse(local.get('rooms') || '{}'), [code]: Date.now() };
  local.set('rooms', JSON.stringify(rooms));
}
async function sweepRooms() {
  const rooms = JSON.parse(local.get('rooms') || '{}');
  for (const [code, at] of Object.entries(rooms)) if (await link.forgetRoom(code, at).catch(() => false)) delete rooms[code];
  local.set('rooms', JSON.stringify(rooms));
}

let seen = {}; // що вже показали: фазу, картку ролі, мою загибель

/** Стан кімнати змінився: помітити важливе й перемалювати. */
function roomChanged() {
  const { room } = state;
  if (!room) return;
  show();
  const { phase, k, g, card } = room;
  const moment = `${g?.at} ${k} ${phase}`;
  if (room.pub && seen.moment !== moment) {
    const first = !seen.moment;
    window.scrollTo(0, 0);
    Object.assign(state, { pick: null, mode: 'check' });
    const { name, opened } = state.sheet ?? {};
    // відкрита картка не світить роллю, поки телефон лежить на столі; закрита чекає, доки її торкнуться
    if (['settings', 'person', 'confirm'].includes(name) || (name === 'card' && (opened || !g || phase === 'over'))) state.sheet = null;
    if (!first) buzz(phase === 'over' ? 'success' : 'warning');
    if (since('6.2')) tg[g && phase !== 'over' && room.alive ? 'enableClosingConfirmation' : 'disableClosingConfirmation']();
    seen.moment = moment;
  }
  if (room.pub === null && state.last === room.code) remember(null);
  // роздали ролі — показати мою картку, але лише раз за партію
  const deal = `${room.code} ${g?.at}`;
  if (g && card && room.alive && phase !== 'over' && seen.deal !== deal && local.get('card') !== deal) {
    seen.deal = deal; // пам'ятаємо й тут: сховище браузера буває вимкнене
    local.set('card', deal);
    openSheet('card');
  }
}

// ───────────────────────── Дії ─────────────────────────
// Дія повертає false, якщо не вийшло; тоді гравець побачить коротке повідомлення.

/** Поза Telegram ім'я невідоме, тож спершу питаємо його. */
function named(action) {
  if (state.me.name) return action();
  afterName = action;
  return openSheet('name');
}
const ask = (heading, text, action, look) => openSheet('confirm', { heading, text, action, look });
const shutting = (work) => { state.sheet = null; show(); return work; };
let tuned = Promise.resolve();
/** Налаштування міняємо по черзі, щоб швидкі натискання не скасовували одне одного. */
function tune(change) {
  const job = () => state.room.configure({ ...state.room.pub.cfg, ...change(state.room.pub.cfg) });
  tuned = tuned.then(job, job);
  return tuned;
}

const actions = {
  open(name) {
    openSheet(name);
    if (name === 'top') (practice ?? link).top().then((rows) => { if (state.sheet?.name === 'top') openSheet('top', { rows }); }, (error) => { console.error(error); state.sheet = null; toast(`${t('app.failed')} [${String(error?.message ?? error).slice(0, 120)}]`); });
  },
  shut() { state.sheet = null; show(); },
  person(username) {
    if (!/^\w{4,32}$/.test(username)) return;
    const address = `https://t.me/${username}`;
    if (user) tg.openTelegramLink(address); else window.open(address, '_blank', 'noopener');
  },
  back() {
    const { room, sheet } = state;
    if (sheet && sheet.name !== 'menu') return actions.shut();
    if (room?.g && room.phase !== 'over' && room.alive) return ask(t('room.leave.title'), t(practice ? 'settings.stop.text' : 'room.leave.text'), 'home');
    return goHome();
  },
  home: goHome,
  retry: () => location.reload(),
  async speak(lang) {
    await speak(lang);
    local.set('lang', lang);
    Object.assign(state, { suggest: null, sheet: null });
    show();
  },

  // головна
  create: () => named(async () => {
    const code = await link.createRoom(state.me.name, state.me.photo);
    if (!code) return false;
    return enterRoom(link, code);
  }),
  enter: (code) => enterRoom(link, code),
  practice: () => named(async () => {
    const { Practice } = await import('./demo.js');
    practice = new Practice(() => state.me, t);
    practice.onWallet((wallet) => { state.wallet = wallet; show(); });
    enterRoom(practice, await practice.createRoom());
  }),

  // збір
  copy() {
    const address = linkTo(`room_${state.room.code}`);
    const copied = () => { state.sheet = null; buzz('success'); toast(t('lobby.copied')); };
    const otherwise = () => (oldCopy(address) ? copied() : openSheet('link', { link: address }));
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(address).then(copied, otherwise); else otherwise();
  },
  share() {
    const query = new URLSearchParams({ url: linkTo(`room_${state.room.code}`), text: t('lobby.invite') }).toString().replaceAll('+', '%20');
    if (user) tg.openTelegramLink(`https://t.me/share/url?${query}`); else window.open(`https://t.me/share/url?${query}`, '_blank', 'noopener');
  },
  sit: () => named(() => state.room.sit(state.me.name, state.me.photo)),
  async leave() {
    if (!await state.room.remove(state.room.seat)) return false;
    remember(null);
    return goHome();
  },
  start: () => state.room.start(),
  size: (step) => state.room.setSize(state.room.players.length + Number(step)),
  person: (seat) => openSheet('person', { seat }),
  makeHost: (seat) => shutting(state.room.makeHost(seat)),
  takeHost: () => state.room.makeHost(state.room.seat),
  remove: (seat) => shutting(state.room.remove(seat)),
  time(choice) {
    const [key, seconds] = choice.split(' ');
    return tune(() => ({ [key]: Number(seconds) }));
  },
  role: (role) => tune(({ off }) => ({ off: { ...off, [role]: !off?.[role] } })),
  stop() { ask(t('settings.stop'), t('settings.stop.text'), 'stopNow', 'red'); },
  stopNow: () => shutting(state.room.stop()),
  async again() {
    const { room } = state;
    const gone = room.players.filter((p) => !p.online); // хто пішов, звільняє місце й не отримає ролі
    if (!await room.again()) return false;
    for (const { seat } of gone) await room.remove(seat);
    return true;
  },

  // ніч, день, Рада
  flip() { state.sheet.opened = !state.sheet.opened; show(); },
  mode(mode) { state.mode = mode; show(); },
  pick(seat) { state.pick = seat; show(); },
  hunt: (seat) => state.room.act(seat),
  act: (kind) => state.room.act(state.pick, state.room.role === 'character' ? kind : undefined),
  skip: () => state.room.skipNight(),
  swear: (side) => state.room.swear(side),
  ready: () => state.room.ready(),
  vote: (seat) => (state.room.votes[state.room.seat]?.t === seat ? state.room.unvote() : state.room.vote(seat)),
  abstain: () => state.room.abstain(),
  unvote: () => state.room.unvote(),
  pipe: () => state.room.lightPipe(),
  judge: () => state.room.judge(state.pick),

  // лавка
  item: (item) => openSheet('item', { item }),
  async buy(item) {
    state.busy = true;
    show();
    let bought = false;
    try { bought = await (practice ?? link).buy(item); } finally { state.busy = false; show(); }
    if (!bought) return false;
    buzz('success');
    return toast(t('shop.bought', { item: t(`item.${item}.name`) }));
  },
};

const forms = {
  /** Код кімнати або ціле посилання на неї. */
  enter(text) {
    const code = (text.match(/room_(\w+)/)?.[1] ?? text).trim().toUpperCase();
    if (/^[A-Z2-9]{6,12}$/.test(code)) enterRoom(link, code); else toast(t('room.missing'));
  },
  name(text) {
    state.me.name = text.slice(0, 32);
    local.set('name', state.me.name);
    state.sheet = null;
    return afterName?.();
  },
  say: (text) => state.room.say(text),
  whisper: (text) => state.room.whisper(text),
};

function oldCopy(text) {
  const field = Object.assign(document.createElement('textarea'), { value: text, readOnly: true });
  field.style.cssText = 'position:fixed;opacity:0';
  document.body.append(field);
  field.select();
  try { return document.execCommand('copy'); } catch { return false; } finally { field.remove(); }
}

const running = new Set();
/** Виконати дію один раз, навіть якщо кнопку натиснули двічі поспіль. */
async function run(name, job) {
  if (running.has(name)) return true;
  running.add(name);
  document.body.classList.add('busy');
  let done = false;
  let why = 'app.failed';
  try { done = await job() !== false; } catch (error) { console.error(error); if (error.message === 'app.reopen') why = error.message; }
  running.delete(name);
  document.body.classList.toggle('busy', running.size > 0);
  if (!done) { buzz('error'); toast(t(why)); }
  return done;
}

document.addEventListener('click', (event) => {
  const { do: action, arg } = event.target.closest('[data-do]:not([disabled])')?.dataset ?? {};
  if (event.target.matches('[data-select]')) event.target.select();
  if (!action) return;
  buzz('tap');
  run(`${action} ${arg}`, () => actions[action](arg));
});
document.addEventListener('submit', async (event) => {
  event.preventDefault();
  const { form } = event.target.dataset;
  const field = event.target.elements.text;
  const text = field.value.trim();
  if (!text) return;
  field.value = '';
  delete state.drafts[form];
  if (!await run(`${form} ${text}`, () => forms[form](text)) && !field.value) field.value = text;
});
document.addEventListener('input', ({ target }) => { if (target.form) state.drafts[target.form.dataset.form] = target.value; });
document.addEventListener('keydown', ({ key }) => { if (key === 'Escape' && state.sheet) actions.shut(); });
// фото, яке не завантажилося, прибираємо: під ним є перша літера імені
document.addEventListener('error', ({ target }) => { if (target.closest?.('.avatar')) target.remove(); }, true);

// ───────────────────────── Запуск ─────────────────────────

async function connect() {
  Object.assign(state, { status: 'loading', problem: null });
  show();
  try {
    if (config.mistake instanceof SyntaxError) throw new Error(`У файлі config.js помилка (${config.mistake.message}). Відкрий setup.html і скопіюй config.js заново.`);
    if (config.mistake) throw config.mistake;
    if (!config.SERVERLESS && !config.FIREBASE_CONFIG?.apiKey) { Object.assign(state, { status: 'setup', problem: 'Для власника гри: відкрий setup.html поруч із цією сторінкою.' }); return; }
    const server = await import(config.SERVERLESS ? './serverless.js' : './firebase.js');
    link = await server.connect(config, vault);
    link.onOnline((online) => { state.online = online; show(); });
    link.onWallet((wallet) => { if (!practice) state.wallet = wallet; link.publish(state.me.name, state.me.photo, user?.username); show(); });
    state.status = 'ready';
    arrive().catch((error) => { console.error(error); toast(t('app.failed')); });
  } catch (error) {
    console.error(error);
    // TypeError — файл гри не завантажився; решта повідомлень — ключ перекладу або підказка власникові гри
    Object.assign(state, { status: 'broken', problem: t(error instanceof TypeError ? 'app.offline' : error.message) });
  } finally { show(); }
}

/** Гру відкрили за посиланням: зайти в кімнату або забрати старий баланс. */
async function arrive() {
  const start = tg?.initDataUnsafe?.start_param ?? new URLSearchParams(location.search).get('startapp') ?? '';
  const [, purpose, code] = start.match(/^(room|claim)_(\w+)$/) ?? [];
  if (purpose === 'room' && !state.room) enterRoom(link, code.toUpperCase());
  if (link.found) openSheet('claim', { found: link.found });
  if (purpose === 'claim' && local.get('claimed') !== code) {
    const found = await link.claim(code);
    openSheet('claim', { found });
    if (found) local.set('claimed', code);
  }
  sweepRooms();
}

async function launch() {
  dressTelegram();
  const spoken = local.get('lang');
  const native = (user?.language_code ?? '').slice(0, 2);
  if (!spoken && native !== 'uk' && LANGUAGES[native]) state.suggest = native;
  await speak(LANGUAGES[spoken] ? spoken : 'uk');
  setInterval(tick, 250);
  setInterval(() => { if (state.room) show(); }, 5_000); // хвилина без господаря минає тихо, а кнопка має з'явитися
  connect();
}
// мова не завантажилася — отже, зник зв'язок: підказуємо замість вічного «Запалюємо каганці…»
launch().catch(() => { root.querySelector('.hero p').textContent = 'Немає зв\'язку. Перевір інтернет і відкрий гру ще раз. (No connection)'; });
