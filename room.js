// Кімната: телефон питає «що нового?» і передає ходи гравця.
// Відповідь — рядок JSON, у якому є лише те, що цьому гравцеві дозволено знати.

import { viewFor } from '../lib/engine.js';
import { playerFrom, walletOf } from '../lib/players.js';
import { markSeen, moveRoom, openRoom, readRoom } from '../lib/rooms.js';

const pack = (answer) => ({ json: JSON.stringify({ now: Date.now(), ...answer }) });

export default async function room({ create, code, rev, last, move, args }, { initData }) {
  const player = playerFrom(initData.user);
  if (create) return pack({ code: await openRoom(player) });
  if (!/^[A-Z2-9]{6,12}$/.test(code)) return pack({ gone: true });

  let found = await readRoom(code, Number(rev) || 0);
  if (found && (move || (found.wake && found.wake <= Date.now()))) found = await moveRoom(code, player, move, args);
  if (!found) return pack({ gone: true });
  const { state, seen, refused } = found;
  await markSeen(code, player.uid, seen);
  if (!state || found.rev === rev) return pack({ seen, refused });
  return pack({
    seen, refused, rev: found.rev, pub: state.pub, view: viewFor(state, player.uid),
    chat: state.chat.filter(({ id }) => id > (Number(last) || 0)),
    wallet: await walletOf(player.uid),
  });
}
