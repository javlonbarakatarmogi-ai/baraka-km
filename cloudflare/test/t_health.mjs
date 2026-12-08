// Cron: webhook o'chib qolgan bo'lsa, qayta o'rnatiladi va natija settings.tg_health ga yoziladi
import { drain, check, done } from './lib.mjs';
drain();
const res = await fetch('http://127.0.0.1:8787/__scheduled?cron=*/10+*+*+*+*');
check('scheduled 200', res.status === 200);
await new Promise((r) => setTimeout(r, 500));
const calls = drain();
const set = calls.find((x) => x.method === 'setWebhook');
check('webhook qayta o‘rnatildi', set && set.payload.url === 'https://example.test/telegram/webhook' && set.payload.secret_token === 'testsecret');
check('kutayotgan xabarlar o‘chirilmadi', set && !set.payload.drop_pending_updates);
done();
