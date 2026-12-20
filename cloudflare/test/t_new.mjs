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
check('kanalga a’zo bo‘lmagan sotuvchiga «Kanalga qo‘shilish» havolasi', to(r, SELLER).some((c) => c.payload.reply_markup?.inline_keyboard?.[0]?.[0]?.url === 'https://t.me/+invite100555'), r);
const post = to(r, CHANNEL).find((c) => c.method === 'sendPhoto');
check('kanalga bitta rasmli post', to(r, CHANNEL).filter((c) => /^send|^edit|^copy/.test(c.method)).length === 1 && !!post, to(r, CHANNEL));
check('postda 2 tugma: Qabul qildim + Rad etish', JSON.stringify(buttons([post])) === JSON.stringify(['a:1', 'dc:1']), post);
check('postda sotuvchi, vaqtsiz', /Aliyev Vali/.test(post.payload.caption) && !/Yuborildi:/.test(post.payload.caption), post);
const postId = post?.result.message_id;
check('menejerning shaxsiy chatiga yuborilmadi (faqat kanalda)', !to(r, CM).length, r);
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

console.log('Izohlar: yozishmalar botga ko‘chirilmaydi');
r = await groupMsg(DISC, CM, 'Qaysi rang kerak?', root, { reply_to_message: { message_id: root } });
check('izohdagi yozishma botga ketmaydi', !r.length, r);

console.log('Narx — post izohida');
r = await cb(CHANNEL, 'p:1', postId, { channel: true, userId: CM });
const pr = to(r, DISC).find((c) => /narxni shu izohga/.test(c.payload.text || ''));
check('narx izohda so‘raldi (botda emas)', !!pr && pr.payload.reply_to_message_id === root && !to(r, CM).length, r);
const goLink = `https://t.me/c/777/${pr.result.message_id}?thread=${root}`;
check('answerCallbackQuery da url yo‘q (Telegram URL_INVALID beradi)', !calls(r, 'answerCallbackQuery').some((c) => c.payload.url), r);
check('post tugmasi izohdagi savolga havola bo‘ldi', calls(r, 'editMessageReplyMarkup').some((c) => c.payload.chat_id == CHANNEL
  && c.payload.reply_markup.inline_keyboard[0][0].url === goLink && c.payload.reply_markup.inline_keyboard[0][1].callback_data === 'dc:1'), r);
let r2 = await cb(CHANNEL, 'p:1', postId, { channel: true, userId: CM });
check('qayta bosilsa savol takrorlanmaydi, o‘sha savolga havola', !to(r2, DISC).length
  && calls(r2, 'editMessageReplyMarkup').some((c) => c.payload.reply_markup.inline_keyboard[0][0].url === goLink), r2);
r2 = await groupMsg(DISC, SELLER, '1 kun', root, { reply_to_message: { message_id: pr.result.message_id } });
check('savolga boshqa odam javob bersa — eslatma, qabul qilinmaydi', to(r2, DISC).some((c) => /javob yozishi kerak/.test(c.payload.text || '') && /tg:\/\/user\?id=2002/.test(c.payload.text)), r2);
r = await groupMsg(DISC, CM, '5 400 000', root, { reply_to_message: { message_id: pr.result.message_id } });
check('muddat so‘raldi', to(r, DISC).some((c) => /qancha vaqtda/.test(c.payload.text || '')), r);
r = await groupMsg(DISC, CM, '3 kunda keladi'); // guruhning o'zida, zanjirsiz yozilsa ham qabul qilinadi
const priceMsg = to(r, DISC).find((c) => /narx keldi/.test(c.payload.text || ''));
check('izohda to‘liq ma’lumot + sotuvchining 3 tugmasi', !!priceMsg && /5 400 000/.test(priceMsg.payload.text) && /3 kunda/.test(priceMsg.payload.text)
  && /tg:\/\/user\?id=4004/.test(priceMsg.payload.text) && /So‘rov yuborgan xodim tanlaydi/.test(priceMsg.payload.text)
  && buttons([priceMsg]).join() === 'b:1,r:1,wm:1' && !JSON.stringify(priceMsg).includes('Qoniqmadim'), r);
check('sotuvchiga botda kartochka/tugma yo‘q (faqat kanalga qo‘shilish havolasi)', !to(r, SELLER).some((c) => /5 400 000/.test(c.payload.text || '') || buttons([c]).some(Boolean)), r);
check('menejerga botda hech narsa yo‘q', !to(r, CM).length, r);
check('post holati 💵', calls(r, 'editMessageCaption').some((c) => /^💵/.test(c.payload.caption)), r);
check('kanal postining o‘zida ham «Sotib olish» va «Mijoz otkaz qildi»', calls(r, 'editMessageCaption').some((c) => /^💵/.test(c.payload.caption) && buttons([c]).join() === 'b:1,r:1'), r);
const priceMid = priceMsg.result.message_id;

console.log('Menejerga yozish (izohda)');
r = await cb(DISC, 'wm:1', priceMid, { group: true, userId: CM });
check('menejer bu tugmani bosa olmaydi', alerts(r).some((a) => /tegishli emas/.test(a)), r);
r = await cb(SELLER, 'wm:1');
const notePr = to(r, DISC).find((c) => /menejerga xabaringizni/.test(c.payload.text || ''));
check('botdan bosildi → xabar izohda so‘raldi', !!notePr && notePr.payload.reply_to_message_id === root, r);
check('sotuvchiga izohdagi savolga havola', to(r, SELLER).some((c) => (c.payload.reply_markup?.inline_keyboard || []).flat().some((b) => b.url === `https://t.me/c/777/${notePr.result.message_id}?thread=${root}`)), r);
r2 = await cb(SELLER, 'wm:1');
check('qayta bosilsa savol takrorlanmaydi', !to(r2, DISC).length && to(r2, SELLER).some((c) => (c.payload.reply_markup?.inline_keyboard || []).flat().some((b) => b.url === `https://t.me/c/777/${notePr.result.message_id}?thread=${root}`)), r2);
r = await groupMsg(DISC, SELLER, 'Qora rangi bormi?', root, { reply_to_message: { message_id: root } });
check('menejer izohda belgilandi', to(r, DISC).some((c) => /tg:\/\/user\?id=2002/.test(c.payload.text || '')), r);
check('botga hech narsa ketmadi', !to(r, CM).length && !to(r, SELLER).length, r);

