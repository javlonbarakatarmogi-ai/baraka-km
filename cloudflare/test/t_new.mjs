// Yangi imkoniyatlar: rasm, qabul qildim, KM kanali (tugmali post + izohlar), muhokama, qoniqmadim,
// 60 kunlik o'xshash javob, mijoz otkazi (sabab bilan), reyting va filiallar, sayt API mosligi
import { drain, msg, photo, groupMsg, cb, login, check, has, texts, buttons, alerts, done, api, token, forwardFromChannel, autoForward } from './lib.mjs';
drain();
const SELLER = 4004, SELLER2 = 5005, CM = 2002, CM2 = 3003, ADMIN = 1001, CHANNEL = -100555, DISC = -100777;
const calls = (r, method) => r.filter((c) => c.method === method);
const idOf = (r) => Number((texts(r).join('\n').match(/So‘rov №(\d+) yuborildi/) || [])[1]);
const to = (r, chat) => r.filter((c) => String(c.payload.chat_id) === String(chat));

await login(SELLER, 'vali'); await login(SELLER2, 'nodira'); await login(CM, 'giyazov'); await login(CM2, 'zoxidov'); await login(ADMIN, 'admin');

console.log('KM kanalini ulash');
let r = await msg(ADMIN, '📣 KM kanali');
check('ulanmagan holat va yo‘riqnoma', has(r, /kanal yo‘q/) && has(r, /Kanal qo‘shish/) && buttons(r).includes('chb'), r);
check('menejerda bu tugma yo‘q', !has(await msg(CM, '📣 KM kanali'), /KM kanali/));
check('menejer ulay olmaydi', alerts(await cb(CM, 'chb')).some((a) => /admin/.test(a)));
await cb(ADMIN, 'chb');
r = await msg(ADMIN, 'salom');
check('forward bo‘lmasa qayta so‘raydi', has(r, /forward qiling/), r);
r = await forwardFromChannel(ADMIN, CHANNEL, 7);
check('nomidan menejer aniqlanmadi — so‘raydi', has(r, /menejer aniqlanmadi/) && buttons(r).includes('chm:0'), r);
r = await cb(ADMIN, 'chm:0');
check('kanal ulandi (umumiy), izohlar ham', has(r, /kanali ulandi/) && has(r, /umumiy kanal/) && has(r, /Izohlar ulangan/), r);
r = await msg(ADMIN, '📣 KM kanali');
check('holat: umumiy kanal ulangan', has(r, /Umumiy kanal: «BARAKA KM»/), r);

console.log('Yangi so‘rov rasm bilan → kanalga post');
async function newRequest(chat, catWord, catId, model, withPhoto) {
  await msg(chat, '➕ Yangi so‘rov');
  await msg(chat, catWord);
  await cb(chat, `nc:${catId}`);
  await msg(chat, model);
  let x = await cb(chat, 'nd:skip');
  if (withPhoto) x = await photo(chat, 'PHOTO1');
  else x = await cb(chat, 'np:skip');
  return x;
}
r = await newRequest(SELLER, 'televizor', 1, 'Samsung 55" QLED Q80', true);
check('rasm qabul qilindi, tekshiruv chiqdi', has(r, /So‘rovni tekshiring/) && has(r, /Rasm: bor/), r);
r = await cb(SELLER, 'nc_ok');
check('so‘rov №1 yuborildi (o‘xshash yo‘q)', idOf(r) === 1, r);
const post = to(r, CHANNEL).find((c) => c.method === 'sendPhoto');
check('kanalga bitta rasmli post', to(r, CHANNEL).length === 1 && !!post, to(r, CHANNEL));
check('postda tugmalar', buttons([post]).includes('a:1') && buttons([post]).includes('p:1'), post);
check('postda sotuvchi, vaqtsiz', /Aliyev Vali/.test(post.payload.caption) && !/Yuborildi:/.test(post.payload.caption), post);
const postId = post?.result.message_id;
check('menejerga shaxsiy rasm ham', calls(r, 'sendPhoto').some((c) => c.payload.chat_id == CM), r);
check('ikki marta bosilsa ikkinchi so‘rov ketmaydi', alerts(await cb(SELLER, 'nc_ok')).length === 1);

