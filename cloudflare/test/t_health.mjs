// Cron: webhook o'chib qolgan bo'lsa, qayta o'rnatiladi va natija settings.tg_health ga yoziladi
import { drain, check, done, msg, cb, login, forwardFromChannel, has, raw, buttons } from './lib.mjs';
drain();
const res = await fetch('http://127.0.0.1:8787/__scheduled?cron=*/10+*+*+*+*');
check('scheduled 200', res.status === 200);
await new Promise((r) => setTimeout(r, 500));
const calls = drain();
const set = calls.find((x) => x.method === 'setWebhook');
check('webhook qayta o‘rnatildi', set && set.payload.url === 'https://example.test/telegram/webhook' && set.payload.secret_token === 'testsecret');
check('kutayotgan xabarlar o‘chirilmadi', set && !set.payload.drop_pending_updates);
check('kanal postlari ham olinadi', set && set.payload.allowed_updates.includes('channel_post') && set.payload.allowed_updates.includes('my_chat_member'), set);

// Har menejerning o'z kanali: kanal nomidagi familiya bo'yicha avtomatik biriktiriladi
const ADMIN = 1001, S = 4004, CM = 2002;
await login(S, 'vali'); await login(ADMIN, 'admin'); await login(CM, 'giyazov');
const toCh = (r, id) => r.filter((x) => String(x.payload.chat_id) === String(id) && /^(send|edit|copy|delete)/.test(x.method));
async function order(cat, parentKey, model) {
  await msg(S, '➕ Yangi so‘rov'); await cb(S, `pa:${parentKey}`); await cb(S, `nc:${cat}`);
  await msg(S, model); await cb(S, 'nd:skip'); await cb(S, 'np:skip');
  return cb(S, 'nc_ok');
}
let r = await order(1, 1, 'LG 43 smart'); // Televizorlar → Giyazov
check('kanal yo‘q — so‘rov yuborildi, kanalga emas', has(r, /yuborildi/) && !r.some((x) => String(x.payload.chat_id).startsWith('-100')), r);

const ch = (id, title) => ({ id, type: 'channel', title });
r = await raw({ channel_post: { message_id: 9, chat: ch(-100555, 'BARAKA KM'), date: 0, text: 'salom' } });
check('nomida menejer yo‘q kanal — ulanmaydi, adminga ogohlantirish', !toCh(r, -100555).length
  && r.some((x) => x.payload.chat_id === ADMIN && /menejer aniqlanmadi/.test(x.payload.text || '')), r);
r = await raw({ channel_post: { message_id: 10, chat: ch(-100555, 'BARAKA KM'), date: 0, text: 'yana' } });
check('ogohlantirish bir marta', r.length === 0, r);

r = await raw({ channel_post: { message_id: 11, chat: ch(-100601, 'Giyazov Xabibjon buyurtmalar'), date: 0, text: 'salom' } });
check('Giyazov kanali avtomatik ulandi, uning ochiq so‘rovi kanalga tushdi',
  toCh(r, -100601).some((x) => /LG 43 smart/.test(x.payload.text || ''))
  && r.some((x) => x.payload.chat_id === ADMIN && /Avtomatik/.test(x.payload.text || '') && /Giyazov Xabibjon/.test(x.payload.text || '')), r);
const postId = toCh(r, -100601).find((x) => /LG 43 smart/.test(x.payload.text || '')).result.message_id;

r = await order(2, 2, 'iPhone 15'); // Smartfonlar → Zoxidov (kanali yo'q)
check('kanali yo‘q menejer so‘rovi Giyazov kanaliga tushmaydi', has(r, /yuborildi/) && !toCh(r, -100601).length, r);
r = await raw({ my_chat_member: { chat: ch(-100602, 'Zoxidov KM'), from: { id: 1 }, date: 0,
  old_chat_member: { status: 'left' }, new_chat_member: { status: 'administrator', user: { id: 999 } } } });
check('bot Zoxidov kanaliga admin qilinishi bilan ulandi, kutayotgan so‘rov joylandi',
  toCh(r, -100602).some((x) => /iPhone 15/.test(x.payload.text || '')) && !toCh(r, -100601).length, r);

r = await order(3, 1, 'Artel muzlatgich'); // Muzlatgichlar → Giyazov
check('yangi so‘rov o‘z menejeri kanaliga', toCh(r, -100601).some((x) => /Artel muzlatgich/.test(x.payload.text || '')) && !toCh(r, -100602).length, r);

r = await cb(-100601, 'a:1', postId, { channel: true, userId: CM });
check('menejer o‘z kanalidagi tugmani bosa oladi', r.some((x) => /^edit/.test(x.method) && String(x.payload.chat_id) === '-100601'), r);

r = await msg(ADMIN, '📣 KM kanali');
check('admin: menejerlar va kanallari ro‘yxati', has(r, /✅ Giyazov Xabibjon/) && has(r, /Zoxidov KM/) && has(r, /izohlar ulanmagan/), r);

