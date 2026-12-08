// Test yordamchilari: botga update yuborish va soxta Telegram'ga kelgan javoblarni o'qish
import fs from 'node:fs';
const H = new URL('.', import.meta.url).pathname.replace(/\/$/, '') + '/.run';
const URL_ = 'http://127.0.0.1:8787/telegram/webhook';
let uid = 1;
let logPos = 0;
let failures = 0;

export function drain() {
  const lines = fs.readFileSync(`${H}/tg.log`, 'utf8').split('\n').filter(Boolean);
  const out = lines.slice(logPos).map((l) => JSON.parse(l));
  logPos = lines.length;
  return out;
}

async function post(update) {
  const res = await fetch(URL_, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': 'testsecret' }, body: JSON.stringify(update) });
  if (res.status !== 200) throw new Error(`webhook ${res.status}`);
  await new Promise((r) => setTimeout(r, 150)); // waitUntil ishlari tugashi uchun
  return drain();
}

export const raw = (update) => post({ update_id: uid++, ...update });
const from = (id) => ({ id, is_bot: false, first_name: `u${id}` });

export function msg(chatId, text, extra = {}) {
  return post({ update_id: uid++, message: { message_id: uid * 10, chat: { id: chatId, type: 'private' }, from: from(chatId), date: 0, text, ...extra } });
}
export function photo(chatId, fileId, caption) {
  return post({ update_id: uid++, message: { message_id: uid * 10, chat: { id: chatId, type: 'private' }, from: from(chatId), date: 0, photo: [{ file_id: fileId + '_s', width: 90 }, { file_id: fileId, width: 800 }], caption } });
}
export function forwardFromChannel(chatId, channelId, postId) {
  return post({ update_id: uid++, message: { message_id: uid * 10, chat: { id: chatId, type: 'private' }, from: from(chatId), date: 0, text: 'post',
    forward_origin: { type: 'channel', chat: { id: channelId, type: 'channel', title: 'BARAKA KM' }, message_id: postId, date: 0 } } });
}
// Kanal posti muhokama guruhiga avtomatik ko'chishi (Telegram o'zi qiladi)
export function autoForward(groupId, channelId, postId) {
  return post({ update_id: uid++, message: { message_id: 50000 + postId, chat: { id: groupId, type: 'supergroup' }, from: { id: 777000, is_bot: false, first_name: 'Telegram' },
    sender_chat: { id: channelId, type: 'channel' }, is_automatic_forward: true, date: 0, text: 'post',
    forward_origin: { type: 'channel', chat: { id: channelId, type: 'channel' }, message_id: postId, date: 0 } } });
}
export function groupMsg(chatId, userId, text, threadId, extra = {}) {
  return post({ update_id: uid++, message: { message_id: uid * 10, chat: { id: chatId, type: 'supergroup', is_forum: true }, from: from(userId), date: 0, text, message_thread_id: threadId, is_topic_message: !!threadId, ...extra } });
}
export function cb(chatId, data, messageId = 1, opts = {}) {
  const chat = opts.channel ? { id: chatId, type: 'channel', title: 'BARAKA KM' } : opts.group ? { id: chatId, type: 'supergroup' } : { id: chatId, type: 'private' };
  return post({ update_id: uid++, callback_query: { id: String(uid), from: from(opts.userId ?? chatId), data, message: { message_id: messageId, chat, message_thread_id: opts.threadId } } });
}

export async function login(chatId, loginName) {
  await msg(chatId, '/start');
  await msg(chatId, loginName);
  return msg(chatId, 'parol123');
}

export const texts = (calls) => calls.filter((c) => c.payload.text).map((c) => c.payload.text);
export const buttons = (calls) => calls.flatMap((c) => (c.payload.reply_markup?.inline_keyboard || []).flat().map((b) => b.callback_data));
export const alerts = (calls) => calls.filter((c) => c.method === 'answerCallbackQuery' && c.payload.text).map((c) => c.payload.text);

export function check(name, cond, info) {
  if (cond) console.log(`  ✓ ${name}`);
  else { failures++; console.log(`  ✗ ${name}`); if (info !== undefined) console.log('    ', JSON.stringify(info).slice(0, 900)); }
}
export const has = (calls, re) => texts(calls).some((t) => re.test(t));
export function done() {
  console.log(failures ? `\n${failures} ta xato` : '\nHammasi o‘tdi');
  process.exit(failures ? 1 : 0);
}

export async function api(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(`http://127.0.0.1:8787${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json() };
}
export async function token(loginName) {
  return (await api('/api/login', { method: 'POST', body: { login: loginName, password: 'parol123' } })).data.token;
}