console.log('Qoniqmadim (izohda)');
r = await cb(DISC, 'u:1', priceMid, { group: true, userId: SELLER });
check('izohda so‘raldi + «Izohsiz» tugmasi', to(r, DISC).some((c) => /nima qoniqtirmadi/.test(c.payload.text || '')) && buttons(r).includes('un:1'), r);
r = await groupMsg(DISC, SELLER, 'Qimmat, arzonrog‘i bormi', root, { reply_to_message: { message_id: root } });
check('izohda «qoniqmadi» + menejer belgilandi', to(r, DISC).some((c) => /qoniqmadi/.test(c.payload.text || '') && /tg:\/\/user\?id=2002/.test(c.payload.text)), r);
check('4 tugma olib tashlandi', calls(r, 'editMessageReplyMarkup').some((c) => c.payload.message_id === priceMid), r);
check('postda yana Qabul qildim, oldingi narx', calls(r, 'editMessageCaption').some((c) => buttons([c]).includes('a:1') && /Oldingi narx: 5 400 000/.test(c.payload.caption)), r);

console.log('Yangi narx → Sotib olish → tasdiq → sotib olindi');
await cb(CHANNEL, 'a:1', postId, { channel: true, userId: CM });
await cb(CHANNEL, 'p:1', postId, { channel: true, userId: CM });
await groupMsg(DISC, CM, '5 100 000', root, { reply_to_message: { message_id: root } });
r = await groupMsg(DISC, CM, 'ertaga', root, { reply_to_message: { message_id: root } });
const p2m = to(r, DISC).find((c) => /narx keldi/.test(c.payload.text || ''));
check('yangi narx izohda', !!p2m && /5 100 000/.test(p2m.payload.text), r);
r = await cb(CHANNEL, 'b:1', postId, { channel: true, userId: CM });
check('kanal postidagi «Sotib olish»ni menejer bosa olmaydi', alerts(r).some((a) => /tegishli emas|rolingiz uchun emas/i.test(a)) && !to(r, DISC).length, r);
r = await cb(DISC, 'b:1', p2m.result.message_id, { group: true, userId: SELLER });
check('menejerdan tasdiq so‘raldi (izohda, belgilab)', to(r, DISC).some((c) => /sotib olishni so‘radi/.test(c.payload.text || '') && /tg:\/\/user\?id=2002/.test(c.payload.text) && buttons([c]).includes('bc:1')), r);
check('sotuvchi tugmalari olib tashlandi', calls(r, 'editMessageReplyMarkup').some((c) => c.payload.message_id === p2m.result.message_id), r);
check('postda «Tasdiqlash»', buttons(calls(r, 'editMessageCaption')).includes('bc:1'), r);
check('menejerga botda hech narsa yo‘q', !to(r, CM).length, r);
r = await cb(DISC, 'bc:1', 9, { group: true, userId: SELLER });
check('sotuvchi tasdiqlay olmaydi', alerts(r).length === 1, r);
r = await cb(DISC, 'bc:1', 9, { group: true, userId: CM });
check('izohda: sotib olish jarayonida', to(r, DISC).some((c) => /sotib olish jarayonida/.test(c.payload.text || '')), r);
check('sotuvchiga eslatma: sotib olinmoqda', to(r, SELLER).some((c) => /Sotib olinmoqda/.test(c.payload.text || '')), r);
check('postda «Sotib olindi» tugmasi yo‘q (tugmasiz)', calls(r, 'editMessageCaption').some((c) => !buttons([c]).length && /sotib olinmoqda/.test(c.payload.caption)), r);
check('kanal postidagi tugma o‘chib ketmadi', !calls(r, 'editMessageReplyMarkup').some((c) => c.payload.chat_id == CHANNEL), r);
r = await cb(CHANNEL, 'd:1', postId, { channel: true, userId: CM });
check('kanaldan «Sotib olindi» → izohda', to(r, DISC).some((c) => /Sotib olindi/.test(c.payload.text || '')), r);
check('post ✅, tugmasiz', calls(r, 'editMessageCaption').some((c) => /^✅/.test(c.payload.caption) && !buttons([c]).length), r);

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

console.log('Menejer: 🚫 Rad etish (sabab izohga)');
const reqOf = async (id) => (await api('/api/requests', { token: await token('vali') })).data.find((x) => x.id === id);
r = await newRequest(SELLER, 'televizor', 1, 'LG OLED C3 65', false);
r = await cb(SELLER, 'nc_ok');
const idD = idOf(r);
const pD = to(r, CHANNEL).find((c) => c.method === 'sendMessage');
check('yangi post: Qabul qildim + Rad etish', JSON.stringify(buttons([pD])) === JSON.stringify([`a:${idD}`, `dc:${idD}`]), pD);
r = await autoForward(DISC, CHANNEL, pD.result.message_id);
const rootD = 50000 + pD.result.message_id;
const askD = to(r, DISC).find((c) => /Rad etish/.test(c.payload.text || '') && /javob qilib/.test(c.payload.text));
check('zanjir bog‘langach izohda «Rad etish» xabari, postdagi «Rad etish» — shu xabarga havola', !!askD && askD.payload.reply_to_message_id === rootD
  && calls(r, 'editMessageText').some((c) => String(c.payload.chat_id) === String(CHANNEL) && c.payload.reply_markup.inline_keyboard[0][1]?.url === `https://t.me/c/777/${askD.result.message_id}?thread=${rootD}`), r);
r = await cb(CHANNEL, `a:${idD}`, pD.result.message_id, { channel: true, userId: CM });
const kbAllD = calls(r, 'editMessageText')[0]?.payload.reply_markup.inline_keyboard || [];
const kbD = kbAllD[0] || [];
const accD = to(r, DISC).find((c) => /qabul qildi/.test(c.payload.text || ''));
check('qabul qilingach: Narx berish — «qabul qildi» izohiga, Rad etish va Boshqa filialda bor — o‘z xabarlariga havola', kbD[0]?.text === '💰 Narx berish'
  && kbD[0]?.url === `https://t.me/c/777/${accD?.result?.message_id}?thread=${rootD}` && kbD[1]?.text === '🚫 Rad etish' && kbD[1]?.url === `https://t.me/c/777/${askD.result.message_id}?thread=${rootD}`
  && kbAllD[1]?.[0]?.text === '📍 Boshqa filialda bor' && /^https:\/\/t\.me\/c\/777\/\d+\?thread=/.test(kbAllD[1][0].url) && kbAllD[1][0].url !== kbD[0].url, kbAllD);