// Umumiy kanal qo'lda (forward → menejer tanlash), keyin Giyazov kanalini uzish → uning so'rovlari umumiy kanalga ko'chadi
await cb(ADMIN, 'chb');
r = await forwardFromChannel(ADMIN, -100555, 7);
r = await cb(ADMIN, 'chm:0');
check('umumiy kanal ulandi, boshqa kanallardagi so‘rovlar ko‘chmadi', has(r, /umumiy kanal/) && !toCh(r, -100555).length, r);
r = await cb(ADMIN, 'chu');
check('uzish ro‘yxati', buttons(r).includes('chx:-100601') && buttons(r).includes('chx:-100602'), r);
r = await cb(ADMIN, 'chx:-100601');
check('Giyazov kanali uzildi, 2 so‘rov umumiy kanalga ko‘chdi', has(r, /2 ta ochiq so‘rov umumiy kanalga/)
  && r.filter((x) => x.method === 'deleteMessage' && String(x.payload.chat_id) === '-100601').length === 2
  && toCh(r, -100555).filter((x) => x.method === 'sendMessage').length === 2, r);
r = await raw({ channel_post: { message_id: 12, chat: ch(-100601, 'Giyazov Xabibjon buyurtmalar'), date: 0, text: 'x' } });
check('uzilgan kanal avtomatik qayta ulanmaydi', r.length === 0, r);

// Umumiy kanal boshqa menejerga biriktirilsa: kanali yo'q menejerlarning postlari u yerdan olib tashlanadi
r = await cb(ADMIN, 'chu'); r = await cb(ADMIN, 'chx:-100602'); // Zoxidov kanali uzildi → so'rovi umumiy kanalga
check('Zoxidov so‘rovi umumiy kanalga ko‘chdi', toCh(r, -100555).some((x) => /iPhone 15/.test(x.payload.text || '')), r);
await cb(ADMIN, 'chb'); await forwardFromChannel(ADMIN, -100555, 7);
r = await cb(ADMIN, 'chm:2'); // -100555 endi Giyazovniki
check('Giyazov kanaliga aylandi: Zoxidov posti olib tashlandi, Giyazov so‘rovlari joyida', has(r, /menejer: <b>Giyazov/)
  && toCh(r, -100555).filter((x) => x.method === 'deleteMessage').length === 1
  && !toCh(r, -100555).some((x) => x.method.startsWith('send')), r);
r = await order(2, 2, 'Redmi 13');
check('kanali yo‘q menejer so‘rovi boshqa menejer kanaliga tushmaydi', has(r, /yuborildi/) && !toCh(r, -100555).length, r);

// Kirill yozuvli kanal nomi ham taniladi
r = await raw({ channel_post: { message_id: 13, chat: ch(-100606, 'Буюртма Шохрух'), date: 0, text: 'salom' } });
check('kirillcha «Шохрух» → Zoxidov Shoxrux, kutayotgan so‘rovlari joylandi', has(r, /menejer: <b>Zoxidov/)
  && toCh(r, -100606).some((x) => /iPhone 15/.test(x.payload.text || '')) && toCh(r, -100606).some((x) => /Redmi 13/.test(x.payload.text || '')), r);

// Avval tanilmagan kanal cron'da qayta tekshiriladi (nomi o'zgargan: endi «Habib buyurtmalar» → Giyazov Xabibjon)
r = await raw({ channel_post: { message_id: 1, chat: ch(-100607, 'Yangi kanal'), date: 0, text: 'salom' } });
check('tanilmadi — ogohlantirish', r.some((x) => x.payload.chat_id === ADMIN && /aniqlanmadi/.test(x.payload.text || '')), r);
drain();
await fetch('http://127.0.0.1:8787/__scheduled?cron=*/10+*+*+*+*');
await new Promise((res) => setTimeout(res, 800));
r = drain();
check('cron: qayta tekshirildi va Giyazovga ulandi (prefiks: Habib ~ Xabibjon)', r.some((x) => x.payload.chat_id === ADMIN && /Habib buyurtmalar/.test(x.payload.text || '') && /menejer: <b>Giyazov/.test(x.payload.text || '')), r);
console.log('Sayt fayllari (kod ichidan beriladi)');
const B = 'http://127.0.0.1:8787';
let h = await fetch(`${B}/`);
let html = await h.text();
check('/ → index.html', h.status === 200 && /text\/html/.test(h.headers.get('content-type')) && /app\.js/.test(html), h.status);
h = await fetch(`${B}/admin.js`);
const etag = h.headers.get('etag');
check('admin.js — JS, no-cache, ETag', h.status === 200 && /javascript/.test(h.headers.get('content-type')) && /no-cache/.test(h.headers.get('cache-control')) && !!etag && /donut/.test(await h.text()), h.status);
h = await fetch(`${B}/admin.js`, { headers: { 'If-None-Match': etag } });
check('o‘zgarmagan fayl → 304', h.status === 304, h.status);
h = await fetch(`${B}/icons/icon-192.png`);
const png = new Uint8Array(await h.arrayBuffer());
check('PNG rasm butun', h.status === 200 && h.headers.get('content-type') === 'image/png' && png[1] === 0x50 && png[2] === 0x4e && png[3] === 0x47 && png.length === 1954, png.length);
h = await fetch(`${B}/style.css`);
check('style.css', h.status === 200 && /text\/css/.test(h.headers.get('content-type')), h.status);
h = await fetch(`${B}/manifest.webmanifest`);
check('manifest', h.status === 200 && /manifest\+json/.test(h.headers.get('content-type')), h.status);
h = await fetch(`${B}/.well-known/assetlinks.json`);
check('assetlinks.json', h.status === 200 && Array.isArray(await h.json()), h.status);
h = await fetch(`${B}/yoq-fayl.js`);
check('yo‘q fayl → 404', h.status === 404, h.status);
h = await fetch(`${B}/api/me`);
check('API ishlashda davom etadi', h.status === 401 || h.status === 200, h.status);
done();
