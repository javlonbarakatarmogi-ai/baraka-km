// Hozirgi (o'zgarishdan oldingi) asosiy jarayon: sotuvchi → narx → sotib olish → sotib olindi
import { drain, msg, cb, login, check, has, buttons, done } from './lib.mjs';
drain();
const SELLER = 4004, CM = 2002, ADMIN = 1001;

console.log('Kirish');
check('sotuvchi kirdi', has(await login(SELLER, 'vali'), /Xush kelibsiz/));
check('menejer kirdi', has(await login(CM, 'giyazov'), /Xush kelibsiz/));
check('admin kirdi', has(await login(ADMIN, 'admin'), /Xush kelibsiz/));

console.log('Yangi so‘rov');
await msg(SELLER, '➕ Yangi so‘rov');
let r = await msg(SELLER, 'televizor');
check('kategoriya topildi', buttons(r).includes('nc:1'), r);
await cb(SELLER, 'nc:1');
r = await msg(SELLER, 'Samsung 55 QLED Q80');
await cb(SELLER, 'nd:skip');
r = await cb(SELLER, 'np:skip');
check('tekshiruv chiqdi', has(r, /So‘rovni tekshiring/), r);
r = await cb(SELLER, 'nc_ok');
check('yuborildi', has(r, /yuborildi/), r);
check('menejerga xabar', r.some((c) => c.payload.chat_id === CM && /Yangi so‘rov/.test(c.payload.text || '')), r);

console.log('Narx');
await cb(CM, 'p:1');
await msg(CM, '5 400 000');
await msg(CM, 'Artel savdo');
r = await cb(CM, 'pc:skip');
check('sotuvchiga narx keldi', r.some((c) => c.payload.chat_id === SELLER && /Narx keldi/.test(c.payload.text || '')), r);
r = await cb(SELLER, 'b:1');
check('menejerga sotib olish', r.some((c) => c.payload.chat_id === CM && /Sotib olish kerak/.test(c.payload.text || '')), r);
r = await cb(CM, 'd:1');
check('sotuvchiga sotib olindi', r.some((c) => c.payload.chat_id === SELLER && /Sotib olindi/.test(c.payload.text || '')), r);
done();