check('«qabul qildi» izohida: narx, rad, filial qanday yoziladi', /1 250 000/.test(accD?.payload.text) && /Rad etish/.test(accD?.payload.text) && /filial F3/.test(accD?.payload.text), accD);
check('qabul qilingach muhokama izohlarda boshlandi', to(r, DISC).some((c) => /qabul qildi/.test(c.payload.text || '') && c.payload.reply_to_message_id === rootD), r);
r = await groupMsg(DISC, CM, 'Qaysi rangi kerak?', rootD);
check('oddiy yozishma narx deb olinmaydi', !to(r, DISC).length, r);
r = await groupMsg(DISC, CM2, '3 500 000', rootD);
check('boshqa menejer yozgan raqam narx emas', !to(r, DISC).some((c) => /qancha vaqtda/.test(c.payload.text || '')), r);
r = await groupMsg(DISC, CM, '3 500 000', rootD);
check('izohga to‘g‘ridan-to‘g‘ri yozilgan narx → muddat so‘raldi («Narxni izohga yozish» tugmasisiz)', to(r, DISC).some((c) => /3 500 000/.test(c.payload.text || '') && /qancha vaqtda/.test(c.payload.text))
  && !JSON.stringify(r).includes('Narxni izohga yozish'), r);
// «Rad etish» xabariga javob: boshqa menejer — tegilmaydi; mas'ul menejer — sabab bilan rad etiladi (narx savoli ochiq bo'lsa ham)
{
  const R = await acceptedInThread('Rad javob test');
  const ask = R.ask;
  let y = await groupMsg(DISC, CM2, 'men rad etaman', R.root, { reply_to_message: { message_id: ask } });
  check('boshqa menejer javobi — rad emas', (await reqOf(R.id))?.status === 'new', y);
  await groupMsg(DISC, CM, '2 000 000', R.root);
  y = await groupMsg(DISC, CM, 'Bu model ishlab chiqarilmaydi', R.root, { reply_to_message: { message_id: ask } });
  const q = await reqOf(R.id);
  check('«Rad etish» xabariga javob → rad etildi, sabab kartada', q?.status === 'rejected' && q.reject_reason === 'Bu model ishlab chiqarilmaydi', q);
  check('izohda va postda sabab', to(y, DISC).some((c) => /rad etdi/.test(c.payload.text || '') && /ishlab chiqarilmaydi/.test(c.payload.text))
    && calls(y, 'editMessageText').some((c) => /ishlab chiqarilmaydi/.test(c.payload.text) && !buttons([c]).length), y);
  check('sotuvchiga sabab bilan', to(y, SELLER).some((c) => /ishlab chiqarilmaydi/.test(c.payload.text || '')), y);
}
// Eski postlar («Rad etish» xabari yo'q): tugma bosilganda rad etiladi, sabab izohdan
r = await cb(CHANNEL, `dc:${idD}`, pD.result.message_id, { channel: true, userId: CM2 });
check('boshqa menejer rad eta olmaydi', alerts(r).some((a) => /tegishli emas|rolingiz/.test(a)), r);
r = await cb(CHANNEL, `dc:${idD}`, pD.result.message_id, { channel: true, userId: CM });
check('bosilishi bilan rad etildi (saytda «Rad etilgan»)', (await reqOf(idD))?.status === 'rejected', r);
check('izohda menejer belgilanib sababi so‘raldi', to(r, DISC).some((c) => /rad etdi/.test(c.payload.text || '') && /sababini shu izohga yozing/.test(c.payload.text) && /tg:\/\/user\?id=2002/.test(c.payload.text) && c.payload.reply_to_message_id === rootD), r);
check('postda «Sababini izohga yozish ↗» havolasi', calls(r, 'editMessageText').some((c) => /^🙅/.test(c.payload.text) && (c.payload.reply_markup?.inline_keyboard?.[0]?.[0]?.url || '').startsWith('https://t.me/c/777/')), r);
check('menejerga ogohlantirish', alerts(r).some((a) => /Rad etildi/.test(a)), r);
r = await groupMsg(DISC, CM2, 'boshqa menejer gapi', rootD);
check('boshqa menejer yozgani sabab emas', !calls(r, 'editMessageText').length, r);
r = await groupMsg(DISC, CM, 'Bu model ishlab chiqarilmaydi', rootD);
check('izohga yozilgan sabab saqlandi', (await reqOf(idD))?.reject_reason === 'Bu model ishlab chiqarilmaydi', r);
check('izohda: rad etish sababi', to(r, DISC).some((c) => /Rad etish sababi/.test(c.payload.text || '') && /ishlab chiqarilmaydi/.test(c.payload.text)), r);
check('sotuvchiga eslatma sabab bilan', to(r, SELLER).some((c) => /ishlab chiqarilmaydi/.test(c.payload.text || '')), r);
check('post 🙅, sabab bilan, tugmasiz', calls(r, 'editMessageText').some((c) => /^🙅/.test(c.payload.text) && /ishlab chiqarilmaydi/.test(c.payload.text) && !buttons([c]).length), r);
r = await groupMsg(DISC, CM, 'keyingi oddiy gap', rootD);
check('keyingi yozuv sababni o‘zgartirmaydi', (await reqOf(idD))?.reject_reason === 'Bu model ishlab chiqarilmaydi' && !calls(r, 'editMessageText').length, r);

