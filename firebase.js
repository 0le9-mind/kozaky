// Зв'язок із Firebase: вхід гравця, кімнати, гаманець і хід гри.
//
// Сервера в цій версії немає. Ведучим по черзі стають телефони гравців: вони
// пропонують наступний крок, а правила бази (database.rules.json) приймають
// лише той, що справді випливає з ходів. Тому навіть якщо хтось підправить
// цей файл у себе, збрехати грі або підглянути ролі не вийде.

import {
  JOINS_AT, OTAMAN_MS, PRICES, RETHINK_MS, ROBBERS, Room, SEATS, SHUFFLE_MS, USUAL, VERDICT_MS,
  countVotes, deckFor, randomCode, rewardFor, roleOf, shuffle, winnerOf,
} from './game.js';

const SDK = 'https://www.gstatic.com/firebasejs/13.5.1';
const HELPER_MS = 1_500; // на скільки пізніше береться до справи наступний телефон
const OLD_ROOM_MS = 30 * 24 * 3600 * 1000;

const NOW = { '.sv': 'timestamp' }; // час і додавання рахує сам сервер Firebase
const add = (n) => ({ '.sv': { increment: n } });
const random = (n) => Math.floor((crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32) * n);
const inTime = (promise, ms = 10_000) => Promise.race([promise, new Promise((_, fail) => { setTimeout(() => fail(new Error('app.offline')), ms); })]);
const denied = (error) => /permission.denied/i.test(error?.message ?? '');

// ───────────────────────── Підключення ─────────────────────────

/** vault — сховище Telegram (або браузера), де лежить ключ гравця: { get, set }. */
export async function connect({ FIREBASE_CONFIG: config }, vault) {
  if (!config.databaseURL) throw new Error('У config.js бракує databaseURL. Створи Realtime Database і скопіюй firebaseConfig ще раз.');
  const [{ initializeApp }, auth, database] = await Promise.all(['app', 'auth', 'database'].map((part) => import(`${SDK}/firebase-${part}.js`)));
  app ??= initializeApp(config);
  let user;
  try { user = await signIn(auth, app, vault); } catch (error) { throw new Error(HINTS.find(([code]) => code.test(error.code))?.[1] ?? error.message); }
  const base = openBase(database, app, user, config.databaseURL);
  if (await base.read(`users/${base.uid}`) === undefined) throw new Error('База ще зачинена. Відкрий Realtime Database → Rules, встав туди вміст database.rules.json і натисни Publish.');
  return new Link(base);
}
let app;

// Найчастіші помилки налаштування — підказка для того, хто запускає гру
const HINTS = [
  [/operation-not-allowed|configuration-not-found|admin-restricted/, 'У Firebase не ввімкнено вхід. Відкрий Authentication → Sign-in method → Email/Password і ввімкни перший перемикач.'],
  [/api-key/, 'Неправильний apiKey у config.js. Скопіюй firebaseConfig ще раз: Project settings → General → Your apps.'],
  [/too-many-requests|quota/, 'app.crowd'],
  [/network/, 'app.offline'],
];

// Гравець нічого не вводить: гра сама створює йому випадковий обліковий запис
// і зберігає ключ у Telegram. Тому дукати не губляться на новому телефоні.
async function signIn(sdk, app, vault) {
  let auth;
  try { auth = sdk.initializeAuth(app, { persistence: [sdk.indexedDBLocalPersistence, sdk.browserLocalPersistence, sdk.inMemoryPersistence] }); } catch { auth = sdk.getAuth(app); }
  await auth.authStateReady();
  const saved = JSON.parse(await vault.get('account') ?? 'null');
  if (saved && auth.currentUser?.email === saved.email) return auth.currentUser;
  const key = saved ?? { email: `${randomCode(random, 24).toLowerCase()}@players.example.com`, password: randomCode(random, 40) };
  if (saved) {
    try { return (await sdk.signInWithEmailAndPassword(auth, key.email, key.password)).user; } catch (error) {
      if (!/invalid-credential|user-not-found|wrong-password/.test(error.code)) throw error;
    }
  } else await vault.set('account', JSON.stringify(key));
  return (await sdk.createUserWithEmailAndPassword(auth, key.email, key.password)).user;
}

