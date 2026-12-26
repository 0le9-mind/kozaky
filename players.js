// Гаманці гравців.

import { db } from 'sdk';
import { PRICES } from './game.js';
import OLD from './old-ducats.js';

const WHAT = ['d', 'g', 'w', 'ladanka', 'chalk', 'pipe'];
const WALLET = WHAT.join(', ');
const nameOf = ({ first_name: first, last_name: last }) => [first, last].filter(Boolean).join(' ').slice(0, 64);

/** Гравець, якого вже перевірив Telegram. */
export const playerFrom = (user) => ({ uid: String(user.id), name: nameOf(user), photo: user.photo_url?.startsWith('https://t.me/') ? user.photo_url : null });

/** Гравець відкрив гру: завести гаманець, оновити ім'я, повернути дукати зі старої гри. */
export async function greet({ uid, name }) {
  const { rows: [row] } = await db.run(
    `INSERT INTO players (id, name) VALUES (:id, :name) ON CONFLICT (id) DO UPDATE SET name = excluded.name RETURNING ${WALLET}, imported`,
    { ':id': Number(uid), ':name': name },
  );
  const { imported, ...wallet } = row;
  const old = OLD[uid];
  if (!old || imported) return { wallet, found: null };
  const { rows: [richer] } = await db.run(
    `UPDATE players SET ${WHAT.map((what) => `${what} = ${what} + :${what}`)}, imported = 1 WHERE id = :id AND imported = 0 RETURNING ${WALLET}`,
    { ':id': Number(uid), ...Object.fromEntries(WHAT.map((what, i) => [`:${what}`, old[i] ?? 0])) },
  );
  return richer ? { wallet: richer, found: Object.fromEntries(WHAT.map((what, i) => [what, old[i] ?? 0])) } : { wallet, found: null };
}

export const walletOf = (uid) => db.get(`SELECT ${WALLET} FROM players WHERE id = :id`, { ':id': Number(uid) });

/** Купити річ. Повертає новий гаманець або null, якщо дукатів замало. */
export async function buy(uid, item) {
  if (!Object.hasOwn(PRICES, item)) return null;
  const { rows: [wallet] } = await db.run(
    `UPDATE players SET d = d - :price, ${item} = ${item} + 1 WHERE id = :id AND d >= :price RETURNING ${WALLET}`,
    { ':id': Number(uid), ':price': PRICES[item] },
  );
  return wallet ?? null;
}

export const richest = () => db.all('SELECT id, name, d FROM players WHERE g > 0 ORDER BY d DESC LIMIT 20');

/** Скласти записи ведучого в один рахунок: { id, rows: [[uid, d, g, w, ladanka, chalk, pipe], …] }. */
export function billFor(id, entries) {
  const sums = new Map();
  for (const { uid, what, count } of entries) {
    if (!sums.has(uid)) sums.set(uid, WHAT.map(() => 0));
    sums.get(uid)[WHAT.indexOf(what)] += count;
  }
  return { id, rows: [...sums].map(([uid, counts]) => [uid, ...counts]) };
}

/** Провести рахунок. Повторний виклик нічого не змінить: номер рахунка вже записано в гравця. */
export const pay = ({ id, rows }) => Promise.all(rows.map(([uid, ...counts]) => db.run(
  `UPDATE players SET ${WHAT.map((what) => `${what} = max(0, ${what} + :${what})`)}, bills = :bill || substr(bills, 1, 600)
   WHERE id = :id AND instr(bills, :bill) = 0`,
  { ':id': Number(uid), ':bill': `${id} `, ...Object.fromEntries(WHAT.map((what, i) => [`:${what}`, counts[i]])) },
)));
