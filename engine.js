// Ведучий гри. Він знає всі таємниці, перевіряє кожен хід і сам рухає фази.
// Працює у двох місцях: на сервері Telegram і в тренуванні з ботами на телефоні.
//
// Стан кімнати — звичайний об'єкт { pub, sec, chat }:
//   pub  — те, що бачать усі;
//   sec  — таємниці: ролі, нічні ходи, присяга, розмови розбійників;
//   chat — розмови на майдані.
// ctx — обставини: { now, random(n), items: { uid: { ladanka, chalk, pipe } }, wallet: [] }.
// У wallet ведучий записує, кому що додати або забрати.

import {
  HOST_AWAY_MS, IDLE_ROUNDS, JOINS_AT, MIN_PLAYERS, NIGHT_ROLES, OTAMAN_MS, RETHINK_MS, ROBBERS, SEATS, SHUFFLE_MS, TIMES, USUAL, VERDICT_MS,
  countVotes, deckFor, nightFacts, rewardFor, roleOf, shuffle, winnerOf,
} from './game.js';

const MAX_CHAT = 200;

/** Хід проти правил. Телефон просто покаже свіжий стан гри. */
export class Refused extends Error {}
const demand = (condition, why) => { if (!condition) throw new Refused(why); };

export function newRoom(uid, name, photo, now) {
  return {
    pub: { at: now, host: uid, cfg: { ...USUAL }, seats: { s1: seatOf(uid, name, photo) }, who: { [uid]: 's1' } },
    sec: {},
    chat: [],
  };
}
const seatOf = (uid, name, photo) => ({ u: uid, n: String(name).trim().slice(0, 64) || '…', ...(photo && { p: photo }) });

const taken = (s, seat) => SEATS.includes(seat) && Boolean(s.pub.seats[seat]);
const alive = (s, seat) => taken(s, seat) && !s.pub.g.dead?.[seat];
const living = (s) => SEATS.filter((seat) => alive(s, seat));
const roleAt = (s) => (seat) => roleOf(s.sec.roles?.[seat]);
const holder = (s, card) => SEATS.find((seat) => s.sec.roles[seat] === card);
const put = (parent, name, key, value) => { (parent[name] ??= {})[key] = value; };

// ───────────────────────── Ходи гравців ─────────────────────────