function openBase(sdk, app, user, url) {
  const db = sdk.getDatabase(app);
  const at = (path) => sdk.ref(db, path);
  let offset = 0;
  sdk.onValue(at('.info/serverTimeOffset'), (snap) => { offset = snap.val() ?? 0; });
  return {
    uid: user.uid,
    now: () => Date.now() + offset,
    /** Стежити за вузлом. undefined означає, що правила не дозволяють його читати. */
    watch(path, show, { last } = {}) {
      return sdk.onValue(last ? sdk.query(at(path), sdk.orderByChild('at'), sdk.limitToLast(last)) : at(path), (snap) => show(snap.val()), () => show(undefined));
    },
    read: (path) => inTime(sdk.get(at(path)).then((snap) => snap.val(), (error) => { if (denied(error)) return undefined; throw error; })),
    /** Мій хід: на моєму екрані видно одразу. */
    send: (updates) => sdk.update(at('/'), updates).then(() => true, () => false),
    /** Крок ведучого: на екрані з'явиться, лише коли його приймуть правила. */
    async propose(updates) {
      const token = await inTime(user.getIdToken());
      const answer = await inTime(fetch(`${url.replace(/\/+$/, '')}/.json?print=silent&auth=${token}`, { method: 'PATCH', body: JSON.stringify(updates) }));
      return answer.ok;
    },
    /** Показувати, що я на зв'язку. Коли зв'язок зникне, Firebase сам запише час. */
    presence(path) {
      const quiet = (promise) => promise.catch(() => {});
      const off = sdk.onValue(at('.info/connected'), (snap) => {
        if (!snap.val()) return;
        quiet(sdk.onDisconnect(at(path)).set(NOW));
        quiet(sdk.set(at(path), true));
      });
      return () => { off(); quiet(sdk.onDisconnect(at(path)).cancel()); quiet(sdk.set(at(path), NOW)); };
    },
    online: (show) => sdk.onValue(at('.info/connected'), (snap) => show(snap.val() === true)),
    richest: async (count) => {
      // Читаємо весь рейтинг і сортуємо тут: так не потрібен індекс у правилах бази.
      const found = [];
      (await inTime(sdk.get(at('top')))).forEach((row) => { found.push({ uid: row.key, ...row.val() }); });
      return found.sort((a, b) => b.d - a.d).slice(0, count);
    },
  };
}

/** Усе, що потрібно екранам поза кімнатою. */
export class Link {
  #base;
  #wallet = null;
  #published = null;