console.log('Izohlar zanjiri (muhokama guruhi)');
// Telegram kanal postini muhokama guruhiga o'zi ko'chiradi — bot uni so'rovga bog'laydi
check('begona post e’tiborsiz', !(await autoForward(DISC, CHANNEL, 424242)).length);
await autoForward(DISC, CHANNEL, postId);
const root = 50000 + postId; // lib.autoForward shu id bilan yuboradi

console.log('Kanal tugmalari: qabul qildim');
r = await cb(CHANNEL, 'a:1', postId, { channel: true, userId: CM2 });
check('boshqa menejer bosa olmaydi', alerts(r).some((a) => /tegishli emas|rolingiz/.test(a)), r);
r = await cb(CHANNEL, 'a:1', postId, { channel: true, userId: SELLER });
check('sotuvchi bosa olmaydi', alerts(r).length === 1, r);
r = await cb(CHANNEL, 'a:1', postId, { channel: true, userId: 123456 });
check('botga kirmagan odam bosa olmaydi', alerts(r).some((a) => /kiring/.test(a)), r);
r = await cb(CHANNEL, 'a:1', postId, { channel: true, userId: CM });
check('qabul qilindi', alerts(r).some((a) => /Qabul qilindi/.test(a)), r);
check('sotuvchiga xabar', to(r, SELLER).some((c) => /Ko‘rib chiqilmoqda/.test(c.payload.text || '')), r);
check('sotuvchiga vaqt ko‘rsatilmaydi', !texts(to(r, SELLER)).some((t) => /Yuborildi:|o‘tib/.test(t)), r);
check('kanal posti tahrirlandi (rasm izohi)', calls(r, 'editMessageCaption').some((c) => c.payload.message_id === postId && /ko‘rib chiqmoqda/.test(c.payload.caption)), r);
check('postda «Qabul qildim» tugmasi qolmadi', !buttons(calls(r, 'editMessageCaption')).includes('a:1'), r);
check('holat post ostiga izoh bo‘ldi', to(r, DISC).some((c) => /qabul qildi/.test(c.payload.text || '') && c.payload.reply_to_message_id === root), r);
check('qayta qabul qilib bo‘lmaydi', alerts(await cb(CHANNEL, 'a:1', postId, { channel: true, userId: CM })).length === 1);
check('boshqa kanaldagi tugma e’tiborsiz', !alerts(await cb(-100999, 'a:1', 1, { channel: true, userId: CM })).length);

console.log('Izohlar orqali muhokama');
r = await groupMsg(DISC, CM, 'Qaysi rang kerak?', root, { reply_to_message: { message_id: root } });
check('menejer izohi sotuvchiga yetdi', to(r, SELLER).some((c) => /Qaysi rang kerak/.test(c.payload.text || '')), r);
check('sotuvchida «Javob yozish» tugmasi', buttons(to(r, SELLER)).includes('w:1'), r);
r = await groupMsg(DISC, CM, 'zanjirdagi boshqa izohga javob', undefined, { reply_to_message: { message_id: root } });
check('thread id siz (reply orqali) ham topiladi', to(r, SELLER).length === 1, r);
await cb(SELLER, 'w:1');
r = await msg(SELLER, 'Qora rang');
check('sotuvchi javobi post ostiga izoh bo‘ldi', to(r, DISC).some((c) => /Qora rang/.test(c.payload.text || '') && c.payload.reply_to_message_id === root), r);
await cb(SELLER, 'w:1');
r = await photo(SELLER, 'PHOTO2');
check('rasm izohga copyMessage bilan', calls(r, 'copyMessage').some((c) => c.payload.chat_id == DISC && c.payload.reply_to_message_id === root), r);
check('sotuvchi izohi sotuvchiga qaytmaydi', !(await groupMsg(DISC, SELLER2, 'begona', root, { reply_to_message: { message_id: root } })).length);
check('boshqa guruhdagi xabar e’tiborsiz', !(await groupMsg(-100888, CM, 'x', root)).length);

