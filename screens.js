// Екрани гри. Кожна функція бере стан s і повертає розмітку; сама нічого не змінює.
// Кнопки мають data-do="назва дії", а самі дії описано в app.js.

import {
  JOINS_AT, MAX_PLAYERS, MIN_PLAYERS, NIGHT_ROLES, PRICES, REWARDS, ROBBERS, ROLES, TIMES, countVotes, deckFor, nightFacts, roleOf, teamOf,
} from './game.js';

// ───────────────────────── Дрібниці ─────────────────────────

class Markup { constructor(text) { this.text = text; } }
const clean = (value) => {
  if (value instanceof Markup) return value.text;
  if (Array.isArray(value)) return value.map(clean).join('');
  return value == null || typeof value === 'boolean' ? '' : String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
};
/** Розмітка, у якій усі підставлені значення знешкоджено: чуже ім'я не стане тегом. */
export const html = (parts, ...values) => new Markup(parts.reduce((all, part, i) => all + clean(values[i - 1]) + part));

let t; // переклад як звичайний текст
let comma; // чим розділяють імена
const list = (names) => names.join(comma);
/** Переклад, у якому є теги <b>; підставлені слова знешкоджено. */
const say = (key, words = {}) => new Markup(t(key, Object.fromEntries(Object.entries(words).map(([name, word]) => [name, clean(word)]))));

const icon = (name) => html`<svg class="i" aria-hidden="true"><use href="ui.svg#${name}"/></svg>`;
const thing = (name) => html`<img class="thing" src="${name}.svg" alt="">`;
const money = (count) => html`<span class="money">${thing('ducat')}<b>${count}</b></span>`;
const face = (role) => html`<img class="face" src="face-${role}.webp" alt="" loading="lazy">`;
const button = (action, label, { sign, picture, arg = '', look = '', off } = {}) => html`
  <button type="button" class="btn ${look}" data-key="${action} ${arg}" data-do="${action}" data-arg="${arg}"${off && new Markup(' disabled')}>${sign && icon(sign)}${picture && thing(picture)}<span>${label}</span></button>`;
const round = (action, sign, label, arg = '') => html`
  <button type="button" class="round" data-do="${action}" data-arg="${arg}" aria-label="${label}">${icon(sign)}</button>`;
const card = (look, ...inside) => html`<section class="card ${look}" data-key="${look}">${inside}</section>`;
const title = (sign, label, extra) => html`<h2>${icon(sign)}<span>${label}</span>${extra}</h2>`;
const center = (sign, text) => html`<p class="center">${icon(sign)}${text}</p>`;
const roleName = (which) => (which ? t(`role.${roleOf(which)}.name`) : '…');
const avatar = ({ name, photo, online = true }) => html`
  <span class="avatar${!online && ' away'}" style="--hue:${[...name].reduce((sum, c) => sum + c.codePointAt(0) * 7, 0) % 360}">${[...name][0]}${photo && html`<img src="${photo}" alt="" loading="lazy" referrerpolicy="no-referrer">`}</span>`;
/** Плитка гравця, якого можна обрати. */
const tile = (player, { action, picked, off, badge, below }) => html`
  <button type="button" class="tile${picked && ' picked'}" data-key="${player.seat}" data-do="${action}" data-arg="${player.seat}" aria-pressed="${picked ? 'true' : 'false'}"${off && new Markup(' disabled')}>
    ${avatar(player)}<span class="name">${player.name}</span>${badge}${below}
  </button>`;
const writeForm = (s, action, hint) => html`
  <form class="field" data-key="${action}" data-form="${action}">
    <input name="text" value="${s.drafts[action] ?? ''}" placeholder="${hint}" aria-label="${hint}" maxlength="500" autocomplete="off" enterkeyhint="send">
    <button class="round" aria-label="${t('app.send')}">${icon('send')}</button>
  </form>`;

// ───────────────────────── Увесь екран ─────────────────────────

export function screen(s) {
  ({ t } = s);
  comma = { ar: '، ', ja: '、', zh: '、' }[s.lang] ?? ', ';
  const { room } = s;
  const phase = room?.pub ? room.phase : 'home';
  const scene = {
    home: 'intro',
    lobby: 'lobby',
    deal: 'lobby',
    night: room?.role === 'robber' && room.alive ? 'robbers' : 'night',
    over: { village: 'village-wins', robbers: 'robbers-win' }[room?.g?.win] ?? 'lobby',
  }[phase] ?? 'day';
  return html`
    <div class="scene" data-key="${scene}"><img src="scene-${scene}.webp" alt=""></div>
    ${room ? roomBar(room) : homeBar(s)}
    <main class="page ${phase}" data-key="page-${phase}">${room ? roomPage(s) : home(s)}</main>
    ${!s.online && html`<p class="offline" data-key="offline">${icon('wifi-off')}${t('app.offline')}</p>`}
    ${s.sheet && sheet(s)}
    ${s.toast && html`<p class="toast" data-key="toast${s.toast.id}" role="status">${s.toast.text}</p>`}`;
}

// ───────────────────────── Головна ─────────────────────────