console.log('Izohda menejer: «filial F3» va «rad <sabab>»');
async function acceptedInThread(model) {
  let x = await newRequest(SELLER, 'televizor', 1, model, false);
  x = await cb(SELLER, 'nc_ok');
  const id = idOf(x);
  const p = to(x, CHANNEL).find((c) => c.method === 'sendMessage');
  const f = await autoForward(DISC, CHANNEL, p.result.message_id);
  const ask = to(f, DISC).find((c) => /javob qilib/.test(c.payload.text || ''))?.result?.message_id;
  const g = await cb(CHANNEL, `a:${id}`, p.result.message_id, { channel: true, userId: CM });
  const branchAsk = to(g, DISC).find((c) => /menejer, qaysi filialda/.test(c.payload.text || ''))?.result?.message_id;
  const kb = calls(g, 'editMessageText').find((c) => String(c.payload.chat_id) === String(CHANNEL))?.payload.reply_markup.inline_keyboard;
  return { id, root: 50000 + p.result.message_id, ask, branchAsk, kb };
}
{
  let x = await newRequest(SELLER, 'televizor', 1, 'Rad havola test', false);
  x = await cb(SELLER, 'nc_ok');
  const p = to(x, CHANNEL).find((c) => c.method === 'sendMessage');
  x = await autoForward(DISC, CHANNEL, p.result.message_id);
  const root = 50000 + p.result.message_id;
  const e = calls(x, 'editMessageText').find((c) => String(c.payload.chat_id) === String(CHANNEL));
  const row = e?.payload.reply_markup.inline_keyboard[0] || [];
  const ask = to(x, DISC).find((c) => /javob qilib/.test(c.payload.text || ''));
  check('qabul qilinmagan: Qabul qildim + Rad etish («Rad etish» xabariga havola)', row[0]?.callback_data?.startsWith('a:') && row[1]?.text === '🚫 Rad etish' && row[1]?.url === `https://t.me/c/777/${ask?.result?.message_id}?thread=${root}`, x);
  x = await groupMsg(DISC, CM, 'rad Bizda bunday model yo‘q', root);
  check('qabul qilmasdan izohga «rad …» → rad etildi', calls(x, 'editMessageText').some((c) => /Rad etildi/.test(c.payload.text) && /Bizda bunday model/.test(c.payload.text) && !buttons([c]).length), x);
}
const B1 = await acceptedInThread('Hisense 43 A6K');
r = await groupMsg(DISC, CM, 'Filial F3 da ko‘rdingizmi?', B1.root);
check('savol («Filial … ?») filial deb olinmaydi', !to(r, DISC).length, r);
r = await groupMsg(DISC, CM, 'radio bormi', B1.root);
check('oddiy yozishma («radio…») tegilmaydi', !to(r, DISC).length, r);
r = await groupMsg(DISC, CM2, 'filial F3', B1.root);
check('boshqa menejer belgilay olmaydi', !to(r, DISC).some((c) => /filialida bor/.test(c.payload.text || '')), r);
r = await groupMsg(DISC, CM, 'filial', B1.root);
check('filial nomisiz — nomi so‘raladi', has(r, /Filial nomini ham yozing/), r);
r = await groupMsg(DISC, CM, 'filial F3', B1.root);
check('izohda: F3 filialida bor + sotuvchi belgilandi', to(r, DISC).some((c) => /Boshqa filialda bor: <b>F3<\/b>/.test(c.payload.text || '') && /tg:\/\/user\?id=4004/.test(c.payload.text)), r);
check('post 📍, tugmasiz', calls(r, 'editMessageText').some((c) => /^📍/.test(c.payload.text) && !buttons([c]).length), r);
check('sotuvchiga botda eslatma', to(r, SELLER).some((c) => /Boshqa filialda bor/.test(c.payload.text || '')), r);
r = await groupMsg(DISC, CM, 'filial F5', B1.root);
check('yopilgan so‘rovga qayta yozilsa — e’tiborsiz', !to(r, DISC).some((c) => /filialida bor/.test(c.payload.text || '')), r);
const B2 = await acceptedInThread('Hisense 50 A6K');
r = await groupMsg(DISC, CM, 'rad', B2.root);
check('«rad» sababsiz — sabab so‘raladi', has(r, /Sababini ham yozing/), r);
r = await groupMsg(DISC, CM, 'Rad: mahsulot ishlab chiqarilmaydi', B2.root);
check('«rad <sabab>» → rad etildi, sabab izohda', to(r, DISC).some((c) => /rad etdi/.test(c.payload.text || '') && /ishlab chiqarilmaydi/.test(c.payload.text)), r);

