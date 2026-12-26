// Таблиці гри. Після зміни цього файлу базу оновлює команда migrate (її запускає setup.mjs).

import { index, integer, primaryKey, table, text } from 'sdk/db';

/** Кімнати: увесь стан гри лежить одним рядком state; rev росте з кожною зміною. */
export const rooms = table('rooms', {
  code: text('code').primaryKey(),
  rev: integer('rev').notNull(),
  at: integer('at').notNull(), // коли кімната востаннє змінилася, мс
  wake: integer('wake'), // коли ведучому робити наступний крок, мс
  state: text('state').notNull(),
}, (t) => ({ byAge: index('idx_rooms_at').on(t.at) }));

/** Хто й коли востаннє був на зв'язку. */
export const seen = table('seen', {
  code: text('code').notNull(),
  uid: integer('uid').notNull(),
  at: integer('at').notNull(),
}, (t) => ({ pk: primaryKey({ columns: [t.code, t.uid] }), byAge: index('idx_seen_at').on(t.at) }));

/** Гравці та їхні гаманці: d — дукати, g — зіграно, w — перемоги. */
export const players = table('players', {
  id: integer('id').primaryKey(), // Telegram id
  name: text('name').notNull(),
  d: integer('d').notNull().default(0),
  g: integer('g').notNull().default(0),
  w: integer('w').notNull().default(0),
  ladanka: integer('ladanka').notNull().default(0),
  chalk: integer('chalk').notNull().default(0),
  pipe: integer('pipe').notNull().default(0),
  bills: text('bills').notNull().default(''), // останні враховані рахунки, щоб не заплатити двічі
  imported: integer('imported').notNull().default(0), // 1 — баланс старої гри вже повернено
}, (t) => ({ byWealth: index('idx_players_d').on(t.d) }));