const homeBar = (s) => html`
  <header class="bar" data-key="bar-home">
    <button type="button" class="chip" data-do="open" data-arg="language">${icon('globe')}<span>${s.languages[s.lang]}</span></button>
    ${s.wallet && html`<button type="button" class="chip" data-do="open" data-arg="shop" aria-label="${t('home.shop')}">${money(s.wallet.d)}</button>`}
  </header>`;

function home(s) {
  const waiting = s.status === 'loading';
  return html`
    <div class="hero"><h1>${t('app.title')}</h1><p>${t('app.tagline')}</p></div>
    <div class="stitch"></div>
    ${s.suggest && button('speak', s.languages[s.suggest], { sign: 'globe', arg: s.suggest, look: 'quiet' })}
    ${s.status === 'broken' && card('notice', title('wifi-off', t('app.broken')), html`<p>${s.problem}</p>`, button('retry', t('app.retry'), { sign: 'refresh' }))}
    ${s.status === 'setup' && card('notice', html`<p>${t('home.offline')}</p>`, s.problem && html`<p class="dim">${s.problem}</p>`)}
    ${(waiting || s.status === 'ready') && html`
      <div class="stack" data-key="play">
        ${s.last && button('enter', t('home.return', { code: s.last }), { sign: 'door', arg: s.last, look: 'gold', off: waiting })}
        ${button('create', t(waiting ? 'app.loading' : 'home.create'), { sign: waiting ? 'candle' : 'plus', look: s.last ? '' : 'gold', off: waiting })}
        <form class="field" data-form="enter">
          <input name="text" placeholder="${t('home.code')}" aria-label="${t('home.code')}" maxlength="80" autocomplete="off" autocapitalize="characters" spellcheck="false">
          <button class="btn"${waiting && new Markup(' disabled')}><span>${t('home.enter')}</span></button>
        </form>
      </div>`}
    ${s.canPractice && button('practice', t('home.practice'), { sign: 'bots', look: s.status === 'setup' ? 'gold' : '' })}
    <nav class="tiles">
      ${[['rules', 'book'], ['shop', 'shop'], ['profile', 'user'], ['top', 'trophy']].map(([name, sign]) => html`
        <button type="button" data-do="open" data-arg="${name}"${name !== 'rules' && !s.wallet && new Markup(' disabled')}>${icon(sign)}<span>${t(`home.${name}`)}</span></button>`)}
    </nav>`;
}

// ───────────────────────── Кімната ─────────────────────────

function roomBar(room) {
  const { phase, g, deadline } = room;
  const name = phase === 'lobby' ? t(room.practice ? 'practice.title' : 'lobby.title') : t(`phase.${phase}`, { round: g.t.n });
  return html`
    <header class="bar" data-key="bar-room">
      ${round('back', 'back', t('app.back'))}
      <strong>${room.pub && name}</strong>
      ${deadline && html`<span class="candle" data-key="${deadline}" data-from="${g.t.at}" data-until="${deadline}"><i class="wax"><i class="flame"></i></i><b></b></span>`}
      ${room.card && phase !== 'over' && html`<button type="button" class="round mine" data-do="open" data-arg="card" aria-label="${t('card.mine')}"><img src="card-back.svg" alt=""></button>`}
      ${room.pub && round('open', 'menu', t('app.menu'), 'menu')}
    </header>`;
}

const PAGES = { lobby, deal, night, dawn, day, vote, otaman, verdict, over };
function roomPage(s) {
  if (s.room.pub === undefined) return center('candle', t('room.loading'));
  if (s.room.pub === null) return card('notice', html`<p>${t('room.missing')}</p>`, button('home', t('room.home'), { sign: 'door' }));
  return PAGES[s.room.phase](s);
}

function lobby(s) {
  const { room } = s;
  const { players, seat, isHost } = room;
  const { cfg } = room.pub;
  const enough = players.length >= MIN_PLAYERS;
  return html`
    <p class="lead">${t(room.practice ? 'practice.note' : 'lobby.intro')}</p>
    ${room.practice
      ? card('row', html`<span>${t('practice.size')}</span><span class="stepper">${round('size', 'minus', '−', -1)}<b>${players.length}</b>${round('size', 'plus', '+', 1)}</span>`)
      : card('invite',
        html`<p class="code"><small>${t('home.code')}</small><b>${room.code}</b></p>`,
        button('copy', t('lobby.copy'), { sign: 'link', look: 'gold' }),
        button('share', t('lobby.share'), { sign: 'share' }))}
    ${card('people', title('users', t('lobby.count', { count: players.length, max: MAX_PLAYERS })), html`<ol>${players.map((p) => html`
      <li data-key="${p.seat}">${avatar(p)}<span class="name">${p.name}</span>
        ${p.me && html`<small class="tag">${t('app.you')}</small>`}
        ${p.host && html`<small class="tag gold">${icon('crown')}${t('lobby.host')}</small>`}
        ${isHost && !p.me && !room.practice && round('person', 'menu', p.name, p.seat)}
      </li>`)}</ol>`)}
    ${card('deck', title('lock', t('lobby.deck')), faces(deckFor(Math.max(players.length, MIN_PLAYERS), cfg.off)),
      html`<p class="times">${[['moon', cfg.n], ['sun', cfg.d], ['hand', cfg.v]].map(([sign, n]) => html`<span>${icon(sign)}${t('app.seconds', { n })}</span>`)}</p>`,
      isHost && button('open', t('settings.title'), { sign: 'gear', arg: 'settings', look: 'quiet' }))}
    ${!room.practice && chat(s)}
    ${seat && !isHost && room.hostIsAway && button('takeHost', t('lobby.takeHost'), { sign: 'crown' })}
    ${seat && !room.practice && button('leave', t('lobby.leave'), { sign: 'door', look: 'quiet' })}
    <div class="dock">
      ${!enough && html`<p>${t('lobby.need', { min: MIN_PLAYERS })}</p>`}
      ${isHost ? button('start', t('lobby.start'), { sign: 'sabre', look: 'gold', off: !enough })
        : seat ? enough && html`<p>${t('lobby.wait')}</p>`
          : players.length < MAX_PLAYERS ? button('sit', t('lobby.join'), { sign: 'sabre', look: 'gold' }) : html`<p>${t('lobby.full')}</p>`}
    </div>`;
}

