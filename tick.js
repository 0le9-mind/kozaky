// Наступний крок гри, коли всі телефони сплять. Якщо крок уже зроблено — нічого не станеться.

import { moveRoom, readRoom } from '../lib/rooms.js';

export default async function tick({ code }) {
  const room = await readRoom(code);
  if (room?.wake && room.wake <= Date.now()) await moveRoom(code);
}
