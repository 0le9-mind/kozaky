// Тренування: ти й боти на одному телефоні. Без інтернету, дукати несправжні.
// Боти чесні: кожен знає лише те, що знав би живий гравець на його місці.
// Щоб прибрати тренування з гри, видаліть demo.js і поставте PRACTICE = false у config.js.

import { HostedRoom, MAX_PLAYERS, MIN_PLAYERS, PRICES, SEATS, countVotes, roleOf } from './game.js';
import { Refused, advance, newRoom, play, viewFor } from './engine.js';

const ME = 'me';
const random = (n) => Math.floor(Math.random() * n);
const pick = (list) => list[random(list.length)];
const chance = (part) => Math.random() < part;

/** Те саме, що й Link у firebase.js, але все живе лише на цьому телефоні. */
export class Practice {
  practice = true;
  wallet = { d: 750, g: 0, w: 0, ladanka: 1, chalk: 1, pipe: 1 };
  #show = () => {};

  constructor(player, t) { Object.assign(this, { player, t }); }
  onOnline(show) { show(true); }
  onWallet(show) { this.#show = show; show(this.wallet); }
  add(what, count) { this.wallet = { ...this.wallet, [what]: this.wallet[what] + count }; this.#show(this.wallet); }
  buy(item) {
    if (this.wallet.d < PRICES[item]) return false;
    this.add('d', -PRICES[item]);
    this.add(item, 1);
    return true;
  }
  publish() {}
  async top() { return [{ n: this.player().name, d: this.wallet.d, me: true }]; }
  async claim() { return null; }
  async createRoom() { return 'demo'; }
  openRoom(code, changed) { return new BotRoom(this, changed); }
  async forgetRoom() { return true; }
}

class BotRoom extends HostedRoom {
  practice = true;
  #home;
  #state;
  #pockets = {}; // речі ботів
  #plans = new Map(); // що бот збирається зробити і коли
  #timer = setInterval(() => this.#tick(), 200);

  constructor(home, changed) {
    super({ uid: ME, code: 'demo', changed, send: async (move, args) => this.#play(ME, move, args) });
    this.#home = home;
    const { name, photo } = home.player();
    this.#state = newRoom(ME, name, photo, Date.now());
    this.setSize(8);
  }

  close() { clearInterval(this.#timer); super.close(); }

  /** Скільки гравців у тренуванні разом зі мною. */
  setSize(size) {
    const names = this.#home.t('bot.names').split(/\s*[,،、]\s*/);
    const bots = () => SEATS.filter((seat) => this.#state.pub.seats[seat] && this.#state.pub.seats[seat].u !== ME);
    const wanted = Math.min(MAX_PLAYERS, Math.max(MIN_PLAYERS, size)) - 1;
    while (bots().length > wanted) this.#play(ME, 'remove', { seat: bots().at(-1) });
    while (bots().length < wanted) {
      const taken = Object.values(this.#state.pub.seats).map((seat) => seat.n);
      const uid = `bot${Math.random()}`;
      this.#pockets[uid] = { ladanka: random(2), chalk: random(2), pipe: random(2) };
      this.#play(uid, 'sit', {}, pick(names.filter((name) => !taken.includes(name))));
    }
  }

  #context(uid, name) { return { uid, name, random, now: Date.now(), items: { ...this.#pockets, [ME]: this.#home.wallet }, wallet: [] }; }

  #settle({ wallet }) {
    for (const { uid, what, count } of wallet) {
      if (uid === ME) this.#home.add(what, count);
      else if (what in this.#pockets[uid]) this.#pockets[uid][what] += count;
    }
  }

  #play(uid, move, args, name) {
    const context = this.#context(uid, name);
    try { play(this.#state, move, args, context); } catch (error) {
      if (error instanceof Refused) return false;
      throw error;
    }
    this.#settle(context);
    this.#show();
    return true;
  }

  #show() {
    const { pub, chat } = JSON.parse(JSON.stringify(this.#state));
    pub.on = Object.fromEntries(Object.keys(pub.who).map((uid) => [uid, true])); // боти завжди на зв'язку
    this.receive({ pub, chat, view: viewFor(this.#state, ME) });
  }

  #tick() {
    const context = this.#context(ME);
    if (advance(this.#state, context)) { this.#settle(context); this.#show(); }
    if (this.g) for (const { seat, me } of this.players) if (!me) this.#think(seat);
  }

  // ───────────── Як думають боти ─────────────

  /** Зробити щось один раз за раунд, через from…to секунд після першої нагоди. */
  #soon(seat, what, from, to, job) {
    const key = `${this.g.at} ${this.k} ${this.phase} ${seat} ${what}`;
    if (!this.#plans.has(key)) this.#plans.set(key, Date.now() + (from + Math.random() * (to - from)) * 1000);
    if (Date.now() < this.#plans.get(key)) return;
    this.#plans.set(key, Infinity);
    job();
  }

  #think(seat) {
    const { u: bot } = this.pub.seats[seat];
    const knows = viewFor(this.#state, bot);
    const role = roleOf(knows.roles[seat]);
    const others = this.living.filter((other) => other !== seat);
    const victims = role === 'robber' ? others.filter((other) => roleOf(knows.roles[other]) !== 'robber') : others;
    const soon = (what, from, to, job) => this.#soon(seat, what, from, to, job);
    const act = (move, args) => this.#play(bot, move, args);
    const talk = (key) => act('say', { m: this.#phrase(key, seat) });

    if (this.phase === 'over') return;
    if (this.g.dead?.[seat]) {
      if (!this.g.last?.[seat]) soon('farewell', 2, 9, () => chance(0.6) && talk('bot.last'));
      return;
    }
    if (this.phase === 'night') this.#night({ seat, role, knows, others, victims, soon, act });
    if (this.phase === 'day') {
      soon('talk', 3, 45, () => chance(0.4) && talk('bot.say'));
      // боти чекають, доки живий гравець усе прочитає
      if (!this.alive || this.readySeats.includes(this.seat)) soon('ready', 0.5, 4, () => act('ready'));
    }
    if (this.phase === 'vote') this.#council({ seat, knows, victims, soon, act });
    if (this.phase === 'otaman' && role === 'otaman') {
      soon('judge', 4, 9, () => act('judge', { t: pick(countVotes(this.living, this.votes, this.pipes).leaders) }));
    }
  }

  #night({ seat, role, knows, others, victims, soon, act }) {
    if (['healer', 'witch', 'priest', 'harlot'].includes(role)) {
      soon('act', 2, 9, () => act('act', { t: role === 'healer' && chance(0.3) ? seat : pick(others) }));
    }
    if (role === 'traitor' && !knows.oath) soon('oath', 2, 6, () => act('swear', { side: pick(['village', 'robbers']) }));
    if (role === 'character') {
      const robber = others.find((other) => roleOf(knows.roles[other]) === 'robber');
      const strangers = others.filter((other) => !knows.roles[other]);
      soon('act', 3, 10, () => act('act', robber ? { t: robber, k: 'kill' } : { t: pick(strangers.length ? strangers : others), k: 'check' }));
    }
    if (role === 'robber') {
      // розбійники йдуть за тим, хто вже обрав жертву, а на живого гравця ще й чекають
      const waiting = this.role === 'robber' && this.alive && !this.myAct?.x;
      const wish = waiting ? this.myAct?.t : Object.values(knows.acts).find((act) => act.t)?.t;
      if (!wish) soon('act', waiting ? 60 : 3, waiting ? 75 : 8, () => act('act', { t: pick(victims) }));
      else if (knows.acts[knows.roles[seat]]?.t !== wish) soon(`follow ${wish}`, 1, 3, () => act('act', { t: wish }));
      if (waiting && !wish) soon('whisper', 2, 6, () => act('whisper', { m: this.#phrase('bot.whisper', seat, pick(victims)) }));
    }
  }

  #council({ seat, knows, victims, soon, act }) {
    const suspect = () => {
      const robber = victims.find((other) => roleOf(knows.roles[other]) === 'robber');
      const popular = countVotes(this.living, this.votes, this.pipes).leaders.filter((other) => victims.includes(other));
      return robber ?? pick(popular.length && chance(0.6) ? popular : victims);
    };
    soon('pipe', 1, 3, () => chance(0.15) && act('pipe'));
    soon('vote', 2, 16, () => act('vote', chance(0.9) ? { t: suspect() } : { x: true }));
    // дехто вагається: міняє голос або забирає його, щоб ще подумати
    if (this.votes[seat]) soon('doubt', 2, 7, () => (chance(0.3) ? act('vote', { t: suspect() }) : chance(0.2) && act('vote')));
    else if (this.log.some((line) => line.voter === seat)) soon('return', 2, 4, () => act('vote', { t: suspect() }));
  }

  #phrase(key, seat, target = pick(this.living.filter((other) => other !== seat))) {
    return pick(this.#home.t(key).split(/\s*\|\s*/)).replaceAll('{name}', this.name(target));
  }
}