/** Портрети ролей і скільки кожної. */
function faces(slots) {
  const count = {};
  for (const slot of slots) count[roleOf(slot)] = (count[roleOf(slot)] ?? 0) + 1;
  return html`<ul class="faces">${ROLES.filter((role) => count[role]).map((role) => html`
    <li data-key="${role}">${face(role)}<span>${roleName(role)}${count[role] > 1 && ` ×${count[role]}`}</span></li>`)}</ul>`;
}

function deal() {
  return html`<div class="shuffle">${[1, 2, 3].map(() => html`<img src="card-back.svg" alt="">`)}</div><p class="center">${t('deal.text')}</p>`;
}

// ───────────────────────── Ніч ─────────────────────────

function night(s) {
  const { room } = s;
  const { role, myAct } = room;
  if (!room.alive) return html`${watching(s)}${survivors(room)}`;
  if (!role) return center('candle', t('phase.deal'));
  const busy = NIGHT_ROLES.includes(role);
  const done = Boolean(myAct) && role !== 'robber';
  const kind = role === 'character' ? myAct?.k : role;
  const alone = role === 'robber' && !room.allies.length;
  const task = role === 'traitor' ? room.oath ? say('night.oath.done', { team: t(`team.${room.oath}`) }) : t('night.traitor')
    : !busy ? t('night.sleep') : done ? t('night.wait') : t(`night.${role}`);
  return html`
    ${card('turn', face(role), html`<div><b>${roleName(role)}</b><p>${task}</p>
      ${myAct && html`<p class="done">${icon('check')}<span>${myAct.x ? t('night.ok.skip') : say(alone ? 'night.do.robber' : `night.ok.${kind}`, { target: room.name(myAct.t) })}</span></p>`}</div>`)}
    ${role === 'traitor' && !room.oath && html`<div class="pair">${['village', 'robbers'].map((side) => button('swear', t(`night.oath.${side}`), { sign: side === 'village' ? 'shield' : 'sabre', arg: side }))}</div>`}
    ${busy && !done && choice(s)}
    ${role === 'robber' && whispers(s)}
    ${(!busy || done) && survivors(room)}`;
}

/** Кого обрати вночі. Розбійник обирає одним дотиком, бо може передумати; решта ще й підтверджує. */
function choice(s) {
  const { room, mode } = s;
  const { role, allies, myAct } = room;
  const hunting = role === 'robber';
  const choices = room.players.filter((p) => p.alive && !allies.includes(p.seat) && (!p.me || role === 'healer'));
  const pick = hunting ? myAct?.t : choices.find((p) => p.seat === s.pick)?.seat;
  const kind = role === 'character' ? mode : role;
  const plans = room.players.filter((p) => allies.includes(p.seat) && room.acts[room.roles[p.seat]]?.t);
  return html`
    ${role === 'character' && html`<div class="switch">${['check', 'kill'].map((name) => html`
      <button type="button" data-do="mode" data-arg="${name}" aria-pressed="${mode === name ? 'true' : 'false'}">${icon(name === 'check' ? 'eye' : 'sabre')}${t(`night.${name}`)}</button>`)}</div>`}
    <div class="grid">${choices.map((p) => tile(p, {
      action: hunting ? 'hunt' : 'pick',
      picked: p.seat === pick,
      below: html`<span class="voters">${plans.filter((ally) => room.acts[room.roles[ally.seat]].t === p.seat).map(avatar)}</span>`,
    }))}</div>
    ${plans.map((ally) => html`<p class="done">${icon('sabre')}<span>${say('night.ally', { name: ally.name, target: room.name(room.acts[room.roles[ally.seat]].t) })}</span></p>`)}
    <div class="dock">
      ${!hunting && button('act', pick ? t(`night.do.${kind}`, { target: room.name(pick) }) : t('night.choose'), { arg: kind, look: kind === 'kill' ? 'red' : 'gold', off: !pick })}
      ${!myAct?.x && button('skip', t('night.skip'), { look: 'quiet' })}
    </div>`;
}

function whispers(s) {
  const { room } = s;
  if (!room.allies.length && !room.whispers.length) return card('alone', html`<p>${t('card.alone')}</p>`);
  return card('chat secret', title('lock', t('whisper.title')), talk(room, room.whispers, 'whisper.empty'), writeForm(s, 'whisper', t('whisper.hint')));
}

