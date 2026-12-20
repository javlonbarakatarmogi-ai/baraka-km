// Hozirgi (o'zgarishdan oldingi) asosiy jarayon: sotuvchi → narx → sotib olish → sotib olindi
import { drain, msg, cb, login, check, has, buttons, done } from './lib.mjs';
drain();
const SELLER = 4004, CM = 2002, ADMIN = 1001;

console.log('Kirish');
check('sotuvchi kirdi', has(await login(SELLER, 'vali'), /Xush kelibsiz/));
check('menejer kirdi', has(await login(CM, 'giyazov'), /Xush kelibsiz/));
check('admin kirdi', has(await login(ADMIN, 'admin'), /Xush kelibsiz/));

console.log('Kategoriya tanlash: ota tugmalari → bola + menejer telefoni');
{
  const p = await msg(SELLER, '➕ Yangi so‘rov');
  check('ota kategoriyalar tugma bo‘lib chiqdi', buttons(p).includes('pa:1') && buttons(p).includes('pa:2')
    && p.some((c) => c.payload.reply_markup?.inline_keyboard?.flat().some((b) => b.text === 'Maishiy texnika'))
    && p.some((c) => c.payload.reply_markup?.inline_keyboard?.flat().some((b) => b.text === 'Boshqa')), p);
  let k = await cb(SELLER, 'pa:1');
  check('bola kategoriyalar, menejer ismi va telefoni', buttons(k).includes('nc:1') && buttons(k).includes('nc:3') && !buttons(k).includes('nc:2')
    && has(k, /Giyazov Xabibjon\n📞 \+998902932111/) && buttons(k).includes('pb'), k);
  k = await cb(SELLER, 'pa:2');
  check('«Boshqa» guruhi faqat ota kategoriyasizlar', buttons(k).includes('nc:2') && !buttons(k).includes('nc:1'), k);
  k = await cb(SELLER, 'pb');
  check('orqaga — ota kategoriyalar', buttons(k).includes('pa:1'), k);
  k = await cb(SELLER, 'nc:1');
  check('tanlangach: menejer telefoni alohida qatorda, namuna, orqaga', has(k, /Maishiy texnika › Televizorlar/) && has(k, /\n📞 \+998902932111/) && has(k, /Namuna/) && buttons(k).includes('pk:1'), k);
  k = await cb(SELLER, 'pk:1');
  check('orqaga — shu ota kategoriyaning bolalari', buttons(k).includes('nc:1') && buttons(k).includes('nc:3') && buttons(k).includes('pb'), k);
  k = await msg(SELLER, 'televizor');
  check('qaytgandan keyin qidiruv ham ishlaydi', buttons(k).includes('nc:1'), k);
  await msg(SELLER, '/cancel');
}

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
r = await msg(CM, '5 400 000');
check('hamkor so‘ralmaydi — darhol izoh so‘raladi', has(r, /Izoh yozing/) && !has(r, /hamkor/i) && buttons(r).includes('pc:skip'), r);
r = await cb(CM, 'pc:skip');
check('sotuvchiga narx keldi', r.some((c) => c.payload.chat_id === SELLER && /Narx keldi/.test(c.payload.text || '')), r);
r = await cb(SELLER, 'b:1');
check('menejerga sotib olish', r.some((c) => c.payload.chat_id === CM && /Sotib olish kerak/.test(c.payload.text || '')), r);
r = await cb(CM, 'd:1');
check('sotuvchiga mahsulot keldi', r.some((c) => c.payload.chat_id === SELLER && /Mahsulot keldi/.test(c.payload.text || '')), r);
done();
