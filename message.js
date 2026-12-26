// На повідомлення в особистому чаті (зокрема /start) бот відповідає кнопкою «Грати».

import { api } from 'sdk';
import { SITE } from '../lib/settings.js';

export default async function message({ chat }) {
  if (chat.type !== 'private' || !SITE) return;
  await api.sendMessage({
    chat_id: chat.id,
    text: '🐎 Козаки-розбійники — українська «Мафія» на хуторі XVII століття.\n\nСтвори кімнату, скопіюй посилання й кинь його друзям у чат.',
    reply_markup: { inline_keyboard: [[{ text: '⚔️ Грати', web_app: { url: SITE } }]] },
  });
}