const MOVES = {
  sit(s, { uid, name, photo }) {
    demand(!s.pub.g && !s.pub.who[uid], 'busy');
    const seat = SEATS.find((free) => !s.pub.seats[free]);
    demand(seat, 'full');
    s.pub.seats[seat] = seatOf(uid, name, photo);
    s.pub.who[uid] = seat;
  },

  remove(s, { uid, me }, { seat }) {
    demand(!s.pub.g && taken(s, seat) && (seat === me || s.pub.host === uid), 'denied');
    const { u } = s.pub.seats[seat];
    delete s.pub.seats[seat];
    delete s.pub.who[u];
    const heir = SEATS.find((other) => s.pub.seats[other]);
    if (s.pub.host === u && heir) s.pub.host = s.pub.seats[heir].u;
  },

  host(s, { uid, me, now }, { seat }) {
    const heir = taken(s, seat) && s.pub.seats[seat].u;
    const away = !s.pub.who[s.pub.host] || (s.pub.on?.[s.pub.host] ?? s.pub.at) < now - HOST_AWAY_MS;
    demand(heir && (s.pub.host === uid || (seat === me && away)), 'denied');
    s.pub.host = heir;
  },

  configure(s, { uid }, { cfg }) {
    demand(!s.pub.g && s.pub.host === uid, 'denied');
    demand(['n', 'd', 'v'].every((key) => TIMES[key].includes(cfg?.[key])), 'invalid');
    const off = Object.keys(JOINS_AT).filter((role) => cfg.off?.[role]);
    s.pub.cfg = { n: cfg.n, d: cfg.d, v: cfg.v, ...(off.length && { off: Object.fromEntries(off.map((role) => [role, true])) }) };
  },

  start(s, { uid, now, random }) {
    const seats = SEATS.filter((seat) => s.pub.seats[seat]);
    demand(!s.pub.g && s.pub.host === uid && seats.length >= MIN_PLAYERS, 'denied');
    const deck = deckFor(seats.length, s.pub.cfg.off);
    const cards = shuffle(deck, random);
    s.pub.g = { t: { ph: 'deal', k: 'n0', n: 0, z: 0, at: now }, at: now, size: seats.length, deck: Object.fromEntries(deck.map((card) => [card, true])) };
    s.sec = { roles: Object.fromEntries(seats.map((seat, i) => [seat, cards[i]])) };
  },

  stop(s, ctx) {
    const { g } = s.pub;
    demand(g && g.t.ph !== 'over' && s.pub.host === ctx.uid, 'denied');
    // Раду не дораховано — запалені люльки вертаються власникам
    if (g.t.ph === 'vote') for (const seat of Object.keys(g.pipe?.[g.t.k] ?? {})) give(s, ctx, seat, 'pipe', 1);
    finish(s, ctx, 'stop');
  },

  again(s, { uid, me, now }) {
    demand(s.pub.g?.t.ph === 'over' && me && (s.pub.host === uid || s.pub.g.t.at < now - HOST_AWAY_MS), 'denied');
    delete s.pub.g;
    s.sec = {};
  },

  act(s, { me, now }, { t, k, x }) {
    const card = s.sec.roles?.[me];
    const role = roleOf(card);
    const { g } = s.pub;
    demand(g?.t.ph === 'night' && alive(s, me) && NIGHT_ROLES.includes(role), 'late');
    demand(role === 'robber' || !s.sec.act?.[g.t.k]?.[card], 'already');
    if (!x) {
      demand(alive(s, t) && (t !== me || role === 'healer'), 'invalid');
      demand(role !== 'robber' || roleAt(s)(t) !== 'robber', 'invalid');
      demand(role !== 'character' || ['check', 'kill'].includes(k), 'invalid');
    }
    s.sec.act ??= {};
    put(s.sec.act, g.t.k, card, x ? { x: true } : { t, ...(role === 'character' && { k }) });
    s.sec.acted = now;
  },

  swear(s, { me }, { side }) {
    demand(s.pub.g?.t.ph === 'night' && alive(s, me) && s.sec.roles[me] === 'traitor' && !s.sec.traitor, 'denied');
    demand(['village', 'robbers'].includes(side), 'invalid');
    s.sec.traitor = side;
  },

  ready(s, { me }) {
    demand(s.pub.g?.t.ph === 'day' && alive(s, me), 'late');
    s.pub.g.ready ??= {};
    put(s.pub.g.ready, s.pub.g.t.k, me, true);
  },

  vote(s, { me, now }, { t, x }) {
    const { g } = s.pub;
    demand(g?.t.ph === 'vote' && now < g.t.at + s.pub.cfg.v * 1000 && alive(s, me) && !voiceless(s, me), 'late');
    demand(!t || (t !== me && alive(s, t)), 'invalid');
    const votes = ((g.votes ??= {})[g.t.k] ??= {});
    const again = s.sec.voted?.[me] === g.t.k;
    put(s.sec, 'voted', me, g.t.k);
    if (t || x) votes[me] = { ...(t ? { t } : { x: true }), at: now, ...(again && { again }) };
    else delete votes[me];
    s.sec.acted = now;
  },

  pipe(s, ctx) {
    const { g } = s.pub;
    demand(g?.t.ph === 'vote' && alive(s, ctx.me) && !voiceless(s, ctx.me), 'late');
    demand(!g.pipe?.[g.t.k]?.[ctx.me] && owns(s, ctx, ctx.me, 'pipe'), 'empty');
    g.pipe ??= {};
    put(g.pipe, g.t.k, ctx.me, true);
    give(s, ctx, ctx.me, 'pipe', -1);
  },

  judge(s, ctx, { t }) {
    const { g } = s.pub;
    const tally = g?.tally?.[g.t.k];
    demand(g?.t.ph === 'otaman' && s.sec.roles[ctx.me] === 'otaman' && alive(s, ctx.me), 'late');
    demand(alive(s, t) && tally.c[t] === tally.c[tally.a], 'invalid');
    Object.assign(tally, { x: t, o: 'said' });
    kill(s, t, 'v');
    turn(s, ctx, 'verdict');
  },

  say(s, { me, now }, { m }) {
    const { g } = s.pub;
    const last = Boolean(g) && g.t.ph !== 'over' && !alive(s, me);
    demand(me && (!last || !g.last?.[me]), 'denied');
    demand(!g || last || ['day', 'vote', 'otaman', 'verdict', 'over'].includes(g.t.ph), 'late');
    s.chat.push({ ...message(s.chat, me, m, now), n: s.pub.seats[me].n, ...(last && { last }) });
    s.chat = s.chat.slice(-MAX_CHAT);
    if (last) put(g, 'last', me, true);
  },

  whisper(s, { me, now }, { m }) {
    demand(s.pub.g?.t.ph === 'night' && alive(s, me) && roleAt(s)(me) === 'robber', 'denied');
    s.sec.rchat = [...(s.sec.rchat ?? []), message(s.sec.rchat, me, m, now)].slice(-MAX_CHAT);
  },
};

function message(list, seat, m, now) {
  const text = String(m ?? '').trim().slice(0, 500);
  demand(text, 'invalid');
  return { id: (list?.at(-1)?.id ?? 0) + 1, s: seat, m: text, at: now };
}