console.log('Narx → Qoniqmadim → qayta narx');
r = await cb(CHANNEL, 'p:1', postId, { channel: true, userId: CM });
check('kanaldan bosilsa narx shaxsiy chatda so‘raladi', to(r, CM).some((c) => /Narxni yozing/.test(c.payload.text || '')), r);
await msg(CM, '5 400 000'); await msg(CM, 'Artel savdo');
r = await msg(CM, 'Ertaga yetkaziladi');
check('sotuvchiga narx keldi + Qoniqmadim tugmasi', buttons(to(r, SELLER)).includes('u:1'), r);
check('izohda narx qatori', to(r, DISC).some((c) => /Narx berildi/.test(c.payload.text || '')), r);
check('post holati 💵', calls(r, 'editMessageCaption').some((c) => /^💵/.test(c.payload.caption)), r);
await cb(SELLER, 'u:1');
r = await msg(SELLER, 'Qimmat, arzonrog‘i bormi');
check('menejerga qayta so‘rov', to(r, CM).some((c) => /Qayta so‘rov/.test(c.payload.text || '') && /5 400 000/.test(c.payload.text)), r);
check('sotuvchi kartochkasida oldingi narx', has(to(r, SELLER), /Oldingi narx: 5 400 000/), r);
check('izohda «qoniqmadi»', to(r, DISC).some((c) => /qoniqmadi/.test(c.payload.text || '')), r);
check('postda yana Qabul qildim tugmasi', buttons(calls(r, 'editMessageCaption')).includes('a:1'), r);
await cb(CM, 'a:1');
await cb(CM, 'p:1'); await msg(CM, '5 100 000'); await msg(CM, 'Texnomart');
r = await cb(CM, 'pc:skip');
check('yangi narx keldi', to(r, SELLER).some((c) => /5 100 000/.test(c.payload.text || '')), r);
await cb(SELLER, 'b:1');
r = await cb(CHANNEL, 'd:1', postId, { channel: true, userId: CM });
check('kanaldan «Sotib olindi»', to(r, SELLER).some((c) => /Sotib olindi/.test(c.payload.text || '')), r);
check('post ✅, tugmasiz', calls(r, 'editMessageCaption').some((c) => /^✅/.test(c.payload.caption) && !buttons([c]).length), r);
r = await groupMsg(DISC, CM, 'yopilgandan keyin', root, { reply_to_message: { message_id: root } });
check('yopilgan so‘rov izohi sotuvchiga ketmaydi', !to(r, SELLER).length, r);

console.log('60 kunlik o‘xshash javob');
r = await newRequest(SELLER2, 'televizor', 1, 'samsung 55 qled', false);
r = await cb(SELLER2, 'nc_ok');
check('o‘xshash javob ko‘rsatildi', has(r, /yaqinda narx berilgan/) && has(r, /5 100 000/), r);
r = await cb(SELLER2, 'hs:ok');
check('«Yetarli» → so‘rov yaratilmadi', has(r, /yuborilmadi/), r);
r = await newRequest(SELLER2, 'televizor', 1, 'Samsung 65" QLED Q80', false);
r = await cb(SELLER2, 'nc_ok');
const id65 = idOf(r);
check('65" — 55" ga o‘xshash hisoblanmaydi', id65 > 1, r);
r = await newRequest(SELLER2, 'televizor', 1, 'Samsung 55 QLED Q80 qora', false);
await cb(SELLER2, 'nc_ok');
r = await cb(SELLER2, 'hs:send');
const idQ = idOf(r);
check('«Qoniqmadim» → menejerga yuborildi', idQ > id65, r);
r = await newRequest(SELLER2, 'smartfon', 2, 'Samsung 55 QLED Q80', false);
r = await cb(SELLER2, 'nc_ok');
check('boshqa kategoriyada o‘xshash qidirilmaydi', idOf(r) > idQ, r);

console.log('Mijoz otkaz qildi');
r = await cb(SELLER2, `r:${id65}`);
check('sabab tugmalari', buttons(r).includes(`rr:${id65}:0`) && buttons(r).includes(`rx:${id65}`), r);
r = await cb(SELLER2, `rr:${id65}:0`);
check('narx kelmasdan otkaz qilindi', has(r, /Rad etildi/) && has(r, /Narx qimmat/), r);
check('menejerga sabab bilan xabar', to(r, CM).some((c) => /Sabab: Narx qimmat/.test(c.payload.text || '')), r);
check('kanal posti 🙅', [...calls(r, 'editMessageText'), ...calls(r, 'editMessageCaption')].some((c) => /^🙅/.test(c.payload.text || c.payload.caption || '')), r);
await cb(SELLER2, `r:${idQ}`); await cb(SELLER2, `rx:${idQ}`);
r = await msg(SELLER2, 'Mijoz telefon ko‘tarmayapti');
check('o‘z sababi bilan otkaz', has(r, /telefon ko‘tarmayapti/), r);