/** Хто живий і які ролі ще в грі: склад відомий усім, а роль загиблого оголошують. */
function survivors(room) {
  const { g, living } = room;
  const fallen = Object.values(g.dead ?? {}).map(({ role }) => role);
  return card('living', title('users', t('alive.count', { count: living.length, all: g.size })),
    html`<p>${list(living.map((seat) => room.name(seat)))}</p>`,
    faces(Object.keys(g.deck).filter((slot) => !fallen.includes(slot))));
}

function dawn() { return center('sun', t('phase.dawn')); }

// ───────────────────────── День ─────────────────────────

/** Що сталося вночі k: значок і рядок для кожної новини. */
function nightNews(room, k) {
  const { r, v, c, w, wv } = room.g.dawn?.[k] ?? {};
  if (!r) return [];
  const about = (seat) => ({ name: room.name(seat), role: roleName(room.roles[seat]) });
  const lines = r === 'dead' ? [] : [[{ idle: 'moon', split: 'split', heal: 'heart', priest: 'pray', lad: 'shield' }[r], say(`news.${r}`, about(v))]];
  const deaths = Object.entries(room.g.dead ?? {}).filter(([, death]) => death.k === k && death.by !== 'v');
  for (const [seat, { by }] of deaths.sort(([a]) => (a === c ? -1 : 1))) lines.push(['skull', say(`news.death.${by}`, about(seat))]);
  if (w === 'curse' || w === 'chalk') lines.push([w === 'curse' ? 'spell' : 'shield', say(`news.${w}`, about(wv))]);
  return lines;
}
const newsList = (lines) => html`<ul class="news">${lines.map(([sign, line]) => html`<li>${icon(sign)}<span>${line}</span></li>`)}</ul>`;

/** Кого я вивідав уночі k. */
function secretOf(room, k) {
  const { seat, ok } = room.checks[k] ?? {};
  return ok && ['eye', say('notice.check', { name: room.name(seat), role: roleName(room.roles[seat]) })];
}

/** Те, що про цю ніч дізнався лише я. Відповідь приходить, навіть якщо я тієї ночі загинув. */
function notices({ room }) {
  const { k } = room;
  const lines = [
    room.stopped[k] && room.myAct?.t && ['cross-out', t('notice.stopped')],
    secretOf(room, k),
    room.alive && room.voiceless && ['hand', t('notice.voiceless')],
  ].filter(Boolean);
  return lines.length > 0 && card('private', html`<small>${icon('lock')}${t('notice.private')}</small>`, newsList(lines));
}

function day(s) {
  const { room } = s;
  const need = Math.floor(room.living.length / 2) + 1;
  const ready = room.readySeats.length;
  const mine = room.readySeats.includes(room.seat);
  return html`
    ${card('paper', title('scroll', t('news.title')), newsList(nightNews(room, room.k)))}
    ${notices(s)}
    ${!room.alive && watching(s)}
    ${survivors(room)}
    <p class="lead">${t('day.talk')}</p>
    ${chat(s)}
    <div class="dock">
      ${room.alive ? button('ready', html`${t('day.ready')}<small>${t('day.count', { ready, need })}</small>`, { sign: mine ? 'check' : 'hand', look: 'gold', off: mine }) : html`<p>${t('day.count', { ready, need })}</p>`}
    </div>`;
}

/** Хто говорить. Після партії місце міг зайняти хтось інший, тому ім'я записано в самому слові. */
const speaker = (room, { s, n }) => (n && n !== room.pub.seats?.[s]?.n ? n : room.name(s));
const talk = (room, messages, empty) => html`<ol class="talk" data-tail>${messages.map((line) => html`
  <li data-key="${line.id}" class="${line.s === room.seat && 'own'}${line.last && ' last'}">${line.last && html`<small>${icon('candle')}${t('chat.last')}</small>`}<b>${speaker(room, line)}</b> ${line.m}</li>`)}
  ${!messages.length && html`<li class="dim">${t(empty)}</li>`}</ol>`;

function chat(s) {
  const { room } = s;
  const may = room.seat && (room.alive || ['lobby', 'over'].includes(room.phase));
  const lines = room.chat.filter(({ at }) => !room.g || at >= room.g.at); // під час гри — лише слова цієї партії
  return card('chat', title('chat', t('chat.title')), talk(room, lines, 'chat.empty'), may && writeForm(s, 'say', t('chat.hint')));
}

/** Загиблий або глядач. */
function watching(s) {
  const { room } = s;
  if (!room.seat) return card('notice', html`<p>${icon('eye')}${t('watch.text')}</p>`);
  return card('notice', title('skull', t('dead.title')), html`<p>${t('dead.text')}</p>`,
    room.g.last?.[room.seat] ? html`<p class="dim">${t('last.done')}</p>` : html`<p>${t('last.ask')}</p>${writeForm(s, 'say', t('last.hint'))}`);
}

// ───────────────────────── Рада ─────────────────────────

