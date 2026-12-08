// Cron: webhook o'chib qolgan bo'lsa, qayta o'rnatiladi va natija settings.tg_health ga yoziladi
import { drain, check, done, msg, cb, login, forwardFromChannel, has, raw } from './lib.mjs';
drain();
const res = await fetch('http://127.0.0.1:8787/__scheduled?cron=*/10+*+*+*+*');
check('scheduled 200', res.status === 200);
await new Promise((r) => setTimeout(r, 500));
const calls = drain();
const set = calls.find((x) => x.method === 'setWebhook');
check('webhook qayta o‘rnatildi', set && set.payload.url === 'https://example.test/telegram/webhook' && set.payload.secret_token === 'testsecret');
check('kutayotgan xabarlar o‘chirilmadi', set && !set.payload.drop_pending_updates);
check('kanal postlari ham olinadi', set && set.payload.allowed_updates.includes('channel_post') && set.payload.allowed_updates.includes('my_chat_member'), set);

// Kanal ulanganda: hali kanalga tushmagan ochiq so'rovlar ham joylanadi
await login(4004, 'vali'); await login(1001, 'admin');
await msg(4004, '➕ Yangi so‘rov'); await cb(4004, 'pa:1'); await cb(4004, 'nc:1');
await msg(4004, 'LG 43 smart'); await cb(4004, 'nd:skip'); await cb(4004, 'np:skip');
let r = await cb(4004, 'nc_ok');
check('so‘rov kanal ulanmasdan yuborildi', has(r, /yuborildi/) && !r.some((x) => String(x.payload.chat_id) === "-100555"), r);
const chan = { id: -100555, type: 'channel', title: 'BARAKA KM' };
r = await raw({ channel_post: { message_id: 9, chat: chan, date: 0, text: 'salom' } });
check('kanalga post yozilishi bilan kanal avtomatik ulandi va ochiq so‘rov joylandi',
  r.some((x) => String(x.payload.chat_id) === "-100555" && /LG 43 smart/.test(x.payload.text || ''))
  && r.some((x) => x.payload.chat_id === 1001 && /Avtomatik/.test(x.payload.text || '') && /Ochiq 1 ta so‘rov/.test(x.payload.text || '')), r);
r = await raw({ channel_post: { message_id: 10, chat: chan, date: 0, text: 'yana' } });
check('ulangan kanalga keyingi postlar hech narsa qilmaydi', r.length === 0, r);
await msg(1001, '📣 KM kanali'); await cb(1001, 'chb');
r = await forwardFromChannel(1001, -100555, 7);
check('qo‘lda qayta ulanganda takror joylanmaydi', has(r, /kanali ulandi/) && !r.some((x) => String(x.payload.chat_id) === "-100555" && /LG 43 smart/.test(x.payload.text || '')), r);
await cb(1001, 'chu');
r = await raw({ channel_post: { message_id: 11, chat: chan, date: 0, text: 'x' } });
check('admin uzgan bo‘lsa avtomatik qayta ulanmaydi', r.length === 0, r);
await msg(4004, '➕ Yangi so‘rov'); await cb(4004, 'pa:1'); await cb(4004, 'nc:1');
await msg(4004, 'Artel 32'); await cb(4004, 'nd:skip'); await cb(4004, 'np:skip');
r = await cb(4004, 'nc_ok');
check('uzilgan kanalga so‘rov tushmaydi', !r.some((x) => String(x.payload.chat_id) === "-100555"), r);
r = await raw({ my_chat_member: { chat: chan, from: { id: 1 }, date: 0, old_chat_member: { status: 'left' }, new_chat_member: { status: 'administrator', user: { id: 999 } } } });
check('uzilgandan keyin bot admin qilinsa ham avtomatik ulanmaydi', r.length === 0, r);
done();