  constructor(base) { this.#base = base; }
  get wallet() { return this.#wallet; }
  onOnline(show) { this.#base.online(show); }

  onWallet(show) {
    const { uid } = this.#base;
    this.#base.watch(`users/${uid}`, (wallet) => { this.#wallet = { d: 0, g: 0, w: 0, ladanka: 0, chalk: 0, pipe: 0, ...wallet }; show(this.#wallet); });
  }

  /** Записати себе в рейтинг, якщо сума або ім'я змінилися. */
  publish(name, photo, username) {
    const line = JSON.stringify([name, this.#wallet?.d, photo, username]);
    if (!name || !this.#wallet?.g || line === this.#published) return;
    this.#published = line;
    const short = { n: name, d: this.#wallet.d };
    const full = { ...short, ...(photo && { p: photo }), ...(username && { u: username }) };
    const path = `top/${this.#base.uid}`;
    // Якщо в базі ще старі правила, записуємо хоча б ім'я та дукати.
    this.#base.send({ [path]: full }).then((ok) => ok || this.#base.send({ [path]: short }));
  }
  async top() { return (await this.#base.richest(20)).map(({ uid, n, d, p, u }) => ({ n, d, p, u, me: uid === this.#base.uid })); }

  // Пишемо готові числа, а не «додай»: якщо зв'язок обірветься й запис піде вдруге, зайвого не купимо.
  buy(item) {
    const mine = `users/${this.#base.uid}`;
    return this.#base.send({ [`${mine}/d`]: this.#wallet.d - PRICES[item], [`${mine}/${item}`]: this.#wallet[item] + 1, [`${mine}/src`]: 'shop' });
  }

  /** Забрати старий баланс за таємним кодом. Повертає, що саме повернулося, або null. */
  async claim(code) {
    const old = await this.#base.read(`claims/${code}`);
    if (!old) return null;
    const mine = `users/${this.#base.uid}`;
    const back = Object.fromEntries(Object.entries(old).map(([what, count]) => [`${mine}/${what}`, add(count)]));
    return await this.#base.propose({ ...back, [`${mine}/src`]: code, [`claims/${code}`]: null }) ? old : null;
  }

  async createRoom(name, photo) {
    const { uid } = this.#base;
    const code = randomCode(random);
    const seat = { u: uid, n: name, ...(photo && { p: photo }) };
    const made = await this.#base.propose({ [`rooms/${code}/pub`]: { at: NOW, host: uid, cfg: USUAL, seats: { s1: seat }, who: { [uid]: 's1' } } });
    return made ? code : null;
  }
  openRoom(code, changed) { return new FirebaseRoom(this.#base, code, changed); }

  /** Прибрати за собою кімнати, у які вже місяць ніхто не заходив. */
  async forgetRoom(code, since) {
    if (since > this.#base.now() - OLD_ROOM_MS) return false;
    // якщо там без мене ще хтось грає, правила кімнату не віддадуть
    if (await this.#base.read(`rooms/${code}/pub/at`)) await this.#base.propose({ [`rooms/${code}`]: null });
    return true;
  }
}

// ───────────────────────── Кімната ─────────────────────────

export class FirebaseRoom extends Room {
  #base;
  #changed;
  #watching = new Map(); // назва → { path, off }
  #asked = new Set(); // про що вже питали базу в цій партії
  #timer;
  #busy = false;
  #retryAt = 0;
  #hurryAt = 0; // коли спробувати закінчити ніч раніше
  #votedIn = null;
  #closed = false;

  constructor(base, code, changed = () => {}) {
    super();
    this.#base = base;
    this.#changed = changed;
    this.uid = base.uid;
    this.code = code;
    this.#follow('pub', 'pub', (pub) => this.#receive(pub));
    this.#follow('chat', 'chat', (chat) => { this.chat = asList(chat); }, { last: 100 });
    this.#timer = setInterval(() => { this.#explore(); this.#lead(); }, 1000);
  }

  close() {
    this.#closed = true;
    clearInterval(this.#timer);
    this.#changed = () => {};
    for (const { off } of this.#watching.values()) off();
    this.#watching.clear();
  }

  now() { return this.#base.now(); }
  #path(path) { return path.startsWith('users/') ? path : `rooms/${this.code}/${path}`; }

  #receive(pub) {
    const before = this.g?.at;
    this.take(pub);
    if (this.g?.at !== before) {
      this.forget();
      this.#asked.clear();
      this.#hurryAt = 0;
      for (const name of [...this.#watching.keys()]) if (!['pub', 'chat', 'online'].includes(name)) this.#unfollow(name);
    }
    const here = `pub/on/${this.uid}`;
    if (!this.seat) this.#unfollow('online');
    else if (!this.#watching.has('online')) {
      this.#watching.set('online', { off() {} }); // presence() одразу змінює кімнату, тож сюди зайдемо ще раз
      this.#watching.set('online', { off: this.#base.presence(this.#path(here)) });
    } else if (typeof this.pub.on?.[this.uid] === 'number') this.#send({ [here]: true }); // гру закрито на іншому моєму пристрої, а тут — ні
    this.#explore();
    this.#lead();
  }

  #follow(name, path, show, options) {
    if (this.#watching.get(name)?.path === path) return;
    this.#unfollow(name);
    const off = this.#base.watch(this.#path(path), (value) => { show(value); this.#changed(); }, options);
    this.#watching.set(name, { path, off });
  }
  #unfollow(name) {
    this.#watching.get(name)?.off();
    this.#watching.delete(name);
  }

  // ───────────── Таємниці, які мені дозволено знати ─────────────

  /** Питає базу один раз за партію; якщо зник зв'язок — спробує ще. */
  async #once(key, job) {
    if (this.#asked.has(key)) return;
    this.#asked.add(key);
    const game = this.g.at;
    try {
      const keep = await job((path) => this.#base.read(this.#path(path)));
      if (this.g?.at !== game) return;
      keep?.();
      this.#explore();
      this.#changed();
    } catch { if (this.g?.at === game) this.#asked.delete(key); }
  }

  /** Дізнатися роль на місці. Якщо правила не дозволяють — нічого не станеться. */
  #learn(seat) {
    if (this.roles[seat]) return;
    this.#once(`role ${seat}`, async (read) => {
      const number = await read(`sec/q/${seat}`);
      const card = number && await read(`sec/p/${number}`);
      return () => { if (card) this.roles[seat] = card; };
    });
  }

  #explore() {
    const { g, seat, phase, k } = this;
    if (!g || phase === 'deal' || this.#closed) return;
    for (const [dead, { role }] of Object.entries(g.dead ?? {})) {
      if (role) this.roles[dead] = role;
      else this.#learn(dead); // роль загиблого відкрито всім
    }
    if (phase === 'over') {
      this.#once('everything', async (read) => {
        const sec = await read('sec');
        return () => {
          if (!sec?.q) return;
          this.roles = Object.fromEntries(Object.entries(sec.q).map(([s, number]) => [s, sec.p[number]]));
          this.sec = { roles: this.roles, act: sec.act ?? {}, traitor: sec.traitor ?? null };
        };
      });
      return;
    }
    if (!seat) return;
    if (!this.card) { this.#learn(seat); return; }
    const visible = this.role === 'robber' && this.alive ? ROBBERS.filter((r) => g.deck[r]) : [this.card];
    for (const card of visible) {
      const path = `sec/act/${k}/${card}`;
      if (this.#watching.get(card)?.path !== path) this.acts[card] = null;
      this.#follow(card, path, (act) => { this.acts[card] = act ?? null; });
    }
    if (this.role === 'robber') {
      for (const { seat: other } of this.players) this.#learn(other); // відкриються лише спільники
      if (this.alive) this.#follow('whispers', 'sec/rchat', (list) => { this.whispers = asList(list); }, { last: 100 });
      else this.#unfollow('whispers');
    }
    if (this.role === 'traitor') this.#follow('oath', 'sec/traitor', (side) => { this.oath = side ?? null; });
    for (let n = 1; n <= g.t.n; n += 1) if (n < g.t.n || phase !== 'night') this.#recall(`n${n}`);
    if (phase === 'vote' && this.alive && this.voiceless) this.#once(`skip ${k}`, async () => { await this.#offer({ [`sec/skip/${k}/${seat}`]: true }); });
  }

  /** Чим для мене скінчилася ніч k: чи не зірвали мій хід і кого я вивідав. */
  #recall(k) {
    this.#once(`stopped ${k}`, async (read) => {
      const answer = await read(`sec/stopped/${k}/${this.seat}`); // відповідь «можна читати» означає «так»
      return () => { this.stopped[k] = answer !== undefined; };
    });
    if (this.role !== 'character') return;
    this.#once(`check ${k}`, async (read) => {
      const act = await read(`sec/act/${k}/character`);
      if (act?.k !== 'check') return null;
      const known = await read('sec/known');
      const learned = known?.[act.t] || await this.#offer({ [`sec/known/${act.t}`]: k });
      return () => { this.checks[k] = { seat: act.t, ok: Boolean(learned) || Boolean(this.roles[act.t]) }; if (learned) this.#learn(act.t); };
    });
  }

  // ───────────── Ходи гравця ─────────────

  #full(updates) { return Object.fromEntries(Object.entries(updates).map(([path, value]) => [this.#path(path), value])); }
  #send(updates) { return this.#base.send(this.#full(updates)); }

  async sit(name, photo) {
    for (const seat of SEATS) {
      if (this.seat) return true;
      if (this.pub.seats?.[seat]) continue;
      if (await this.#offer({ [`pub/seats/${seat}`]: { u: this.uid, n: name, ...(photo && { p: photo }) }, [`pub/who/${this.uid}`]: seat })) return true;
    }
    return false;
  }
  remove(seat) {
    const { u } = this.pub.seats[seat];
    const others = this.players.filter((p) => p.seat !== seat);
    const heir = others.find((p) => p.online) ?? others[0];
    if (u === this.uid) this.#unfollow('online');
    return this.#offer({
      [`pub/seats/${seat}`]: null, [`pub/who/${u}`]: null,
      ...(u === this.uid && { [`pub/on/${u}`]: null }),
      ...(this.pub.host === u && heir && { 'pub/host': this.pub.seats[heir.seat].u }),
    });
  }
  makeHost(seat) { return this.#offer({ 'pub/host': this.pub.seats[seat].u }); }
  configure({ n, d, v, off = {} }) {
    const disabled = Object.fromEntries(Object.keys(JOINS_AT).filter((role) => off[role]).map((role) => [role, true]));
    return this.#send({ 'pub/cfg': { n, d, v, off: disabled } });
  }
  start() {
    const { length: size } = this.players;
    const deck = Object.fromEntries(deckFor(size, this.pub.cfg.off).map((card) => [card, true]));
    return this.#offer({ 'pub/g': { t: { ph: 'deal', k: 'n0', n: 0, z: 0, at: NOW }, at: NOW, size, deck } });
  }
  stop() {
    // Раду не дораховано — запалені люльки вертаються власникам
    const lit = this.phase === 'vote' ? Object.keys(this.pipes) : [];
    return this.#offer(Object.assign(this.#finish('stop'), ...lit.map((seat) => this.#take(seat, 'pipe', 1))));
  }
  again() { return this.#offer({ 'pub/g': null, sec: null }); }

  async #act(value) {
    const done = await this.#send({ [`sec/act/${this.k}/${this.card}`]: value });
    this.#hurryAt = this.now() + RETHINK_MS;
    return done;
  }
  act(target, kind) { return this.#act({ t: target, ...(kind && { k: kind }) }); }
  skipNight() { return this.#act({ x: true }); }
  swear(side) { return this.#send({ 'sec/traitor': side }); }
  ready() { return this.#send({ [`pub/g/ready/${this.k}/${this.seat}`]: true }); }

  #vote(value) {
    const again = this.#votedIn === this.k;
    this.#votedIn = this.k;
    return this.#send({ [`pub/g/votes/${this.k}/${this.seat}`]: value && { ...value, at: NOW, ...(again && { again }) } });
  }
  vote(target) { return this.#vote({ t: target }); }
  abstain() { return this.#vote({ x: true }); }
  unvote() { return this.#vote(null); }
  lightPipe() { return this.#send({ [`pub/g/pipe/${this.k}/${this.seat}`]: true, ...this.#take(this.seat, 'pipe') }); }
  judge(target) {
    const tally = `pub/g/tally/${this.k}`;
    return this.#offer({ [`${tally}/x`]: target, [`${tally}/o`]: 'said', ...this.#kill(target, 'v'), ...this.#turn('verdict') });
  }

  say(text) {
    const last = Boolean(this.g) && this.phase !== 'over' && !this.alive;
    const id = this.#stamp();
    return this.#send({
      [`chat/${id}`]: { s: this.seat, n: this.pub.seats[this.seat].n, m: text, at: NOW, ...(last && { last }) },
      ...(last && { [`pub/g/last/${this.seat}`]: id }),
    });
  }
  whisper(text) { return this.#send({ [`sec/rchat/${this.#stamp()}`]: { s: this.seat, m: text, at: NOW } }); }
  #stamp() { return `${Math.round(this.now()).toString(36)}${randomCode(random, 4)}`; }

  // ───────────── Ведучий: наступний крок гри ─────────────

  /** Пропонує один або кілька варіантів; правила приймуть щонайбільше один. */
  async #offer(...variants) {
    const answers = await Promise.all(variants.map((updates) => this.#base.propose(this.#full(updates))));
    return answers.includes(true);
  }
  #turn(ph, change) { return { 'pub/g/t': { ...this.g.t, ph, at: NOW, ...change } }; }
  #finish(win) { return { 'pub/g/win': win, ...this.#turn('over') }; }
  #kill(seat, by) { return { [`pub/g/dead/${seat}`]: { k: this.k, by } }; }
  #take(seat, item, count = -1) {
    const wallet = `users/${this.pub.seats[seat].u}`;
    return { [`${wallet}/${item}`]: add(count), [`${wallet}/src`]: this.code };
  }

  /** Моє місце в черзі ведучих: 0 — перший, глядачі — останні. */
  get #place() {
    const online = this.players.filter((p) => p.online);
    const place = online.findIndex((p) => p.me);
    return place < 0 ? online.length : place;
  }

  async #lead() {
    if (this.#busy || !this.g || this.now() < this.#retryAt) return;
    const step = this.#nextStep();
    if (!step) return;
    this.#busy = true;
    let done = false;
    try { done = await step.go(); } catch { /* зник зв'язок — спробуємо ще раз */ }
    this.#busy = false;
    this.#retryAt = this.now() + (done ? 700 : step.wait ?? 2_000);
  }

  #nextStep() {
    const { g, k, living } = this;
    const now = this.now();
    const place = this.#place;
    const passed = (ms, since = g.t.at) => now >= since + ms + 250 + place * HELPER_MS;
    const { n, d, v } = this.pub.cfg;
    switch (this.phase) {
      case 'deal': return this.#dealStep(passed, place);
      case 'night': {
        if (passed(n * 1000)) return { go: () => this.#offer(this.#turn('dawn')) };
        // Чи всі вже походили, не знає ніхто, тож час від часу просто питаємо в правил
        if (!this.#hurryAt && place === 0) this.#hurryAt = g.t.at + 8_000;
        if (!this.#hurryAt || now < this.#hurryAt) return null;
        this.#hurryAt = place === 0 ? now + 8_000 : 0;
        return { go: () => this.#offer(this.#turn('dawn')), wait: 0 };
      }
      case 'dawn': return passed(0) ? { go: () => (this.dawn?.r ? this.#openMorning() : this.#openDawn()) } : null;
      case 'day': return passed(d * 1000) || (this.readySeats.length * 2 > living.length && passed(500))
        ? { go: () => this.#offer(this.#turn('vote')) } : null;
      case 'vote': {
        if (passed(v * 1000)) return { go: () => this.#closeCouncil() };
        // Щонайбільше троє могли втратити голос уночі — на них Рада не чекає
        const silent = living.filter((seat) => !this.votes[seat]).length;
        const lastVote = Math.max(g.t.at, ...Object.values(this.votes).map((vote) => vote.at));
        if (silent > 3 || !passed(silent ? 2 * RETHINK_MS : RETHINK_MS, lastVote)) return null;
        return { go: () => this.#closeCouncil(), wait: 6_000 };
      }
      case 'otaman': return passed(OTAMAN_MS) ? { go: () => this.#offer({ [`pub/g/tally/${k}/o`]: 'late', ...this.#turn('verdict') }) } : null;
      case 'verdict': return passed(VERDICT_MS) ? { go: () => this.#afterCouncil() } : null;
      default: return this.#payStep(passed);
    }
  }

  // Ролі роздають два різні телефони: один розкладає ролі по картках, другий —
  // картки по місцях. Кожен бачить лише свою половину, тож хто є хто, не знає жоден.
  #dealStep(passed, place) {
    const { pb, qb } = this.g;
    if (pb && qb) return passed(SHUFFLE_MS) ? { go: () => this.#offer(this.#turn('night', { k: 'n1', n: 1 })) } : null;
    if (!this.seat || [pb, qb].includes(this.uid) || !passed(pb || qb ? -HELPER_MS : 0)) return null;
    return { go: () => this.#deal(pb || (place === 1 && !qb) ? 'q' : 'p') };
  }
  #deal(half) {
    const seats = this.players.map((p) => p.seat);
    const to = shuffle(half === 'p' ? Object.keys(this.g.deck) : seats, random);
    return this.#offer({
      [`sec/${half}`]: Object.fromEntries(seats.map((seat, i) => [seat, to[i]])),
      [`sec/${half}i`]: Object.fromEntries(seats.map((seat, i) => [to[i], seat])),
      [`pub/g/${half}b`]: this.uid,
    });
  }

  // Світанок, частина перша: хто загинув або врятувався.
  async #openDawn() {
    const { k, living } = this;
    const [saber, ...hunted] = await Promise.all([`act/${k}/character`, ...living.map((seat) => `hunted/${k}/${seat}`)]
      .map((path) => this.#base.read(this.#path(`sec/${path}`))));
    // Кого зарубав Характерник. Його власний телефон бачить і невдалий хід, тому пропонує ще й «нікого»
    const struck = saber?.k === 'kill' ? [saber.t, '-'] : ['-'];
    const v = living.find((_, i) => hunted[i] !== undefined); // на кого напали розбійники
    return this.#offer(...struck.flatMap((c) => (v ? ['dead', 'heal', 'priest', 'lad'] : ['idle', 'split']).map((r) => ({
      [`pub/g/dawn/${k}`]: { c, r, ...(v && { v }) },
      ...(c !== '-' && this.#kill(c, r === 'dead' && v === c ? 'b' : 'c')),
      ...(r === 'dead' && v !== c && this.#kill(v, 'r')),
      ...(r === 'lad' && this.#take(v, 'ladanka')),
    }))));
  }

  // Частина друга: чари Відьми, ролі загиблих і чи не скінчилася гра.
  async #openMorning() {
    const { k } = this;
    const spell = await this.#base.read(this.#path(`sec/act/${k}/witch`));
    const roles = await this.#rolesOfTheDead();
    const next = this.#victory(roles) ?? this.#turn('day');
    // «none» — бо Відьма бачить і той свій хід, якому завадили
    return this.#offer(...(spell?.t ? ['curse', 'chalk', 'none'] : ['none']).map((w) => ({
      ...roles, ...next, [`pub/g/dawn/${k}/w`]: w,
      ...(w !== 'none' && { [`pub/g/dawn/${k}/wv`]: spell.t }),
      ...(w === 'chalk' && this.#take(spell.t, 'chalk')),
    })));
  }

  async #rolesOfTheDead() {
    const fresh = Object.entries(this.g.dead ?? {}).filter(([, { role }]) => !role).map(([seat]) => seat);
    return Object.fromEntries(await Promise.all(fresh.map(async (seat) => {
      const number = await this.#base.read(this.#path(`sec/q/${seat}`));
      return [`pub/g/dead/${seat}/role`, await this.#base.read(this.#path(`sec/p/${number}`))];
    })));
  }

  #victory(roles) {
    const robbers = (cards) => cards.filter((card) => roleOf(card) === 'robber').length;
    const dead = [...Object.values(this.g.dead ?? {}).map((d) => d.role), ...Object.values(roles)];
    const win = winnerOf(this.living.length, robbers(Object.keys(this.g.deck)) - robbers(dead));
    return win && this.#finish(win);
  }

  #closeCouncil() {
    const { k, votes, pipes, living } = this;
    const { c, leaders: [a, ...rest] } = countVotes(living, votes, pipes);
    // Люлька згорає, лише якщо голос зараховано; інакше вертається власнику
    const back = Object.assign({}, ...Object.keys(pipes).filter((seat) => !votes[seat]?.t).map((seat) => this.#take(seat, 'pipe', 1)));
    const close = (result, ph, more) => ({ [`pub/g/tally/${k}`]: { c, ...result }, ...this.#turn(ph), ...back, ...more });
    if (!a) return this.#offer(close({ res: 'none' }, 'verdict'));
    if (!rest.length) return this.#offer(close({ res: 'one', a, x: a }, 'verdict', this.#kill(a, 'v')));
    // Чи може Отаман розсудити, знають лише правила
    return this.#offer(close({ res: 'tie', a }, 'otaman'), close({ res: 'tie', a, o: 'none' }, 'verdict'));
  }

  async #afterCouncil() {
    const roles = await this.#rolesOfTheDead();
    const victory = this.#victory(roles);
    if (victory) return this.#offer({ ...roles, ...victory });
    const { n, z } = this.g.t;
    const night = (idle) => ({ ...roles, ...this.#turn('night', { k: `n${n + 1}`, n: n + 1, z: idle }) });
    if (this.g.votes?.[this.k] || this.readySeats.length) return this.#offer(night(0));
    // Чи ходив хтось уночі, теж знають лише правила
    return this.#offer(night(0), z >= 2 ? { ...roles, ...this.#finish('idle') } : night(z + 1));
  }

  // Кінець гри: кожен забирає свою нагороду, а за тих, хто вже пішов, — ведучий.
  #payStep(passed) {
    const { g, sec } = this;
    if (!sec || !['village', 'robbers'].includes(g.win)) return null;
    const unpaid = this.players.filter((p) => !g.paid?.[p.seat]);
    const next = unpaid.find((p) => p.me) ?? (passed(4_000) ? unpaid[0] : null);
    if (!next) return null;
    const reward = rewardFor(next.seat, g, sec);
    return {
      go: () => this.#offer({
        [`pub/g/paid/${next.seat}`]: reward,
        ...this.#take(next.seat, 'd', reward.a), ...this.#take(next.seat, 'g', 1), ...this.#take(next.seat, 'w', Number(reward.w)),
      }),
    };
  }
}

const asList = (node) => Object.entries(node ?? {}).map(([id, message]) => ({ id, ...message })).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