console.log('Rasmsiz post va izoh zanjiri hali bog‘lanmagan holat');
r = await newRequest(SELLER, 'smartfon', 2, 'Redmi Note 13 256', false);
r = await cb(SELLER, 'nc_ok');
const p2 = to(r, CHANNEL).find((c) => c.method === 'sendMessage');
check('matnli post', !!p2 && /Redmi/.test(p2.payload.text), r);
const id2 = idOf(r);
await cb(SELLER, `w:${id2}`);
r = await msg(SELLER, 'Tezroq kerak');
check('izoh ildizi hali yo‘q → menejerning shaxsiy chatiga', to(r, CM2).some((c) => /Tezroq kerak/.test(c.payload.text || '')), r);
r = await cb(CHANNEL, `a:${id2}`, p2.result.message_id, { channel: true, userId: CM2 });
check('matnli post editMessageText bilan', calls(r, 'editMessageText').some((c) => c.payload.chat_id == CHANNEL), r);

console.log('Kanalni uzish → shaxsiy chat orqali');
r = await cb(ADMIN, 'chu');
check('uzish uchun kanallar ro‘yxati', buttons(r).includes(`chx:${CHANNEL}`), r);
r = await cb(ADMIN, `chx:${CHANNEL}`);
check('kanal uzildi', has(r, /uzildi/), r);
r = await newRequest(SELLER, 'muzlatgich', 3, 'Artel HD 455', false);
const idM = idOf(await cb(SELLER, 'nc_ok'));
await cb(SELLER, `w:${idM}`);
r = await msg(SELLER, 'Shoshilinch');
check('menejerning shaxsiy chatiga yetdi', to(r, CM).some((c) => /Shoshilinch/.test(c.payload.text || '')), r);
check('kanalga hech narsa ketmadi', !to(r, CHANNEL).length && !to(r, DISC).length, r);

console.log('Admin: reyting va filiallar');
r = await cb(ADMIN, 'rt:all');
check('reyting chiqdi', has(r, /KM reytingi/) && has(r, /Giyazov/), r);
r = await cb(ADMIN, 'br:all');
check('filiallar chiqdi', has(r, /F1/) && has(r, /F2/), r);
r = await cb(ADMIN, 'st:all');
check('dashbordda qoniqmay qaytarilgan', has(r, /Qoniqmay qaytarilgan: 1/), r);
r = await cb(SELLER, 'rt:all');
check('sotuvchi reytingni ko‘ra olmaydi', alerts(r).some((a) => /admin/.test(a)), r);

console.log('Sayt API mosligi');
const ts = await token('vali'), tc = await token('giyazov'), ta = await token('admin');
let a = await api('/api/requests', { token: ts });
check('sotuvchi ro‘yxati, vaqtlarsiz', a.status === 200 && a.data.length >= 2 && !('accepted_at' in a.data[0]) && !('created_at' in a.data[0]), a.data[0]);
a = await api('/api/requests', { method: 'POST', token: ts, body: { categoryId: 2, model: 'iPhone 15 Pro 256' } });
const idS = a.data.id;
check('saytdan so‘rov', a.status === 200 && idS > idM, a);
a = await api(`/api/requests/${idS}/accept`, { method: 'POST', token: tc });
check('boshqa menejer qabul qila olmaydi (sayt)', a.status === 403, a);
a = await api(`/api/requests/${idS}/price`, { method: 'POST', token: await token('zoxidov'), body: { price: '13 000 000', partner: 'Mediapark' } });
check('saytdan narx', a.status === 200 && a.data.status === 'priced', a);
a = await api(`/api/requests/${idS}/reject`, { method: 'POST', token: ts, body: {} });
check('saytdan rad etish (sababsiz) ishlaydi', a.status === 200 && a.data.status === 'rejected', a);
a = await api('/api/admin/stats?period=all', { token: ta });
check('admin stats: filiallar va qabul vaqti', a.status === 200 && Array.isArray(a.data.branches) && 'avg_accept_min' in a.data.totals, a.data.totals);
done();