function vote(s) {
  const { room, wallet } = s;
  const { living, votes, pipes, seat } = room;
  const { c } = countVotes(living, votes, pipes);
  const mine = votes[seat];
  const may = room.alive && !room.voiceless;
  const most = Math.max(...Object.values(c));
  return html`
    ${card('live', title('bell', t('vote.live'), html`<small>${t('vote.voted', { count: Object.keys(votes).length, all: living.length })}</small>`), voteLog(room))}
    ${card('council',
      title('hand', t('vote.ask')),
      room.alive && html`<p class="dim">${t(may ? 'vote.hint' : 'notice.voiceless')}</p>`,
      html`<div class="grid">${room.players.filter((p) => p.alive).map((p) => tile(p, {
        action: 'vote',
        picked: mine?.t === p.seat,
        off: !may || p.me,
        badge: c[p.seat] > 0 && html`<b class="count${c[p.seat] === most && ' most'}" data-key="${c[p.seat]}">${c[p.seat]}</b>`,
        below: html`<span class="voters">${room.players.filter((voter) => votes[voter.seat]?.t === p.seat).map((voter) => html`<span${pipes[voter.seat] && new Markup(' class="smoking"')} data-key="${voter.seat}">${avatar(voter)}</span>`)}</span>`,
      }))}</div>`,
      may && (pipes[seat] ? html`<p class="done">${thing('pipe')}<span>${t('vote.pipe.on')}</span></p>`
        : wallet?.pipe > 0 && button('pipe', t('vote.pipe'), { picture: 'pipe' })))}
    ${!room.alive && watching(s)}
    ${chat(s)}
    ${may && html`<div class="dock"><div class="pair">
      ${button('abstain', t(mine?.x ? 'vote.abstained' : 'vote.abstain'), { sign: mine?.x ? 'check' : 'minus', look: mine?.x ? 'on' : '', off: mine?.x })}
      ${button('unvote', t('vote.cancel'), { sign: 'cross-out', off: !mine })}
    </div></div>`}`;
}

/** Хто за кого — щойно хтось проголосував, передумав або забрав голос. Найновіше згори. */
function voteLog(room) {
  const signs = { vote: 'hand', change: 'refresh', cancel: 'cross-out', abstain: 'minus' };
  return html`<ol class="log" aria-live="polite">${[...room.log].reverse().map(({ id, voter, kind, target }) => html`
    <li data-key="${id}" class="${kind}">${icon(signs[kind])}<span>${say(`vote.log.${kind}`, { voter: room.name(voter), target: target && room.name(target) })}</span></li>`)}
    ${!room.log.length && html`<li class="dim">${t('vote.live.empty')}</li>`}</ol>`;
}

/** Підсумковий протокол Ради k: остаточні голоси всіх, хто був тоді живий. */
function protocol(room, k) {
  const { votes = {}, pipe = {}, dead = {} } = room.g;
  const sums = Object.entries(room.g.tally?.[k]?.c ?? {}).filter(([, sum]) => sum).sort(([, a], [, b]) => b - a);
  const number = (key) => Number(key.slice(1));
  const present = room.players.filter(({ seat }) => !dead[seat] || number(dead[seat].k) > number(k) || (dead[seat].k === k && dead[seat].by === 'v'));
  const cast = present.filter((p) => votes[k]?.[p.seat]).sort((a, b) => votes[k][a.seat].at - votes[k][b.seat].at);
  const silent = present.filter((p) => !votes[k]?.[p.seat]);
  return html`
    <ul class="protocol">${cast.map(({ seat, name }) => html`<li><b>${name}</b>${icon('back')}<span>${votes[k][seat].t ? room.name(votes[k][seat].t) : t('protocol.abstain')}${pipe[k]?.[seat] && votes[k][seat].t && html`<em>${thing('pipe')}×2</em>`}</span></li>`)}</ul>
    ${sums.length > 0 && html`<p class="sums">${sums.map(([seat, sum]) => html`<span><b>${room.name(seat)}</b> — ${sum}</span>`)}</p>`}
    ${!cast.length && html`<p class="dim">${t('protocol.none')}</p>`}
    ${cast.length > 0 && silent.length > 0 && html`<p class="dim">${t('protocol.silent', { names: list(silent.map((p) => p.name)) })}</p>`}`;
}

function verdictLine(room, k) {
  const { res, x, o } = room.g.tally?.[k] ?? {};
  if (!res) return null;
  return say(`verdict.${x ? (o === 'said' ? 'otaman' : 'executed') : res === 'none' ? 'none' : o === 'late' ? 'late' : 'tie'}`, { name: x && room.name(x) });
}

function otaman(s) {
  const { room } = s;
  const { tally } = room;
  const judge = room.role === 'otaman' && room.alive;
  const leaders = room.players.filter((p) => p.alive && tally.c[p.seat] === tally.c[tally.a]);
  const pick = leaders.find((p) => p.seat === s.pick);
  return html`
    ${card('council', title('mace', t('phase.otaman')), html`<p>${t(judge ? 'otaman.ask' : 'otaman.wait')}</p>`,
      html`<div class="grid">${leaders.map((p) => tile(p, { action: 'pick', picked: judge && p === pick, off: !judge, badge: html`<b class="count most">${tally.c[p.seat]}</b>` }))}</div>`)}
    ${card('ballots', title('scroll', t('protocol.title')), protocol(room, room.k))}
    ${chat(s)}
    ${judge && html`<div class="dock">${button('judge', pick ? t('otaman.do', { target: pick.name }) : t('night.choose'), { sign: 'mace', look: 'red', off: !pick })}</div>`}`;
}

