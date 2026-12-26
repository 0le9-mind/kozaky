// Правила «Козаків-розбійників» — ті самі, що й у kozaky_core.py.
// Тут немає ні екранів, ні бази: лише хто є хто, що сталося вночі,
// як порахувати голоси й скільки дукатів належить кожному.

export const MIN_PLAYERS = 3;
export const MAX_PLAYERS = 12;
export const SEATS = Array.from({ length: MAX_PLAYERS }, (_, i) => `s${i + 1}`);

// Скільки секунд можуть тривати ніч (n), день (d) і Рада (v); перше число в дужках — що стоїть спочатку.
export const TIMES = { n: [45, 60, 90, 120], d: [60, 90, 120, 180], v: [45, 60, 90, 120] };
export const USUAL = { n: 90, d: 120, v: 90 };
export const PRICES = { ladanka: 300, chalk: 200, pipe: 250 };
export const REWARDS = { win: 25, survived: 15, dead: 5 };

// Від скількох гравців у грі з'являється роль. Кожну з цих ролей господар може вимкнути.
export const JOINS_AT = { healer: 3, character: 5, otaman: 7, witch: 8, priest: 9, harlot: 11, traitor: 12 };
export const ROLES = ['cossack', 'robber', ...Object.keys(JOINS_AT)];
export const NIGHT_ROLES = ['robber', 'healer', 'witch', 'character', 'priest', 'harlot'];
export const ROBBERS = ['r1', 'r2', 'r3'];

export const OTAMAN_MS = 40_000; // час Отамана на вирішальне слово
export const SHUFFLE_MS = 2_500; // скільки видно, як тасуються ролі
export const VERDICT_MS = 8_000; // скільки видно вирок Ради
export const RETHINK_MS = 3_000; // час передумати, коли походив останній
export const HOST_AWAY_MS = 60_000; // господаря немає довше — його може замінити інший
export const IDLE_ROUNDS = 3; // стільки раундів мовчання — і гру знято

/** Картка → роль: c1…c9 — козаки, r1…r3 — розбійники, решта називається як роль. */
export const roleOf = (card) => card && (/^c\d/.test(card) ? 'cossack' : /^r\d/.test(card) ? 'robber' : card);
export const teamOf = (role) => ({ robber: 'robbers', traitor: 'neutral' }[role] ?? 'village');

/** Картки для гри на size гравців (таблиця ROLE_TABLE). */
export function deckFor(size, off = {}) {
  // учотирьох склад завжди однаковий: два козаки, знахар і розбійник
  const special = Object.keys(JOINS_AT).filter((role) => size >= JOINS_AT[role] && (!off[role] || (role === 'healer' && size === 4)));
  const robbers = ROBBERS.slice(0, size >= 10 ? 3 : size >= 6 ? 2 : 1);
  const cossacks = Array.from({ length: Math.max(0, size - special.length - robbers.length) }, (_, i) => `c${i + 1}`);
  return [...cossacks, ...robbers, ...special];
}