/** Виконати хід гравця ctx.uid або кинути Refused. */
export function play(s, move, args, ctx) {
  demand(Object.hasOwn(MOVES, move), 'unknown');
  MOVES[move](s, { ...ctx, me: s.pub.who[ctx.uid] ?? null }, args ?? {});
}

// ───────────────────────── Хід гри ─────────────────────────

const turn = (s, { now }, ph, change) => { s.pub.g.t = { ...s.pub.g.t, ph, at: now, ...change }; return true; };
const kill = (s, seat, by) => put(s.pub.g, 'dead', seat, { k: s.pub.g.t.k, by, role: s.sec.roles[seat] });
const owns = (s, ctx, seat, item) => (ctx.items[s.pub.seats[seat].u]?.[item] ?? 0) > 0;
/** Додати чи забрати речі й дукати; key не дає зробити це двічі. */
const give = (s, ctx, seat, what, count) => {
  const { g } = s.pub;
  ctx.wallet.push({ uid: s.pub.seats[seat].u, what, count, key: `${g.at}/${g.t.k}/${seat}/${what}/${count}` });
};
const stoppedAt = (s, k) => nightFacts(s.sec.act?.[k], roleAt(s)).stopped;
function voiceless(s, seat) {
  const { k } = s.pub.g.t;
  const dawn = s.pub.g.dawn?.[k];
  return stoppedAt(s, k).includes(seat) || (dawn?.w === 'curse' && dawn.wv === seat);
}

/** Коли ведучому варто прокинутися наступного разу (або null). */
export function nextStepAt(s) {
  const { g, cfg } = s.pub;
  if (!g) return null;
  const { at, ph } = g.t;
  const soon = Math.max(at, s.sec.acted ?? 0) + RETHINK_MS;
  switch (ph) {
    case 'deal': return at + SHUFFLE_MS;
    case 'night': return nightDone(s) ? Math.min(soon, at + cfg.n * 1000) : at + cfg.n * 1000;
    case 'day': return Object.keys(g.ready?.[g.t.k] ?? {}).length * 2 > living(s).length ? at : at + cfg.d * 1000;
    case 'vote': return living(s).every((seat) => g.votes?.[g.t.k]?.[seat] || voiceless(s, seat)) ? Math.min(soon, at + cfg.v * 1000) : at + cfg.v * 1000;
    case 'otaman': return at + OTAMAN_MS;
    case 'verdict': return at + VERDICT_MS;
    default: return null;
  }
}

/** Зробити всі кроки, час яких настав. Повертає true, якщо щось змінилося. */
export function advance(s, ctx) {
  let moved = false;
  for (let at = nextStepAt(s); at !== null && at <= ctx.now; at = nextStepAt(s)) {
    STEPS[s.pub.g.t.ph](s, ctx);
    moved = true;
  }
  return moved;
}

function nightDone(s) {
  const acts = s.sec.act?.[s.pub.g.t.k] ?? {};
  const waiting = living(s).some((seat) => NIGHT_ROLES.includes(roleAt(s)(seat)) && !acts[s.sec.roles[seat]]);
  return !waiting && new Set(ROBBERS.map((r) => acts[r]?.t).filter(Boolean)).size <= 1;
}