function verdict(s) {
  const { room } = s;
  const { x } = room.tally ?? {};
  const executed = room.players.find((p) => p.seat === x);
  return html`
    ${card('sentence', executed && html`<div class="executed">${room.roles[x] ? html`<img src="role-${roleOf(room.roles[x])}.webp" alt="">` : avatar(executed)}</div>`,
      html`<p>${verdictLine(room, room.k)}</p>`, executed && html`<p>${say('verdict.role', { role: roleName(room.roles[x]) })}</p>`)}
    ${!room.alive && watching(s)}
    ${card('ballots', title('scroll', t('protocol.title')), protocol(room, room.k))}
    ${chat(s)}`;
}

// ───────────────────────── Кінець гри ─────────────────────────

function over(s) {
  const { room } = s;
  const { g, sec, seat } = room;
  const mine = g.paid?.[seat];
  const base = mine && (mine.w && !g.dead?.[seat] ? 'win' : g.dead?.[seat] ? 'dead' : 'survived');
  const atDawn = room.tally || g.win === 'stop' ? [] : nightNews(room, room.k); // гра скінчилася вночі — розповісти, що сталося
  return html`
    <div class="hero"><h1>${t(`over.${g.win}.title`)}</h1><p>${t(`over.${g.win}.text`)}</p></div>
    ${mine && card('reward', html`<p>${t('over.reward')}</p><p class="sum">${thing('ducat')}<b>+${mine.a}</b></p>
      <p class="dim">${t(`reason.${base}`)}${mine.a > REWARDS[base] && html`<br>${t('reason.bonus', { n: mine.a - REWARDS[base] })}`}</p>`)}
    ${atDawn.length > 0 && card('paper', title('scroll', t('news.title')), newsList(atDawn))}
    ${card('cast', title('users', t('over.roles')), sec ? html`<ul>${room.players.map((p) => html`
      <li data-key="${p.seat}" class="${!p.alive && 'fallen'}">${face(roleOf(room.roles[p.seat]))}
        <span><b>${p.name}</b><small>${roleName(room.roles[p.seat])} · ${t(p.alive ? 'over.alive' : 'over.dead')}</small></span>
        ${g.paid?.[p.seat]?.w && icon('trophy')}${g.paid?.[p.seat] && money(`+${g.paid[p.seat].a}`)}</li>`)}</ul>` : center('candle', '…'))}
    ${button('open', t('history.title'), { sign: 'scroll', arg: 'history' })}
    ${chat(s)}
    <div class="dock">${room.isHost ? button('again', t('over.again'), { sign: 'refresh', look: 'gold' })
      : seat && (room.hostIsAway ? button('takeHost', t('lobby.takeHost'), { sign: 'crown' }) : html`<p>${t('over.wait')}</p>`)}</div>`;
}

/** Літопис: усі ночі й Ради по черзі, а після гри — ще й таємні ходи. */
function history({ room }) {
  const { g, sec } = room;
  const nights = Array.from({ length: g.t.n }, (_, i) => `n${i + 1}`).filter((k) => g.dawn?.[k]?.r);
  const holder = (slot) => room.players.find((p) => room.roles[p.seat] === slot);
  const secrets = (k) => {
    const acts = sec?.act?.[k] ?? {};
    const { stopped } = nightFacts(acts, (seat) => roleOf(room.roles[seat]));
    return [...ROBBERS, 'healer', 'witch', 'character', 'priest', 'harlot'].filter((slot) => acts[slot]?.t).map((slot) => html`
      <li>${icon({ healer: 'heart', witch: 'spell', priest: 'pray', harlot: 'lips', character: acts[slot].k === 'kill' ? 'sabre' : 'eye' }[slot] ?? 'sabre')}
        <span>${say('history.act', { role: roleName(slot), name: holder(slot)?.name, target: room.name(acts[slot].t) })}${stopped.includes(holder(slot)?.seat) && html`<em>${t('history.stopped')}</em>`}</span></li>`);
  };
  return html`
    ${!nights.length && html`<p class="dim">${t('history.empty')}</p>`}
    ${nights.map((k, i) => html`
      <section class="round-of" data-key="${k}">
        ${title('moon', t('phase.night', { round: i + 1 }))}
        ${newsList([...nightNews(room, k), !sec && secretOf(room, k)].filter(Boolean))}
        ${sec && secrets(k).length > 0 && html`<h3>${t('history.secret')}</h3><ul class="news secret">${secrets(k)}</ul>`}
        ${g.tally?.[k] && html`<h3>${t('protocol.title')}</h3>${protocol(room, k)}<p>${verdictLine(room, k)}</p>`}
      </section>`)}
    ${sec?.traitor && html`<p>${say('history.oath', { role: roleName('traitor'), name: holder('traitor')?.name, team: t(`team.${sec.traitor}`) })}</p>`}`;
}

// ───────────────────────── Вікна, що виїжджають знизу ─────────────────────────

function sheet(s) {
  const { name } = s.sheet;
  const [heading, body] = SHEETS[name](s);
  return html`
    <div class="veil" data-key="veil" data-do="shut"></div>
    <section class="sheet of-${name}" data-key="sheet-${name}" role="dialog" aria-modal="true" aria-label="${heading}" tabindex="-1">
      <header><h2>${heading}</h2>${round('shut', 'close', t('app.close'))}</header>
      <div class="inside">${body}</div>
    </section>`;
}