/** Перемішати; random(n) повертає випадкове ціле від 0 до n − 1. */
export function shuffle(list, random) {
  const deck = [...list];
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = random(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // без схожих 0 і O, 1 і I
export const randomCode = (random, length = 8) => Array.from({ length }, () => LETTERS[random(LETTERS.length)]).join('');

/** Кого цієї ночі сповідали, до кого навідалася Блудниця, хто через це втратив хід і голос. */
export function nightFacts(acts, roleAt) {
  const [priest, harlot] = [acts?.priest?.t, acts?.harlot?.t];
  const confession = priest && roleAt(harlot) !== 'priest' ? priest : null;
  const visit = harlot && roleAt(confession) !== 'harlot' ? harlot : null;
  return { confession, visit, stopped: [confession, visit].filter(Boolean) };
}

/** Голоси за кожного живого та лідери Ради. Люлька подвоює голос. */
export function countVotes(living, votes = {}, pipes = {}) {
  const c = Object.fromEntries(living.map((seat) => [seat, 0]));
  for (const [voter, { t }] of Object.entries(votes)) if (t) c[t] += pipes[voter] ? 2 : 1;
  const most = Math.max(...Object.values(c));
  return { c, leaders: most > 0 ? living.filter((seat) => c[seat] === most) : [] };
}

/** Хто переміг, якщо живих living, а розбійників серед них robbers. null — гра триває. */
export const winnerOf = (living, robbers) => (robbers === 0 ? 'village' : robbers * 2 >= living ? 'robbers' : null);

/**
 * Нагорода гравця після гри. sec — відкриті таємниці: { roles, act, traitor }.
 * a — дукати, w — чи виграв, p1 і p2 — ночі, що доводять бонус Священника чи Відьми.
 */
export function rewardFor(seat, g, sec) {
  const roleAt = (s) => roleOf(sec.roles[s]);
  const role = roleAt(seat);
  const alive = !g.dead?.[seat];
  const w = role === 'traitor' ? alive && sec.traitor === g.win : (role === 'robber' ? 'robbers' : 'village') === g.win;
  if (!alive) return { a: REWARDS.dead, w };
  const proofs = new Map(); // кого напоумлено або зачаровано → якої ночі
  for (let n = 1; n <= g.t.n; n += 1) {
    const { confession, stopped } = nightFacts(sec.act?.[`n${n}`], roleAt);
    const { w: spell, wv } = g.dawn?.[`n${n}`] ?? {};
    const cursed = spell === 'curse' && !stopped.includes(wv) ? wv : null;
    if (role === 'priest' && roleAt(confession) === 'robber' && !proofs.has(confession)) proofs.set(confession, `n${n}`);
    if (role === 'witch' && ['robber', 'priest'].includes(roleAt(cursed)) && !proofs.has(cursed)) proofs.set(cursed, `n${n}`);
  }
  const [p1, p2] = proofs.values();
  return { a: REWARDS[w ? 'win' : 'survived'] + (p2 ? 25 : p1 ? 15 : 0), w, ...(p1 && { p1 }), ...(p2 && { p2 }) };
}

/**
 * Кімната очима одного гравця. Дані сюди кладуть firebase.js, serverless.js
 * або demo.js, а екран (app.js) лише читає і викликає ходи.
 *
 * pub.g.t — хід гри: ph — фаза, k — ключ раунду (n1, n2…), n — його номер, at — початок фази.
 */
export class Room {
  code = null;
  uid = null;
  pub = undefined; // undefined — ще вантажиться, null — такої кімнати немає
  chat = [];
  log = []; // живий голос Ради: хто за кого і хто передумав

  constructor() { this.forget(); }

  /** Забути таємниці попередньої партії. */
  forget() {
    this.roles = {}; // місце → картка, але лише ті, які мені дозволено знати
    this.acts = {}; // нічні ходи цієї ночі: мій і спільників
    this.stopped = {}; // ночі, коли мою дію зірвали
    this.checks = {}; // Характерник: ніч → { seat, ok }
    this.whispers = []; // таємна рада розбійників
    this.oath = null; // присяга Зрадника
    this.sec = null; // усі таємниці — лише після кінця гри
  }

  /** Прийняти новий стан кімнати й записати, що змінилося в голосах. */
  take(pub) {
    const before = this.votes;
    const council = this.k;
    this.pub = pub?.cfg ? pub : null; // кімнату щойно прибрали — на мить лишається тільки моя позначка «я тут»
    if (this.k !== council) this.log = [];
    const known = this.k === council ? before : {};
    const news = [];
    for (const [voter, { t, at, again }] of Object.entries(this.votes)) {
      if (known[voter] && known[voter].t === t) continue; // свій голос телефон бачить двічі: одразу й коли відповість база
      const kind = !t ? 'abstain' : known[voter] || again ? 'change' : 'vote';
      news.push({ voter, kind, target: t, at });
    }
    for (const voter of Object.keys(known)) if (!this.votes[voter]) news.push({ voter, kind: 'cancel', at: this.now() });
    this.log.push(...news.sort((a, b) => a.at - b.at).map((line) => ({ id: `${line.voter}${line.kind}${line.at}`, ...line })));
  }

  now() { return Date.now(); }

  get g() { return this.pub?.g ?? null; }
  get phase() { return this.g?.t.ph ?? 'lobby'; }
  get k() { return this.g?.t.k; }
  get seat() { return this.pub?.who?.[this.uid] ?? null; }
  get isHost() { return Boolean(this.seat) && this.pub.host === this.uid; }
  get players() {
    return SEATS.filter((seat) => this.pub?.seats?.[seat]).map((seat) => {
      const { u, p } = this.pub.seats[seat];
      return {
        seat, name: this.name(seat), photo: p, me: u === this.uid, host: u === this.pub.host,
        online: u === this.uid || this.pub.on?.[u] === true, alive: !this.g?.dead?.[seat],
      };
    });
  }
  get living() { return this.players.filter((p) => p.alive).map((p) => p.seat); }
  get alive() { return Boolean(this.seat) && !this.g?.dead?.[this.seat]; }
  get votes() { return this.g?.votes?.[this.k] ?? {}; }
  get pipes() { return this.g?.pipe?.[this.k] ?? {}; }
  get readySeats() { return Object.keys(this.g?.ready?.[this.k] ?? {}); }
  get tally() { return this.g?.tally?.[this.k] ?? null; }
  get dawn() { return this.g?.dawn?.[this.k] ?? null; }
  /** Ім'я на місці. Якщо такі самі сидять двоє — ще й номер: «Андрій (2)». */
  name(seat) {
    const nameAt = (s) => this.pub?.seats?.[s]?.n;
    const twins = SEATS.filter((s) => nameAt(s) === nameAt(seat));
    return !nameAt(seat) ? '—' : twins.length > 1 ? `${nameAt(seat)} (${twins.indexOf(seat) + 1})` : nameAt(seat);
  }

  /** Коли скінчиться час фази або null, якщо годинника зараз немає. */
  get deadline() {
    const length = { night: this.pub?.cfg.n * 1000, day: this.pub?.cfg.d * 1000, vote: this.pub?.cfg.v * 1000, otaman: OTAMAN_MS }[this.phase];
    return length ? this.g.t.at + length : null;
  }
  get hostIsAway() {
    const { who, on, host, at } = this.pub ?? {};
    const since = on?.[host] ?? at; // щойно створив кімнату й зник, не встигши позначитися
    return !who?.[host] || (typeof since === 'number' && since < this.now() - HOST_AWAY_MS);
  }

  get card() { return this.roles[this.seat] ?? null; }
  get role() { return roleOf(this.card) ?? null; }
  get allies() { return this.role === 'robber' ? this.living.filter((s) => s !== this.seat && roleOf(this.roles[s]) === 'robber') : []; }
  get myAct() { return this.acts[this.card] ?? null; }
  /** Чи забрала ніч мій голос на сьогоднішній Раді. */
  get voiceless() { return Boolean(this.stopped[this.k]) || (this.dawn?.w === 'curse' && this.dawn.wv === this.seat); }
}

/**
 * Кімната, де кожен хід перевіряє ведучий (engine.js): на сервері Telegram або
 * в тренуванні. send(move, args) передає хід і повертає, чи його прийнято.
 */
export class HostedRoom extends Room {
  #send;
  #changed;

  constructor({ uid, code, send, changed }) {
    super();
    Object.assign(this, { uid, code });
    this.#send = send;
    this.#changed = changed;
  }

  /** Новий стан від ведучого; view — таємниці, які дозволено знати мені. */
  receive({ pub, chat = this.chat, view }) {
    this.take(pub);
    this.chat = chat;
    Object.assign(this, view);
    this.#changed();
  }

  sit() { return this.#send('sit'); }
  remove(seat) { return this.#send('remove', { seat }); }
  makeHost(seat) { return this.#send('host', { seat }); }
  configure(cfg) { return this.#send('configure', { cfg }); }
  start() { return this.#send('start'); }
  stop() { return this.#send('stop'); }
  again() { return this.#send('again'); }
  act(t, k) { return this.#send('act', { t, k }); }
  skipNight() { return this.#send('act', { x: true }); }
  swear(side) { return this.#send('swear', { side }); }
  ready() { return this.#send('ready'); }
  vote(t) { return this.#send('vote', { t }); }
  abstain() { return this.#send('vote', { x: true }); }
  unvote() { return this.#send('vote'); }
  lightPipe() { return this.#send('pipe'); }
  judge(t) { return this.#send('judge', { t }); }
  say(m) { return this.#send('say', { m }); }
  whisper(m) { return this.#send('whisper', { m }); }
  close() { this.#changed = () => {}; }
}
