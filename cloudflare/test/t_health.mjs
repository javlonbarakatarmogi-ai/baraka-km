// Cron: webhook o'chib qolgan bo'lsa, qayta o'rnatiladi va natija settings.tg_health ga yoziladi
import { drain, check, done, msg, cb, login, forwardFromChannel, has } from './lib.mjs';
drain();
const res = await fetch('http://127.0.0.1:8787/__scheduled?cron=*/10+*+*+*+*');
check('scheduled 200', res.status === 200);
await new Promise((r) => setTimeout(r, 500));
const calls = drain();
const set = calls.find((x) => x.method === 'setWebhook');
check('webhook qayta o‘rnatildi', set && set.payload.url === 'https://example.test/telegram/webhook' && set.payload.secret_token === 'testsecret');
check('kutayotgan xabarlar o‘chirilmadi', set && !set.payload.drop_pending_updates);

// Kanal ulanganda: hali kanalga tushmagan ochiq so'rovlar ham joylanadi
await login(4004, 'vali'); await login(1001, 'admin');
await msg(4004, '➕ Yangi so‘rov'); await cb(4004, 'pa:1'); await cb(4004, 'nc:1');
await msg(4004, 'LG 43 smart'); await cb(4004, 'nd:skip'); await cb(4004, 'np:skip');
let r = await cb(4004, 'nc_ok');
check('so‘rov kanal ulanmasdan yuborildi', has(r, /yuborildi/) && !r.some((x) => String(x.payload.chat_id) === "-100555"), r);
await msg(1001, '📣 KM kanali'); await cb(1001, 'chb');
r = await forwardFromChannel(1001, -100555, 7);
check('kanal ulandi va ochiq so‘rov kanalga joylandi', r.some((x) => String(x.payload.chat_id) === "-100555" && /LG 43 smart/.test(x.payload.text || ''))
  && has(r, /Ochiq 1 ta so‘rov kanalga joylandi/), r);
r = await forwardFromChannel(1001, -100555, 7);
check('qayta ulanganda takror joylanmaydi', !r.some((x) => String(x.payload.chat_id) === "-100555" && /LG 43 smart/.test(x.payload.text || '')), r);
done();