const itemRow = (s, item) => html`
  <li><button type="button" data-do="item" data-arg="${item}">${thing(item)}<span><b>${t(`item.${item}.name`)}</b><small>${t(`item.${item}.desc`)}</small></span>${money(PRICES[item])}</button></li>`;

const SHEETS = {
  language: (s) => [t('app.language'), html`<div class="list">${Object.entries(s.languages).map(([code, name]) => html`
    <button type="button" lang="${code}" data-do="speak" data-arg="${code}" aria-pressed="${code === s.lang ? 'true' : 'false'}">${name}${code === s.lang && icon('check')}</button>`)}</div>`],

  /** Моя роль: картка лежить сорочкою догори, доки її не торкнешся. */
  card({ room, sheet: { opened } }) {
    const { role, allies } = room;
    return [t('card.mine'), html`
      <button type="button" class="flip${opened && ' opened'}" data-do="flip" aria-label="${opened ? roleName(role) : t('card.mine')}">
        <img class="back" src="card-back.svg" alt=""><span class="front">${opened && html`<img src="role-${role}.webp" alt=""><b>${roleName(role)}</b>`}</span>
      </button>
      ${opened ? html`
        <p>${say('card.team', { team: t(`team.${teamOf(role)}`) })}</p>
        <p>${t(`role.${role}.desc`)}</p>
        ${role === 'robber' && html`<p>${allies.length ? say('card.allies', { allies: list(allies.map((seat) => room.name(seat))) }) : t('card.alone')}</p>`}
        ${button('shut', t('card.ok'), { sign: 'check', look: 'gold' })}` : html`<p>${t('card.tap')}</p>`}`];
  },

  menu({ room, wallet }) {
    const playing = room.g && room.phase !== 'over';
    return [room.practice ? t('practice.title') : t('room.title', { code: room.code }), html`<div class="list">
      ${room.g && button('open', t('history.title'), { sign: 'scroll', arg: 'history' })}
      ${button('open', t('home.rules'), { sign: 'book', arg: 'rules' })}
      ${wallet && button('open', t('home.shop'), { sign: 'shop', arg: 'shop' })}
      ${!room.practice && button('copy', t('lobby.copy'), { sign: 'link' })}
      ${button('open', t('app.language'), { sign: 'globe', arg: 'language' })}
      ${playing && room.isHost && button('stop', t('settings.stop'), { sign: 'cross-out' })}
      ${button('back', t('room.home'), { sign: 'door' })}
    </div>`];
  },

  person({ room, sheet: { seat } }) {
    return [room.name(seat), html`<div class="list">
      ${button('makeHost', t('lobby.makeHost'), { sign: 'crown', arg: seat })}
      ${button('remove', t('lobby.remove'), { sign: 'door', arg: seat })}
    </div>`];
  },

  settings({ room }) {
    const { cfg } = room.pub;
    return [t('settings.title'), html`
      ${[['n', 'night', 'moon'], ['d', 'day', 'sun'], ['v', 'vote', 'hand']].map(([key, name, sign]) => html`
        <div class="setting"><span>${icon(sign)}${t(`settings.${name}`)}</span><div class="switch">${TIMES[key].map((n) => html`
          <button type="button" data-do="time" data-arg="${key} ${n}" aria-pressed="${cfg[key] === n ? 'true' : 'false'}">${t('app.seconds', { n })}</button>`)}</div></div>`)}
      <h3>${t('settings.roles')}</h3>
      <div class="list">${Object.keys(JOINS_AT).map((role) => html`
        <button type="button" data-do="role" data-arg="${role}" role="switch" aria-checked="${cfg.off?.[role] ? 'false' : 'true'}">${face(role)}<span><b>${roleName(role)}</b><small>${t('settings.from', { n: JOINS_AT[role] })}</small></span><i class="knob"></i></button>`)}</div>
      <p class="dim">${t('settings.hint')}</p>`];
  },

  shop: (s) => [t('home.shop'), html`
    <img class="wide" src="scene-shop.webp" alt="">
    <p class="lead">${t('shop.text')}</p>
    <p class="purse">${t('shop.purse')} ${money(s.wallet.d)}</p>
    <ul class="goods">${Object.keys(PRICES).map((item) => itemRow(s, item))}</ul>`],

  item(s) {
    const { item } = s.sheet;
    const poor = s.wallet.d < PRICES[item];
    return [t(`item.${item}.name`), html`
      <div class="show"><img src="item-${item}.webp" alt="">${thing(item)}</div>
      <p>${t(`item.${item}.card`)}</p>
      <p class="purse">${t('shop.have', { count: s.wallet[item] })} · ${t('shop.purse')} ${money(s.wallet.d)}</p>
      ${poor && html`<p class="dim">${t('shop.poor')}</p>`}
      <button type="button" class="btn gold" data-do="buy" data-arg="${item}"${(poor || s.busy) && new Markup(' disabled')}><span>${t('shop.buy')}</span>${money(PRICES[item])}</button>
      ${button('open', t('home.shop'), { sign: 'shop', arg: 'shop', look: 'quiet' })}`];
  },

  profile(s) {
    const { d, g, w } = s.wallet;
    return [t('home.profile'), html`
      <div class="me">${avatar(s.me)}<b>${s.me.name}</b>${money(d)}</div>
      <ul class="stats">
        <li><b>${g}</b><small>${t('profile.games')}</small></li><li><b>${w}</b><small>${t('profile.wins')}</small></li>
        <li><b>${(g ? w / g : 0).toLocaleString(`${s.lang}-u-nu-latn`, { style: 'percent' })}</b><small>${t('profile.rate')}</small></li>
      </ul>
      <h3>${t('profile.items')}</h3>
      <ul class="stats">${Object.keys(PRICES).map((item) => html`<li>${thing(item)}<b>${s.wallet[item]}</b><small>${t(`item.${item}.name`)}</small></li>`)}</ul>
      <h3>${t('profile.earn')}</h3>
      ${rewards()}
      ${button('open', t('home.shop'), { sign: 'shop', arg: 'shop' })}`];
  },

  top: ({ sheet: { rows } }) => [t('top.title'), !rows ? center('candle', t('app.loading')) : rows.length ? html`<ol class="top">${rows.map((row, i) => html`
    <li class="${row.me && 'own'}"${row.u && new Markup(' role="button" data-do="person"')} data-arg="${row.u ?? ''}"><i>${i + 1}</i>${avatar({ name: row.n, photo: row.p })}<span class="name">${row.n}${row.u && html`<small>@${row.u}</small>`}</span>${money(row.d)}</li>`)}</ol>` : html`<p class="dim">${t('top.empty')}</p>`],

  history: (s) => [t('history.title'), history(s)],
  rules: () => [t('home.rules'), rules()],
  name: () => [t('home.name'), html`<form class="field" data-form="name"><input name="text" maxlength="32" autocomplete="nickname" aria-label="${t('home.name')}"><button class="btn gold"><span>${t('home.name.save')}</span></button></form>`],
  claim: ({ sheet: { found } }) => [t('claim.title'), html`<div class="show"><img src="item-ducats.webp" alt=""></div>
    ${found && html`<p class="sum">${thing('ducat')}<b>+${found.d ?? 0}</b></p>`}<p>${t(found ? 'claim.done' : 'claim.none')}</p>${button('shut', t('card.ok'), { look: 'gold' })}`],
  link: ({ sheet: { link } }) => [t('lobby.copy'), html`<p>${t('lobby.copy.manual')}</p><p class="field"><input readonly data-select value="${link}" aria-label="${t('lobby.copy')}"></p>`],
  confirm: ({ sheet: { heading, text, action, look = 'gold' } }) => [heading, html`<p>${text}</p><div class="pair">${button('shut', t('app.cancel'))}${button(action, heading, { look })}</div>`],
};