const STEPS = {
  deal: (s, ctx) => turn(s, ctx, 'night', { k: 'n1', n: 1 }),

  night(s, ctx) {
    const { g } = s.pub;
    const { k } = g.t;
    const acts = s.sec.act?.[k] ?? {};
    const { confession, stopped } = nightFacts(acts, roleAt(s));
    const target = (card) => (acts[card]?.t && !stopped.includes(holder(s, card)) ? acts[card].t : null);
    const dawn = { c: (acts.character?.k === 'kill' && target('character')) || '-' };

    const picks = ROBBERS.map(target).filter(Boolean);
    const [victim] = picks;
    if (!victim) dawn.r = 'idle';
    else if (picks.some((seat) => seat !== victim)) dawn.r = 'split';
    else {
      dawn.v = victim;
      if (target('healer') === victim) dawn.r = 'heal';
      else if (confession === victim) dawn.r = 'priest';
      else if (dawn.c !== victim && owns(s, ctx, victim, 'ladanka')) dawn.r = 'lad';
      else dawn.r = 'dead';
    }
    if (dawn.r === 'lad') give(s, ctx, victim, 'ladanka', -1);
    if (dawn.r === 'dead') kill(s, victim, dawn.c === victim ? 'b' : 'r');
    if (dawn.c !== '-' && !g.dead?.[dawn.c]) kill(s, dawn.c, 'c');

    const spell = target('witch');
    dawn.w = 'none';
    if (spell && alive(s, spell)) {
      dawn.wv = spell;
      dawn.w = !stopped.includes(spell) && owns(s, ctx, spell, 'chalk') ? 'chalk' : 'curse';
      if (dawn.w === 'chalk') give(s, ctx, spell, 'chalk', -1);
    }
    put(g, 'dawn', k, dawn);
    if (!wonBySomeone(s, ctx)) turn(s, ctx, 'day');
  },

  day: (s, ctx) => turn(s, ctx, 'vote'),

  vote(s, ctx) {
    const { g } = s.pub;
    const { k } = g.t;
    const votes = g.votes?.[k] ?? {};
    const pipes = g.pipe?.[k] ?? {};
    // люлька згорає, лише якщо голос зараховано; інакше вертається власнику
    for (const seat of Object.keys(pipes)) if (!votes[seat]?.t) give(s, ctx, seat, 'pipe', 1);
    const { c, leaders: [a, ...rest] } = countVotes(living(s), votes, pipes);
    const tally = { c, res: a ? (rest.length ? 'tie' : 'one') : 'none', ...(a && { a }) };
    put(g, 'tally', k, tally);
    if (tally.res === 'one') { tally.x = a; kill(s, a, 'v'); }
    if (tally.res === 'tie') {
      const otaman = holder(s, 'otaman');
      if (otaman && alive(s, otaman) && !voiceless(s, otaman)) return turn(s, ctx, 'otaman');
      tally.o = 'none';
    }
    return turn(s, ctx, 'verdict');
  },

  otaman(s, ctx) {
    s.pub.g.tally[s.pub.g.t.k].o = 'late';
    turn(s, ctx, 'verdict');
  },

  verdict(s, ctx) {
    const { g } = s.pub;
    const { k, n, z } = g.t;
    if (wonBySomeone(s, ctx)) return;
    const quiet = !s.sec.act?.[k] && !Object.keys(g.votes?.[k] ?? {}).length && !g.ready?.[k];
    if (quiet && z >= IDLE_ROUNDS - 1) finish(s, ctx, 'idle');
    else turn(s, ctx, 'night', { k: `n${n + 1}`, n: n + 1, z: quiet ? z + 1 : 0 });
  },
};

function wonBySomeone(s, ctx) {
  const seats = living(s);
  const win = winnerOf(seats.length, seats.filter((seat) => roleAt(s)(seat) === 'robber').length);
  if (win) finish(s, ctx, win);
  return Boolean(win);
}

function finish(s, ctx, win) {
  const { g } = s.pub;
  g.win = win;
  turn(s, ctx, 'over');
  if (!['village', 'robbers'].includes(win)) return;
  for (const seat of SEATS.filter((x) => s.pub.seats[x])) {
    const reward = rewardFor(seat, g, s.sec);
    put(g, 'paid', seat, reward);
    give(s, ctx, seat, 'd', reward.a);
    give(s, ctx, seat, 'g', 1);
    if (reward.w) give(s, ctx, seat, 'w', 1);
  }
}

// ───────────────────────── Що бачить гравець ─────────────────────────

/** Частина стану, яку дозволено знати гравцеві uid. */
export function viewFor(s, uid) {
  const { g } = s.pub;
  const me = s.pub.who[uid];
  const { roles = {}, act = {}, traitor = null, rchat = [] } = s.sec;
  const view = { roles: {}, acts: {}, stopped: {}, checks: {}, whispers: [], oath: null, sec: null };
  if (!g || g.t.ph === 'deal') return view;
  if (g.t.ph === 'over') return { ...view, roles, sec: { roles, act, traitor } };
  for (const seat of Object.keys(g.dead ?? {})) view.roles[seat] = roles[seat];
  if (!me) return view;

  const card = roles[me];
  const role = roleOf(card);
  const show = (seat) => { view.roles[seat] = roles[seat]; };
  show(me);
  if (role === 'robber') {
    SEATS.filter((seat) => roleAt(s)(seat) === 'robber').forEach(show);
    if (alive(s, me)) {
      for (const r of ROBBERS) if (act[g.t.k]?.[r]) view.acts[r] = act[g.t.k][r];
      view.whispers = rchat;
    }
  }
  if (act[g.t.k]?.[card]) view.acts[card] = act[g.t.k][card];
  if (role === 'traitor') view.oath = traitor;
  for (let n = 1; n <= g.t.n; n += 1) {
    const k = `n${n}`;
    if (n === g.t.n && g.t.ph === 'night') break;
    view.stopped[k] = stoppedAt(s, k).includes(me);
    if (role === 'character' && act[k]?.character?.k === 'check') {
      const { t } = act[k].character;
      view.checks[k] = { seat: t, ok: !view.stopped[k] };
      if (!view.stopped[k]) show(t);
    }
  }
  return view;
}
