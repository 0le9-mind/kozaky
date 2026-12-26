// Гравець: вхід у гру, покупки в лавці, рейтинг. Хто саме прийшов, перевірив Telegram.

import { buy, greet, playerFrom, richest } from '../lib/players.js';

const pack = (answer) => ({ json: JSON.stringify(answer) });

export default async function player({ item, top }, { initData }) {
  const me = playerFrom(initData.user);
  if (top) return pack((await richest()).map(({ id, name, d }) => ({ n: name, d, me: String(id) === me.uid })));
  if (item) return pack(await buy(me.uid, item));
  return pack({ uid: me.uid, ...await greet(me) });
}