const rewards = () => html`<ul class="earn">${['win', 'survived', 'dead'].map((way) => html`<li><span>${t(`rules.rewards.${way}`)}</span>${money(`+${REWARDS[way]}`)}</li>`)}</ul>`;

function rules() {
  // хто додається до гри з кожним новим гравцем
  const joins = Array.from({ length: MAX_PLAYERS - MIN_PLAYERS + 1 }, (_, i) => {
    const before = i ? deckFor(MIN_PLAYERS + i - 1) : [];
    return [MIN_PLAYERS + i, deckFor(MIN_PLAYERS + i).filter((slot) => !before.includes(slot))];
  });
  return html`
    <img class="wide" src="scene-rules.webp" alt="">
    <p>${t('rules.intro')}</p>
    <h3>${t('rules.goal.title')}</h3>
    ${['village', 'robbers', 'neutral'].map((team) => html`<p>${say(`rules.goal.${team}`)}</p>`)}
    <h3>${t('rules.flow.title')}</h3>
    <ol class="steps">${['lobby', 'roles', 'night', 'dawn', 'day', 'vote'].map((step) => html`<li>${say(`rules.flow.${step}`, { min: MIN_PLAYERS, max: MAX_PLAYERS })}</li>`)}</ol>
    <p>${t('rules.flow.end')}</p>
    <h3>${t('rules.win.title')}</h3>
    <p>${t('rules.win.text')}</p>
    <h3>${t('rules.roles.title')}</h3>
    ${ROLES.map((role) => html`<div class="about">${face(role)}<p><b>${roleName(role)}</b> · <i>${t(`team.${teamOf(role)}`)}</i><br>${say(`role.${role}.rule`)}</p></div>`)}
    <h3>${t('rules.deck.title')}</h3>
    <p>${t('rules.deck.text')}</p>
    <ul class="joins">${joins.map(([size, slots]) => html`<li><b>${size}</b>${slots.map((slot) => html`<span>${face(roleOf(slot))}${roleName(slot)}</span>`)}</li>`)}</ul>
    <h3>${t('rules.items.title')}</h3>
    ${Object.keys(PRICES).map((item) => html`<div class="about">${thing(item)}<p><b>${t(`item.${item}.name`)}</b> · ${money(PRICES[item])}<br>${t(`item.${item}.desc`)}</p></div>`)}
    <h3>${t('rules.rewards.title')}</h3>
    ${rewards()}
    <p class="dim">${t('rules.rewards.bonus')}</p>`;
}