console.log('📍 Boshqa filialda bor: tugma izohdagi xabarni ochadi, javob — izoh');
{
  const P = await acceptedInThread('Filial javob test');
  const y0 = await reqOf(P.id);
  check('qabul qilinganda izohga «Boshqa filialda bor» xabari yozildi', !!P.branchAsk, P);
  check('postdagi «Boshqa filialda bor» — shu xabarga havola', P.kb?.[1]?.[0]?.url === `https://t.me/c/777/${P.branchAsk}?thread=${P.root}`, P.kb);
  let y = await groupMsg(DISC, CM2, 'F1 da bor', P.root, { reply_to_message: { message_id: P.branchAsk } });
  check('boshqa menejer javobi hisobga olinmaydi', (await reqOf(P.id))?.status === 'new', y);
  y = await groupMsg(DISC, CM, 'F3 filialida 2 dona bor', P.root, { reply_to_message: { message_id: P.branchAsk } });
  const q = await reqOf(P.id);
  check('javob → «Boshqa filialda bor», izoh kartada', q?.status === 'branch' && q.other_branch === 'F3 filialida 2 dona bor', q);
  check('izohda sotuvchi belgilandi, postda 📍 tugmasiz', to(y, DISC).some((c) => /F3 filialida 2 dona bor/.test(c.payload.text || '') && /tg:\/\/user\?id=4004/.test(c.payload.text))
    && calls(y, 'editMessageText').some((c) => /^📍/.test(c.payload.text) && !buttons([c]).length), y);
  check('sotuvchiga xabar', to(y, SELLER).some((c) => /F3 filialida 2 dona bor/.test(c.payload.text || '')), y);
  void y0;
}
console.log('Izohda menejer javob qilmasdan «F3 da bor» yozadi');
{
  const N = await acceptedInThread('Beko 5 kg test');
  let y = await groupMsg(DISC, SELLER, 'F3 da bor', N.root);
  check('sotuvchi yozsa — filialga o‘tmaydi', (await reqOf(N.id))?.status === 'new', y);
  y = await groupMsg(DISC, CM, 'F3 da bormi?', N.root);
  check('savol — filialga o‘tmaydi', (await reqOf(N.id))?.status === 'new', y);
  y = await groupMsg(DISC, CM, 'F3 da bor', N.root);
  const q = await reqOf(N.id);
  check('menejer «F3 da bor» → «Boshqa filialda bor», izoh kartada', q?.status === 'branch' && q.other_branch === 'F3 da bor', q);
}
console.log('Izohda menejer «yo‘q qolmagan» (so‘zsiz rad etish)');
{
  const N = await acceptedInThread('LG 10 kg test');
  let y = await groupMsg(DISC, CM, 'yo‘q mi hali?', N.root);
  check('savol («yo‘q …?») rad emas', !to(y, DISC).length, y);
  y = await groupMsg(DISC, SELLER, 'yo‘q qolmagan', N.root);
  check('sotuvchi yozsa — rad emas', !calls(y, 'editMessageText').some((c) => /Rad etildi/.test(c.payload.text)), y);
  y = await groupMsg(DISC, CM, "yo'q qolmagan", N.root);
  check('menejer «yo‘q qolmagan» → rad etildi, sabab — o‘sha matn', calls(y, 'editMessageText').some((c) => /Rad etildi/.test(c.payload.text) && /yo'q qolmagan/.test(c.payload.text)), y);
}
console.log('Sotuvchi kanal postidagi «Sotib olish»ni bosadi (izohdagi tugma ko‘rinmasa)');
{
  const P = await acceptedInThread('Artel 9D test');
  await groupMsg(DISC, CM, '1 500 000', P.root, { reply_to_message: { message_id: P.root } });
  let y = await groupMsg(DISC, CM, 'ertaga', P.root, { reply_to_message: { message_id: P.root } });
  const post = P.root - 50000;
  check('narxdan keyin postda b/r tugmalari', [...calls(y, 'editMessageText'), ...calls(y, 'editMessageCaption')].some((c) => String(c.payload.chat_id) === String(CHANNEL) && buttons([c]).join() === `b:${P.id},r:${P.id}`), y);
  y = await cb(CHANNEL, `b:${P.id}`, post, { channel: true, userId: SELLER });
  check('postdan «Sotib olish» → menejerdan tasdiq so‘raldi (izohda)', to(y, DISC).some((c) => /sotib olishni so‘radi/.test(c.payload.text || '')), y);
  check('post endi «Tasdiqlash» tugmasi bilan', [...calls(y, 'editMessageText'), ...calls(y, 'editMessageCaption')].some((c) => String(c.payload.chat_id) === String(CHANNEL) && buttons([c]).join() === `bc:${P.id}`), y);
  y = await cb(CHANNEL, `r:${P.id}`, post, { channel: true, userId: SELLER });
  check('endi «otkaz» bosilmaydi (holat o‘zgargan)', !calls(y, 'editMessageReplyMarkup').length && alerts(y).some((a) => /Holat/.test(a)), y);
}

console.log('Izohlar zanjiri qabul qilingandan keyin bog‘lansa');
r = await newRequest(SELLER2, 'televizor', 1, 'Bosch Serie 6 HBA', false);
r = await cb(SELLER2, 'nc_ok');
const idE = idOf(r);
const pE = to(r, CHANNEL).find((c) => c.method === 'sendMessage');
r = await cb(CHANNEL, `a:${idE}`, pE.result.message_id, { channel: true, userId: CM });
check('zanjir yo‘q paytda qabul qilindi', alerts(r).some((a) => /Qabul qilindi/.test(a)), r);
r = await autoForward(DISC, CHANNEL, pE.result.message_id);
const rootE = 50000 + pE.result.message_id;
const fixE = [...calls(r, 'editMessageText'), ...calls(r, 'editMessageCaption')].find((c) => String(c.payload.chat_id) === String(CHANNEL) && c.payload.message_id === pE.result.message_id);
check('zanjir bog‘langach «Narx berish» izohga havola bo‘ldi', fixE?.payload.reply_markup.inline_keyboard[0][0].url === `https://t.me/c/777/${rootE}?thread=${rootE}`
  && fixE.payload.reply_markup.inline_keyboard[0][0].text === '💰 Narx berish', r);
await cb(CHANNEL, `dc:${idE}`, pE.result.message_id, { channel: true, userId: CM });
await groupMsg(DISC, CM, 'Test uchun yopildi', rootE, { reply_to_message: { message_id: rootE } });

console.log('Izohda: Mijoz otkaz qildi (tayyor sabab va qo‘lda)');
// (pricedInThread pastda e'lon qilingan funksiya — hoisting)
async function pricedInThread(model) {
  await newRequest(SELLER, 'televizor', 1, model, false);
  const x = await cb(SELLER, 'nc_ok');
  const id = idOf(x);
  const p = to(x, CHANNEL).find((c) => c.method === 'sendMessage');
  await autoForward(DISC, CHANNEL, p.result.message_id);
  const rt = 50000 + p.result.message_id;
  await cb(CHANNEL, `p:${id}`, p.result.message_id, { channel: true, userId: CM });
  await groupMsg(DISC, CM, '7 000 000', rt, { reply_to_message: { message_id: rt } });
  const y = await groupMsg(DISC, CM, '2 kun', rt, { reply_to_message: { message_id: rt } });
  const pm = to(y, DISC).find((c) => /narx keldi/.test(c.payload.text || ''));
  check(`${model}: narx izohda 3 tugma bilan, sotuvchi botiga xabar yo‘q`, buttons([pm]).join() === `b:${id},r:${id},wm:${id}` && !to(y, SELLER).some((c) => /7 000 000/.test(c.payload.text || '') || buttons([c]).some(Boolean)) && !to(y, CM).length, y);
  return { id, rt, mid: pm.result.message_id };
}
let T = await pricedInThread('Sony Bravia 65 X90');
r = await cb(DISC, `r:${T.id}`, T.mid, { group: true, userId: SELLER });
check('sabab tugmalari (4 tayyor + qo‘lda + orqaga)', buttons(r).join() === `rr:${T.id}:0,rr:${T.id}:1,rr:${T.id}:2,rr:${T.id}:3,rx:${T.id},bk:${T.id}`, r);
r = await cb(DISC, `bk:${T.id}`, T.mid, { group: true, userId: SELLER });
check('orqaga → yana 3 tugma', buttons(r).join() === `b:${T.id},r:${T.id},wm:${T.id}`, r);
r = await cb(DISC, `rr:${T.id}:2`, T.mid, { group: true, userId: SELLER });
check('izohda: mijoz tomonidan bekor qilindi + sabab', to(r, DISC).some((c) => /Mijoz tomonidan bekor qilindi/.test(c.payload.text || '') && /Boshqa joydan olindi/.test(c.payload.text) && c.payload.reply_to_message_id === T.rt), r);
check('tugmalar olib tashlandi', calls(r, 'editMessageReplyMarkup').some((c) => c.payload.message_id === T.mid && !c.payload.reply_markup.inline_keyboard.length), r);
T = await pricedInThread('Sony Bravia 55 X80');
await cb(DISC, `r:${T.id}`, T.mid, { group: true, userId: SELLER });
r = await cb(DISC, `rx:${T.id}`, T.mid, { group: true, userId: SELLER });
check('qo‘lda sabab izohda so‘raldi', to(r, DISC).some((c) => /nima sababdan otkaz/.test(c.payload.text || '')), r);
r = await groupMsg(DISC, SELLER, 'Mijoz kredit ololmadi', T.rt, { reply_to_message: { message_id: T.rt } });
check('qo‘lda yozilgan sabab izohga tushdi', to(r, DISC).some((c) => /Mijoz tomonidan bekor qilindi/.test(c.payload.text || '') && /kredit ololmadi/.test(c.payload.text)), r);

console.log('Izohda: menejer sotuvchi tugmalarini bosa olmaydi');
T = await pricedInThread('LG 50 UR78');
for (const k of ['b', 'r', 'wm']) {
  r = await cb(DISC, `${k}:${T.id}`, T.mid, { group: true, userId: CM });
  check(`menejer «${k}» bosa olmaydi`, alerts(r).some((a) => /tegishli emas|rolingiz/.test(a)) && !to(r, DISC).filter((c) => /^send/.test(c.method)).length, r);
}
await cb(DISC, `r:${T.id}`, T.mid, { group: true, userId: SELLER });
r = await cb(DISC, `rr:${T.id}:0`, T.mid, { group: true, userId: SELLER });
check('izohda: mijoz tomonidan bekor qilindi (Narx qimmat)', to(r, DISC).some((c) => /Mijoz tomonidan bekor qilindi/.test(c.payload.text || '') && /Narx qimmat/.test(c.payload.text) && c.payload.reply_to_message_id === T.rt), r);

console.log('Izohga so‘z bilan javob (tugma ko‘rinmasa)');
T = await pricedInThread('Haier 9 kg');
r = await groupMsg(DISC, CM, 'olamiz', T.rt);
check('menejer «olamiz» yozsa — hech narsa bo‘lmaydi', !to(r, DISC).some((c) => /sotib olishni so‘radi/.test(c.payload.text || '')), r);
r = await groupMsg(DISC, SELLER, 'Mijoz o‘ylab ko‘ryapti', T.rt);
check('sotuvchining oddiy yozishmasi tegilmaydi', !to(r, DISC).length, r);
r = await groupMsg(DISC, SELLER, 'Olamiz', T.rt);
check('sotuvchi «Olamiz» → menejerdan tasdiq so‘raldi', to(r, DISC).some((c) => /sotib olishni so‘radi/.test(c.payload.text || '') && buttons([c]).includes(`bc:${T.id}`)), r);
r = await groupMsg(DISC, SELLER, 'olamiz', T.rt);
check('takror yozilsa — e’tiborsiz', !to(r, DISC).some((c) => /sotib olishni so‘radi/.test(c.payload.text || '')), r);
T = await pricedInThread('Haier 7 kg');
r = await groupMsg(DISC, SELLER, 'otkaz narxi qimmat ekan', T.rt, { reply_to_message: { message_id: T.mid } });
check('sotuvchi «otkaz <sabab>» → bekor qilindi + sabab', to(r, DISC).some((c) => /Mijoz tomonidan bekor qilindi/.test(c.payload.text || '') && /narxi qimmat ekan/.test(c.payload.text)), r);
T = await pricedInThread('Haier 6 kg');
r = await groupMsg(DISC, SELLER, 'Mijoz otkaz qildi', T.rt);
check('«Mijoz otkaz qildi» (sababsiz) → bekor qilindi', to(r, DISC).some((c) => /Mijoz tomonidan bekor qilindi/.test(c.payload.text || '')), r);

console.log('Kanal postidan: Tasdiqlash (eski postdagi «Sotib olindi» tugmasi ham ishlaydi)');
T = await pricedInThread('Samsung 75 QN90');
r = await cb(DISC, `b:${T.id}`, T.mid, { group: true, userId: SELLER }); // izohdagi tugmadan
check('izohdan «Sotib olish» → izohda menejerdan tasdiq so‘raldi', to(r, DISC).some((c) => /sotib olishni so‘radi/.test(c.payload.text || '') && c.payload.reply_to_message_id === T.rt), r);
const postT = calls(r, 'editMessageText').find((c) => c.payload.chat_id == CHANNEL);
check('postda Tasdiqlash', buttons([postT]).includes(`bc:${T.id}`), r);
r = await cb(CHANNEL, `bc:${T.id}`, postT.payload.message_id, { channel: true, userId: CM });
check('kanaldan tasdiq → post tugmasiz («Sotib olindi» yo‘q)', calls(r, 'editMessageText').some((c) => c.payload.chat_id == CHANNEL && !buttons([c]).length && /sotib olinmoqda/.test(c.payload.text)) && !calls(r, 'editMessageReplyMarkup').some((c) => c.payload.chat_id == CHANNEL), r);
check('izohda: sotib olish jarayonida', to(r, DISC).some((c) => /sotib olish jarayonida/.test(c.payload.text || '') && c.payload.reply_to_message_id === T.rt), r);
r = await cb(CHANNEL, `d:${T.id}`, postT.payload.message_id, { channel: true, userId: CM });
check('sotib olindi → post ✅ tugmasiz, izohda xabar', calls(r, 'editMessageText').some((c) => /^✅/.test(c.payload.text) && !buttons([c]).length) && to(r, DISC).some((c) => /Sotib olindi/.test(c.payload.text || '')), r);

console.log('Mijoz otkaz qildi');
r = await cb(SELLER2, `r:${id65}`);
check('sabab tugmalari', buttons(r).includes(`rr:${id65}:0`) && buttons(r).includes(`rx:${id65}`), r);
r = await cb(SELLER2, `rr:${id65}:0`);
check('narx kelmasdan otkaz qilindi', has(r, /Rad etildi/) && has(r, /Narx qimmat/), r);
check('sabab kanal postida, shaxsiy chatga emas', [...calls(r, 'editMessageText'), ...calls(r, 'editMessageCaption')].some((c) => /Sabab: Narx qimmat/.test(c.payload.text || c.payload.caption || '')) && !to(r, CM).length, r);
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
const cats = a.data.categories || [];
check('admin stats: kategoriyalar kesimi (jami = umumiy, holatlar yig‘indisi to‘g‘ri)', cats.length > 0
  && cats.reduce((n, x) => n + x.total, 0) === a.data.totals.total
  && cats.every((x) => x.bought + x.rejected + x.open + x.other_branch === x.total && typeof x.name === 'string'), cats);
console.log('Saytdagi Doska: surish = botdagi tugma, javob Telegramga ham boradi');
const pauseK = () => new Promise((res) => setTimeout(res, 200));
const tz = await token('zoxidov');
a = await api('/api/requests', { method: 'POST', token: ts, body: { categoryId: 2, model: 'Doska test telefon' } });
const idK = a.data.id;
drain();
a = await api(`/api/requests/${idK}/accept`, { method: 'POST', token: ta });
check('admin menejer nomidan qabul qildi', a.status === 200 && a.data.status === 'new' && !!a.data.accepted_at, a);
await pauseK(); r = drain();
check('qabul — sotuvchining botiga xabar', to(r, SELLER).length > 0, r);
a = await api(`/api/requests/${idK}/price`, { method: 'POST', token: ta, body: { price: '5 000 000', comment: '3 kun' } });
check('admin narx berdi (narx + muddat)', a.status === 200 && a.data.status === 'priced' && a.data.price === 5000000 && a.data.cm_comment === '3 kun', a);
await pauseK(); r = drain();
check('narx — sotuvchiga Telegramda yetdi', to(r, SELLER).some((c) => /5 000 000/.test(c.payload.text || '')), r);
a = await api(`/api/requests/${idK}/buy`, { method: 'POST', token: await token('nodira') });
check('boshqa sotuvchi sura olmaydi', a.status === 403, a);
a = await api(`/api/requests/${idK}/buy`, { method: 'POST', token: tz });
check('menejer sotuvchi qadamini bosa olmaydi', a.status === 403, a);
a = await api('/api/requests', { token: ts });
const mineK = a.data.find((x) => x.id === idK);
check('sotuvchida kelish kuni bor, vaqtlar yo‘q', !!mineK && /^\d{4}-\d{2}-\d{2}$/.test(mineK.eta_arrive || '') && !('priced_at' in mineK), mineK);
a = await api(`/api/requests/${idK}/buy`, { method: 'POST', token: ts });
check('sotuvchi saytdan «Sotib olish»', a.status === 200 && a.data.status === 'buy', a);
await pauseK(); r = drain();
check('sotib olish — menejerga Telegramda yetdi', to(r, CM2).length > 0, r);
a = await api(`/api/requests/${idK}/confirm`, { method: 'POST', token: ta });
check('admin tasdiqladi', a.status === 200 && !!a.data.buy_confirmed_at, a);
a = await api(`/api/requests/${idK}/confirm`, { method: 'POST', token: tz });
check('ikkinchi marta tasdiqlab bo‘lmaydi', a.status === 409, a);
a = await api('/api/requests', { method: 'POST', token: ts, body: { categoryId: 2, model: 'Doska rad test' } });
const idK2 = a.data.id;
a = await api(`/api/requests/${idK2}/decline`, { method: 'POST', token: ta, body: {} });
check('rad etish sababsiz bo‘lmaydi', a.status === 400, a);
drain();
a = await api(`/api/requests/${idK2}/decline`, { method: 'POST', token: tz, body: { reason: 'Mahsulot yo‘q' } });
check('menejer saytdan rad etdi (sabab bilan)', a.status === 200 && a.data.status === 'rejected' && a.data.reject_reason === 'Mahsulot yo‘q', a);
await pauseK(); r = drain();
check('rad etish — sotuvchiga Telegramda yetdi', to(r, SELLER).some((c) => /Mahsulot yo‘q/.test(c.payload.text || '')), r);
a = await api('/api/requests', { method: 'POST', token: ts, body: { categoryId: 2, model: 'Doska otkaz test' } });
const idK3 = a.data.id;
a = await api(`/api/requests/${idK3}/reject`, { method: 'POST', token: ta, body: { reason: 'Narx qimmat' } });
check('admin sotuvchi nomidan «Mijoz otkaz qildi»', a.status === 200 && a.data.status === 'rejected' && a.data.reject_reason === 'Narx qimmat', a);
console.log('Boshqa filialda bor: botda (izohlarsiz) va saytda');
a = await api('/api/requests', { method: 'POST', token: ts, body: { categoryId: 2, model: 'Filial test bot' } });
const idO = a.data.id;
r = await cb(CM2, `ob:${idO}`);
check('qabul qilinmagan — botda Boshqa filialda bor tugmasi yo‘q, lekin buyruq ishlaydi', has(r, /qaysi filialda bor/), r);
await api(`/api/requests/${idO}/accept`, { method: 'POST', token: tz });
r = await msg(CM2, 'F5');
check('botda filial yozildi → yopildi', has(r, /Boshqa filialda bor/) && has(r, /F5/), r);
check('sotuvchiga botda xabar', to(r, SELLER).some((c) => /F5/.test(c.payload.text || '')), r);
a = await api('/api/requests', { method: 'POST', token: ts, body: { categoryId: 2, model: 'Filial test sayt' } });
const idO2 = a.data.id;
a = await api(`/api/requests/${idO2}/branch`, { method: 'POST', token: tz, body: {} });
check('saytda filial nomisiz bo‘lmaydi', a.status === 400, a);
a = await api(`/api/requests/${idO2}/branch`, { method: 'POST', token: ts, body: { branch: 'F2' } });
check('sotuvchi belgilay olmaydi', a.status === 403, a);
a = await api(`/api/requests/${idO2}/branch`, { method: 'POST', token: tz, body: { branch: 'F2' } });
check('menejer saytdan: Boshqa filialda bor (F2)', a.status === 200 && a.data.status === 'branch' && a.data.other_branch === 'F2', a);
a = await api('/api/admin/stats?period=all', { token: ta });
check('statistikada «boshqa filialda» soni', a.data.totals.other_branch >= 2, a.data.totals);

console.log('Doska: «Sotib olishda»ga surish — avtomatik tasdiq; tez yangilanish belgisi');
let st0 = (await api('/api/stamp', { token: ts })).data.v;
a = await api('/api/requests', { method: 'POST', token: ts, body: { categoryId: 2, model: 'Avto tasdiq test' } });
const idA = a.data.id;
let st1 = (await api('/api/stamp', { token: ta })).data.v;
check('yangi so‘rovdan keyin belgi o‘zgardi', typeof st0 === 'number' && st1 > st0, { st0, st1 });
await api(`/api/requests/${idA}/price`, { method: 'POST', token: tz, body: { price: '900 000', comment: '2 kun' } });
drain();
a = await api(`/api/requests/${idA}/buy`, { method: 'POST', token: ts, body: { autoConfirm: true } });
check('sotuvchi surdi → Sotib olishda va darhol tasdiqlangan', a.status === 200 && a.data.status === 'buy' && a.data.confirmed === true, a);
await pauseK(); r = drain();
check('menejerga Telegramda: buyurtma bering, tasdiqlangan (tasdiqlash tugmasisiz)', to(r, CM2).some((c) => /Tasdiqlandi/.test(c.payload.text || ''))
  && !buttons(to(r, CM2)).includes(`bc:${idA}`), r);
a = await api(`/api/requests/${idA}/confirm`, { method: 'POST', token: tz });
check('qayta tasdiqlab bo‘lmaydi (allaqachon tasdiqlangan)', a.status === 409, a);
check('belgi yana o‘zgardi', (await api('/api/stamp', { token: ts })).data.v > st1);
check('belgi kirmasdan berilmaydi', (await api('/api/stamp')).status === 401);

console.log('Yangi lavozimlar (sotuvchi huquqi bilan)');
{
  let u = await api('/api/admin/users', { method: 'POST', token: ta, body: { name: 'Agent Test', role: 'agent', branch: 'F2', login: 'agent1', password: 'parol123' } });
  check('«Sotuv agenti» qo‘shildi: role seller, lavozim agent, filial bor', u.status === 200 && u.data.user.role === 'seller' && u.data.user.position === 'agent' && u.data.user.branch === 'F2', u);
  const bad = await api('/api/admin/users', { method: 'POST', token: ta, body: { name: 'Call Test', role: 'call' } });
  check('lavozimga ham filial majburiy', bad.status === 400, bad);
  const tAg = await token('agent1');
  const me = await api('/api/me', { token: tAg });
  check('/api/me: lavozim ko‘rinadi', me.data.role === 'seller' && me.data.position === 'agent', me);
  const q = await api('/api/requests', { method: 'POST', token: tAg, body: { categoryId: 2, model: 'Agent so‘rovi' } });
  check('agent sotuvchi kabi so‘rov yubora oladi', q.status === 200 && q.data.id > 0, q);
  const id = u.data.user.id;
  u = await api(`/api/admin/users/${id}`, { method: 'POST', token: ta, body: { name: 'Agent Test' } });
  check('tahrirda rol berilmasa — lavozim saqlanadi', u.data.position === 'agent', u);
  u = await api(`/api/admin/users/${id}`, { method: 'POST', token: ta, body: { role: 'branch_call' } });
  check('lavozimni «Filial call operatori»ga o‘zgartirish', u.data.position === 'branch_call' && u.data.role === 'seller', u);
  u = await api(`/api/admin/users/${id}`, { method: 'POST', token: ta, body: { role: 'supervisor' } });
  check('«Supervayzer» — sotuvchi huquqi bilan', u.data.position === 'supervisor' && u.data.role === 'seller', u);
  u = await api(`/api/admin/users/${id}`, { method: 'POST', token: ta, body: { role: 'branch_head' } });
  check('«Filial rahbari» — sotuvchi huquqi bilan', u.data.position === 'branch_head' && u.data.role === 'seller', u);
  u = await api(`/api/admin/users/${id}`, { method: 'POST', token: ta, body: { role: 'dept_head' } });
  check('«Bo‘lim rahbari» — sotuvchi huquqi bilan', u.data.position === 'dept_head' && u.data.role === 'seller', u);
  u = await api(`/api/admin/users/${id}`, { method: 'POST', token: ta, body: { role: 'seller' } });
  check('oddiy sotuvchi maslahatchiga qaytarish — lavozim bo‘sh', u.data.position === null && u.data.role === 'seller', u);
}

console.log('«Mahsulot keldi»: mijozga berildi, brak (izoh + 3 rasm), almashtirish, yopish');
{
  const mk = async (model) => {
    const q = await api('/api/requests', { method: 'POST', token: ts, body: { categoryId: 2, model } });
    await api(`/api/requests/${q.data.id}/accept`, { method: 'POST', token: tz });
    await api(`/api/requests/${q.data.id}/price`, { method: 'POST', token: tz, body: { price: '500 000', comment: '2 kun' } });
    await api(`/api/requests/${q.data.id}/buy`, { method: 'POST', token: ts });
    await api(`/api/requests/${q.data.id}/confirm`, { method: 'POST', token: tz });
    return q.data.id;
  };
  const a1 = await mk('Keldi A'), b1 = await mk('Keldi B');
  let x = await api(`/api/requests/${a1}/purchased`, { method: 'POST', token: tz });
  check('menejer: mahsulot keldi → status done', x.status === 200 && x.data.status === 'done' && !x.data.delivered && !x.data.defect, x);
  x = await api(`/api/requests/${a1}/delivered`, { method: 'POST', token: tz });
  check('menejer «mijozga berildi»ni bosa olmaydi', x.status === 403, x);
  x = await api(`/api/requests/${a1}/delivered`, { method: 'POST', token: ts });
  check('sotuvchi: mijozga berildi — yakunlandi', x.status === 200 && x.data.delivered === true && !!x.data.delivered_day, x);
  x = await api(`/api/requests/${a1}/defect`, { method: 'POST', token: ts, body: { note: 'kech' } });
  check('berilgandan keyin brak bo‘lmaydi', x.status === 409, x);
  await api(`/api/requests/${b1}/purchased`, { method: 'POST', token: tz });
  x = await api(`/api/requests/${b1}/defect`, { method: 'POST', token: ts, body: { note: '' } });
  check('brak: izoh majburiy', x.status === 400, x);
  x = await api(`/api/requests/${b1}/defect`, { method: 'POST', token: ts, body: { note: 'Ekrani singan' } });
  check('sotuvchi: brak belgilandi', x.status === 200 && x.data.defect === true && x.data.defect_note === 'Ekrani singan', x);
  const img = 'data:image/png;base64,iVBORw0KGgo=';
  let ok = 0;
  for (let i = 0; i < 3; i++) ok += (await api(`/api/requests/${b1}/defect-photos`, { method: 'POST', token: ts, body: { data: img } })).status === 200;
  x = await api(`/api/requests/${b1}/defect-photos`, { method: 'POST', token: ts, body: { data: img } });
  check('brak rasmlari: 3 tasi qabul, 4-chisi rad', ok === 3 && x.status === 400, x);
  x = await api(`/api/requests/${b1}/defect-photos`, { token: tz });
  check('menejer brak rasmlarini ko‘radi', x.status === 200 && x.data.length === 3, x);
  x = await api(`/api/requests/${b1}/replace`, { method: 'POST', token: ts, body: { price: '600 000', comment: '3 kun' } });
  check('sotuvchi almashtira olmaydi', x.status === 403, x);
  x = await api(`/api/requests/${b1}/replace`, { method: 'POST', token: tz, body: { price: '600 000' } });
  check('almashtirish: kelish muddati majburiy', x.status === 400, x);
  x = await api(`/api/requests/${b1}/replace`, { method: 'POST', token: tz, body: { price: '600 000', comment: '3 kun' } });
  check('menejer: almashtirish → «Narx berildi», yangi narx va muddat, tasdiq qaytadan', x.status === 200 && x.data.status === 'priced' && x.data.price === 600000
    && x.data.cm_comment === '3 kun' && !x.data.confirmed && !x.data.defect && x.data.prev_price === 500000, x);
  x = await api(`/api/requests/${b1}/defect-photos`, { token: tz });
  check('almashtirishda eski brak rasmlari tozalandi', x.status === 200 && x.data.length === 0, x);
  await api(`/api/requests/${b1}/buy`, { method: 'POST', token: ts });
  await api(`/api/requests/${b1}/confirm`, { method: 'POST', token: tz });
  await api(`/api/requests/${b1}/purchased`, { method: 'POST', token: tz });
  await api(`/api/requests/${b1}/defect`, { method: 'POST', token: ts, body: { note: 'Yana brak' } });
  x = await api(`/api/requests/${b1}/defect_close`, { method: 'POST', token: tz });
  check('menejer: brakni yopish', x.status === 200 && x.data.defect_closed === true && x.data.defect_count === 2, x);
  const st = await api('/api/admin/stats?period=all', { token: ta });
  check('statistika: mijozga berildi va brak hisoblanadi', st.data.totals.delivered >= 1 && st.data.totals.defect >= 1, st.data.totals);
}

done();
