// KM — Telegram bot. Saytdagi barcha amallar shu yerda ham bor:
//   sotuvchi: yangi so'rov (rasm bilan), javoblarni ko'rish, sotib olish / qoniqmadim / mijoz otkaz qildi,
//             60 kun ichida o'xshash mahsulotga berilgan narxni ko'rish
//   menejer:  qabul qildim, narx va hamkor yozish, "Sotib olindi"
//   muhokama: har so'rov bo'yicha sotuvchi ↔ menejer yozishmasi (KM kanali ulangan bo'lsa — post izohlarida)
//   admin:    dashbord (vaqtlar bilan), KM reytingi, filiallar, so'nggi so'rovlar, xodimlar, kategoriyalar
//
// KM kanali: har so'rov kanalga tugmali post bo'lib tushadi (✋ Qabul qildim, 💰 Narx berish, 📦 Sotib olindi).
// Kanalga ulangan muhokama guruhi orqali post ostida izoh yoziladi; menejer izohi sotuvchiga yetkaziladi,
// sotuvchining «Menejerga yozish» xabari post ostiga izoh bo'lib tushadi. Admin: «📣 KM kanali» → Ulash.
// Qoidalar sayt bilan bir xil (worker.js dagi umumiy funksiyalar ishlatiladi).
// Vaqt ma'lumotlari faqat adminga ko'rsatiladi.
//
// Sozlash: Cloudflare secret'lari TG_BOT_TOKEN va TG_WEBHOOK_SECRET, keyin admin
// POST /api/admin/telegram/setup ni chaqiradi (webhook va buyruqlar menyusi o'rnatiladi).

import {
  HttpError, all, one, run, text, getRequest, forUser, POSITIONS, stats, adminRequests, adminUsers, myRequests,
  STATUS_TEXT, fmtMoney, verifyCredentials, createRequest, requestAction, createUser, setUserPassword, saveCategory,
  similarAnswers,
} from './worker.js';

// ---------- Telegram API ----------
// Nosozlikni topish uchun: oxirgi update va oxirgi xato settings jadvaliga yoziladi (loglar kechikadi)
async function diag(c, key, value) {
  try {
    if (!c.db) return;
    await c.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .bind(key, JSON.stringify({ at: new Date().toISOString(), ...value })).run();
  } catch {}
}

// Admin botni o'chirib qo'ygan bo'lsa (settings.bot_off = '1') — bot hech narsa yubormaydi va hech qanday amal bajarmaydi.
// Hammasi sayt va mobil ilovada. Qayta yoqish — admin panelida bitta tugma.
export async function botOff(c) {
  if (c._botOff === undefined) {
    try { c._botOff = (await c.db.prepare("SELECT value FROM settings WHERE key = 'bot_off'").first())?.value === '1'; } catch { c._botOff = false; }
  }
  return c._botOff;
}

// force — bot o'chiq bo'lsa ham yuboriladi (faqat «bot to'xtatildi» javobi va holat tekshiruvi uchun)
async function tg(c, method, payload, force = false) {
  const token = c.env.TG_BOT_TOKEN;
  if (!token) return null;
  if (!force && await botOff(c)) return null;
  const base = c.env.TG_API_BASE || 'https://api.telegram.org';
  try {
    const res = await fetch(`${base}/bot${token}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!data.ok && !/message is not modified/.test(data.description || '')) {
      console.error(JSON.stringify({ msg: 'telegram error', method, description: data.description }));
      await diag(c, 'tg_last_error', { method, description: data.description || null, error_code: data.error_code || null });
    }
    return data;
  } catch (err) {
    console.error(JSON.stringify({ msg: 'telegram fetch error', method, error: String(err) }));
    await diag(c, 'tg_last_error', { method, fetch_error: String(err) });
    return null;
  }
}

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const send = (c, chatId, html, extra = {}) =>
  tg(c, 'sendMessage', { chat_id: chatId, text: html, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });
const edit = (c, chatId, messageId, html, extra = {}) =>
  tg(c, 'editMessageText', { chat_id: chatId, message_id: messageId, text: html, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });
const sendPhoto = (c, chatId, fileId, html, extra = {}) =>
  tg(c, 'sendPhoto', { chat_id: chatId, photo: fileId, caption: html.slice(0, 1000), parse_mode: 'HTML', ...extra });
const inline = (rows) => ({ reply_markup: { inline_keyboard: rows } });
const btn = (label, data) => ({ text: label, callback_data: data });

// Daqiqani o'qiladigan ko'rinishga: 14 daq / 2 soat 5 daq / 1 kun 3 soat
function dur(m) {
  if (m === null || m === undefined) return '—';
  if (m < 60) return `${Math.round(m)} daq`;
  if (m < 1440) return `${Math.floor(m / 60)} soat ${Math.round(m % 60)} daq`;
  return `${Math.floor(m / 1440)} kun ${Math.floor((m % 1440) / 60)} soat`;
}

// ---------- Menyular ----------
const MENU = {
  seller: [['➕ Yangi so‘rov'], ['📩 Javob keldi', '⏳ Kutilmoqda'], ['🗂 Arxiv', '🚪 Chiqish']],
  cm: [['💰 Narx berish kerak', '🛒 Sotib olish kerak'], ['⏳ Sotuvchi javobi', '🗂 Arxiv'], ['🚪 Chiqish']],
  admin: [['📊 Dashbord', '🧾 So‘nggi so‘rovlar'], ['👥 Xodimlar', '🏷 Kategoriyalar'], ['📣 KM kanali', '🚪 Chiqish']],
};
// Ro'yxat tugmalari → qaysi holatlar (saytdagi varaqlar bilan bir xil)
const LISTS = {
  seller: { '📩 Javob keldi': ['priced'], '⏳ Kutilmoqda': ['new', 'buy'], '🗂 Arxiv': ['done', 'rejected', 'branch'] },
  cm: { '💰 Narx berish kerak': ['new'], '🛒 Sotib olish kerak': ['buy'], '⏳ Sotuvchi javobi': ['priced'], '🗂 Arxiv': ['done', 'rejected', 'branch'] },
};
const ROLE_TEXT_BASE = { seller: 'Sotuv maslahatchi', cm: 'Kategoriya menejeri', admin: 'Bosh admin' };
// roleText(u) o'rniga roleText(u): lavozim (agent, call operatori…) bo'lsa — shu nom
const roleText = (u) => (u.role === 'seller' && POSITIONS[u.position]) || ROLE_TEXT_BASE[u.role] || u.role;
const keyboard = (role) => ({ reply_markup: { keyboard: MENU[role], resize_keyboard: true, is_persistent: true } });
const ALL_MENU_BUTTONS = new Set(Object.values(MENU).flat(2));

// ---------- Suhbat holati ----------
async function getState(db, chatId) {
  const row = await one(db, 'SELECT state, data FROM tg_state WHERE chat_id = ?', chatId);
  return row ? { state: row.state, data: JSON.parse(row.data) } : { state: null, data: {} };
}
const setState = (db, chatId, state, data = {}) => run(db,
  `INSERT INTO tg_state (chat_id, state, data, updated_at) VALUES (?, ?, ?, datetime('now','+5 hours'))
   ON CONFLICT(chat_id) DO UPDATE SET state = excluded.state, data = excluded.data, updated_at = excluded.updated_at`,
  chatId, state, JSON.stringify(data));
const clearState = (db, chatId) => run(db, 'DELETE FROM tg_state WHERE chat_id = ?', chatId);

const linkedUser = (db, chatId) => one(db,
  'SELECT u.* FROM tg_links l JOIN users u ON u.id = l.user_id WHERE l.chat_id = ? AND u.active = 1', chatId);

// ---------- So'rov kartochkasi ----------
function card(r, user) {
  const lines = [`<b>№${r.id} · ${esc(r.model)}</b>`, `Kategoriya: ${esc(r.category)}`];
  if (user.role !== 'seller') lines.push(`Sotuvchi: ${esc(r.seller_name)} (${esc(r.branch)})`);
  else lines.push(`Filial: ${esc(r.branch)}`);
  if (user.role !== 'cm') lines.push(`Menejer: ${esc(r.manager_name)}`);
  for (const [k, label] of [['color', 'Rang'], ['memory', 'Xotira'], ['details', 'Ma’lumot'], ['customer', 'Mijoz']]) {
    if (r[k]) lines.push(`${label}: ${esc(r[k])}`);
  }
  if (r.photo_file_id) lines.push('📷 Rasm biriktirilgan');
  lines.push(`Holat: <b>${STATUS_TEXT[r.status]}</b>${r.status === 'new' && (r.accepted || r.accepted_at) ? ' · ✋ menejer ko‘rib chiqmoqda' : ''}`);
  if (r.status === 'buy' && (r.confirmed || r.buy_confirmed_at)) lines.push('✅ Tasdiqlandi — <b>sotib olinmoqda</b>');
  if (r.price) lines.push(`💵 Narx: <b>${fmtMoney(r.price)} so‘m</b>${r.partner ? ` · Hamkor: ${esc(r.partner)}` : ''}`);
  if (r.cm_comment) lines.push(`⏱ Muddat / izoh: ${esc(r.cm_comment)}`);
  if (r.reopen_count) {
    lines.push(`🔁 Qayta so‘ralgan (${r.reopen_count}). Oldingi narx: ${fmtMoney(r.prev_price)} so‘m${r.prev_partner ? `, ${esc(r.prev_partner)}` : ''}`);
    if (r.reopen_note) lines.push(`   Sotuvchi: ${esc(r.reopen_note)}`);
  }
  if (r.status === 'rejected' && r.reject_reason) lines.push(`Sabab: ${esc(r.reject_reason)}`);
  if (r.status === 'branch' && r.other_branch) lines.push(`📍 <b>${esc(r.other_branch)}</b> filialida bor — menejerdan so‘rab oling`);
  // Vaqtlar faqat adminga (forUser boshqalardan bu maydonlarni olib tashlagan)
  if (user.role === 'admin') {
    lines.push(`🕒 Yuborildi: ${esc(r.created_at)}`);
    if (r.accepted_at) lines.push(`   Qabul qilindi: ${dur(r.accept_min)} o‘tib`);
    if (r.priced_at) lines.push(`   Narx berildi: ${dur(r.answer_min)} o‘tib`);
    if (r.decided_at) lines.push(`   Sotuvchi qarori: ${dur(r.decide_min)} o‘tib`);
    if (r.purchased_at) lines.push(`   Sotib olindi: ${dur(r.deliver_min)} o‘tib`);
  }
  return lines.join('\n');
}

const OPEN = ['new', 'priced', 'buy'];
function cardButtons(r, user) {
  const rows = [];
  if (user.role === 'cm' && r.manager_id === user.id) {
    if (r.status === 'new') rows.push(...newButtons(r, r.accepted));
    if (r.status === 'buy' && !(r.confirmed || r.buy_confirmed_at)) rows.push([buyButton(r)]);
    if (OPEN.includes(r.status)) rows.push([btn('💬 Sotuvchiga yozish', `w:${r.id}`)]);
  }
  if (user.role === 'seller' && r.seller_id === user.id) {
    // Izohlar ulangan bo'lsa narx kelganda 4 tugma faqat sotuvchining botida (izohda menejer ham ko'radi)
    if (r.status === 'priced' && hasThread(r)) return sellerThreadButtons(r);
    if (r.status === 'priced') {
      rows.push([btn('✅ Sotib olish', `b:${r.id}`), btn('🙅 Mijoz otkaz qildi', `r:${r.id}`)]);
    }
    if (r.status === 'new') rows.push([btn('🙅 Mijoz otkaz qildi', `r:${r.id}`)]);
    if (OPEN.includes(r.status)) rows.push([btn('💬 Menejerga yozish', `w:${r.id}`)]);
  }
  return rows;
}

// Guruhdagi kartochka tugmalari (bosgan odam tekshiriladi: faqat mas'ul menejer)
// Izohlar ulangan bo'lsa «Narx berish» to'g'ridan-to'g'ri shu postning izohini ochadi: menejer narxni o'sha yerga yozadi
// Qabul qilingach: «Narx berish», «Rad etish», «Boshqa filialda bor» — izohlar ulangan bo'lsa uchalasi ham
// to'g'ridan-to'g'ri post izohini ochadi («qabul qildi» xabariga: u yerda nima yozish kerakligi turibdi)
function newButtons(r, accepted) {
  // «Rad etish» izohlar ulangan bo'lsa — to'g'ridan-to'g'ri post izohini ochadi (sabab: «rad <sabab>»)
  const rad = hasThread(r) && r.tg_decline_msg_id ? { text: '🚫 Rad etish', url: groupLink(r, r.tg_decline_msg_id) } : btn('🚫 Rad etish', `dc:${r.id}`);
  if (!accepted) return [[btn('✋ Qabul qildim', `a:${r.id}`), rad]];
  const at = r.tg_accept_msg_id || r.tg_thread_id;
  const url = hasThread(r) && groupLink(r, at);
  return url
    ? [[{ text: '💰 Narx berish', url }, rad], [{ text: '📍 Boshqa filialda bor', url: r.tg_branch_msg_id ? groupLink(r, r.tg_branch_msg_id) : url }]]
    : [[btn('💰 Narx berish', `p:${r.id}`), btn('🚫 Rad etish', `dc:${r.id}`)], [btn('📍 Boshqa filialda bor', `ob:${r.id}`)]];
}
// Menejer tasdiqlagach tugma yo'q («📦 Sotib olindi» olib tashlangan)
const buyButton = (r) => btn('✅ Tasdiqlash', `bc:${r.id}`);
// Sotuvchiga narx kelganda 3 tugma («Qoniqmadim» olib tashlangan)
const sellerThreadButtons = (r) => [
  [btn('✅ Sotib olish', `b:${r.id}`), btn('🙅 Mijoz otkaz qildi', `r:${r.id}`)],
  [btn('✍️ Menejerga yozish', `wm:${r.id}`)],
];
function groupButtons(r) {
  if (r.status === 'new') return newButtons(r, !!r.accepted_at);
  // Narx kelganda sotuvchi tugmalari kanal postining o'zida ham (izohdagi tugmalar ba'zi telefonlarda ko'rinmaydi)
  if (r.status === 'priced') return [sellerThreadButtons(r)[0]];
  if (r.status === 'buy' && !r.buy_confirmed_at) return [[buyButton(r)]];
  if (r.status === 'rejected' && !r.reject_reason && r.decided_at && hasThread(r)) return [[{ text: '✍️ Sababini izohga yozish ↗', url: groupLink(r, r.tg_accept_msg_id || r.tg_thread_id) }]];
  return [];
}

// forUser vaqtlarni olib tashlaydi; «qabul qilinganmi» belgisi esa hammaga kerak
const view = (r, user) => r && { ...forUser(r, user), accepted: !!(r.accepted_at || r.accepted) };

const sendCard = (c, chatId, r, user, prefix = '') =>
  send(c, chatId, (prefix ? prefix + '\n\n' : '') + card(r, user), inline(cardButtons(r, user)));

// ---------- Bildirishnoma (worker.js notifyFor dan chaqiriladi) ----------
export async function telegramNotify(c, userId, r, action, title) {
  if (!c.env.TG_BOT_TOKEN) return;
  const chats = await all(c.db, 'SELECT l.chat_id, u.* FROM tg_links l JOIN users u ON u.id = l.user_id WHERE l.user_id = ? AND u.active = 1', userId);
  for (const row of chats) {
    const user = { ...row, id: row.user_id ?? userId };
    c.ctx.waitUntil((async () => {
      if (action === 'created' && r.photo_file_id) await sendPhoto(c, row.chat_id, r.photo_file_id, `№${r.id} · ${esc(r.model)}`);
      await sendCard(c, row.chat_id, view(r, user), user, `🔔 <b>${esc(title)}</b>`);
    })());
  }
}

// ---------- KM kanali: har so'rov — kanalda tugmali post, izohlar (comments) — muhokama ----------
// Kanalga «muhokama guruhi» (Discussion) ulangan bo'lishi kerak: kanal posti guruhga avtomatik ko'chadi,
// post ostidagi izohlar shu guruhda o'sha ko'chirilgan xabarga javob sifatida keladi.
//   requests.tg_group_msg_id — kanaldagi post, requests.tg_thread_id — muhokama guruhidagi nusxasi (izohlar ildizi)
const setting = async (db, key) => (await one(db, 'SELECT value FROM settings WHERE key = ?', key))?.value;

// Har menejerning o'z kanali (km_channels). Kanal nomida menejer familiyasi bo'lsa — bot uni o'zi biriktiradi.
const NAME_STOP = new Set(['ogli', 'qizi', 'ugli', 'kizi', 'kanal', 'kanali', 'buyurtma', 'buyurtmalar', 'baraka', 'menejer', 'manager']);
// Kirill → lotin (kanal nomi «Носир» yoki «Нилуфар» deb yozilgan bo'lsa ham taniladi)
const CYR = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm',
  н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i',
  ь: '', э: 'e', ю: 'yu', я: 'ya', ў: 'o', қ: 'q', ғ: 'g', ҳ: 'h' };
const nameTokens = (s) => String(s || '').toLowerCase().replace(/[а-яёўқғҳ]/g, (ch) => CYR[ch] ?? ch)
  .replace(/[ʻʼ'‘’`]/g, '').replace(/x/g, 'h')
  .split(/[^a-z0-9]+/).filter((t) => t.length >= 4 && !NAME_STOP.has(t));
// Ism mos: bir xil yoki biri ikkinchisining boshi («habib» ~ «habibjon», «nilufar» ~ «nilufarxon»)
const tokenMatch = (a, b) => a === b || (Math.min(a.length, b.length) >= 5 && (a.startsWith(b) || b.startsWith(a)));
async function matchManager(db, title) {
  const tt = nameTokens(title);
  if (!tt.length) return null;
  let best = null, bestScore = 0, tie = false;
  for (const u of await all(db, "SELECT id, name FROM users WHERE role = 'cm' AND active = 1")) {
    const score = nameTokens(u.name).filter((t) => tt.some((x) => tokenMatch(x, t))).length;
    if (score > bestScore) { best = u; bestScore = score; tie = false; } else if (score && score === bestScore) tie = true;
  }
  return bestScore && !tie ? best : null;
}
// So'rov qaysi kanalga tushadi: menejerning o'z kanali, bo'lmasa — umumiy kanal
async function channelFor(db, managerId) {
  return await one(db, 'SELECT * FROM km_channels WHERE disabled = 0 AND user_id = ?', managerId)
    || await one(db, 'SELECT * FROM km_channels WHERE disabled = 0 AND user_id IS NULL ORDER BY updated_at DESC LIMIT 1');
}
const isKmChannel = async (db, chatId) => !!(await one(db, 'SELECT 1 FROM km_channels WHERE chat_id = ?', String(chatId)));
const CHANNEL_VIEW = { role: 'cm', id: -1 }; // kanaldagi kartochka: vaqtlarsiz, sotuvchi ko'rsatiladi
// Holat o'zgarganda post ostiga yoziladigan izoh: [matn, tugmalar]
async function statusComment(c, r, action) {
  const mgr = () => mention(c.db, r.manager_id, r.manager_name);
  const sel = () => mention(c.db, r.seller_id, r.seller_name);
  switch (action) {
    case 'accepted': return [`✋ ${esc(r.manager_name)} qabul qildi. Muhokama — shu izohlarda.\n`
      + '💰 <b>Narx</b> — raqam bilan yozing, masalan: <code>1 250 000</code>\n'
      + '🚫 <b>Rad etish</b> — «Rad etish» tugmasi ochgan xabarga javob qilib sababini yozing yoki: <code>rad mahsulot yo‘q</code>\n'
      + '📍 <b>Boshqa filialda bor</b> — tugma ochgan xabarga javob qilib yozing yoki: <code>filial F3</code>'];
    case 'branch': return [`📍 Boshqa filialda bor: <b>${esc(r.other_branch)}</b>. ${await sel()}, ${esc(r.manager_name)}dan so‘rab oling. So‘rov yopildi.`];
    case 'priced': return [`💵 ${await sel()}, narx keldi:\n\n${card(view(r, SELLER_VIEW), SELLER_VIEW)}\n\n👇 <b>So‘rov yuborgan xodim tanlaydi</b> (${esc(r.seller_name)}). Menejer bu tugmalarni bosa olmaydi.\nTugmalar kanaldagi postning tagida ham bor. Yoki shu izohga yozing: <b>olamiz</b> yoki <b>otkaz</b> va sababi.`, sellerThreadButtons(r)];
    case 'buy': return [`🛒 ${esc(r.seller_name)} sotib olishni so‘radi. ${await mgr()}, tasdiqlang (yoki saytdagi Doskada kartani «Sotib olishda»ga o‘tkazing):`, [[buyButton(r)]]];
    case 'confirmed': return [`✅ ${esc(r.manager_name)} tasdiqladi — mahsulot <b>sotib olish jarayonida</b>. ${await sel()}`];
    case 'buy_auto': return [`🛒 ${esc(r.seller_name)} sotib olishni tanladi — <b>avtomatik tasdiqlandi</b>, mahsulot sotib olish jarayonida.\n${await mgr()}, buyurtma bering. Filial: <b>${esc(r.branch)}</b>`];
    case 'purchased': return [`📦 Sotib olindi. So‘rov yopildi. ${await sel()}`];
    case 'rejected': return [`🙅 Mijoz tomonidan bekor qilindi.\nSabab: ${esc(r.reject_reason || '—')}`];
    case 'declined': return [r.reject_reason
      ? `🚫 ${esc(r.manager_name)} rad etdi.\nSabab: ${esc(r.reject_reason)}`
      : `🚫 ${esc(r.manager_name)} rad etdi. ${await mgr()}, <b>sababini shu izohga yozing</b> — saytda ham ko‘rinadi.`];
    case 'decline_reason': return [`🚫 Rad etish sababi (${esc(r.manager_name)}): ${esc(r.reject_reason)}. ${await sel()}, ma’lumot uchun.`];
    case 'reopened': return [`🔁 ${esc(r.seller_name)} narxdan qoniqmadi${r.reopen_note ? `: ${esc(r.reopen_note)}` : ''}. ${await mgr()}, yangi narx bering.`];
  }
  return [];
}
const SELLER_VIEW = { role: 'seller', id: -1 };
// Xodimni izohda belgilash (bildirishnoma boradi): Telegram id — tg_links dagi shaxsiy chat id
async function mention(db, userId, name) {
  const l = await one(db, 'SELECT chat_id FROM tg_links WHERE user_id = ? AND chat_id > 0 LIMIT 1', userId);
  return l ? `<a href="tg://user?id=${l.chat_id}">${esc(name)}</a>` : `<b>${esc(name)}</b>`;
}
const hasThread = (r) => !!(r?.tg_discussion_id && r?.tg_thread_id);

// Tugma bosilganda: savol izohga yoziladi, tugma esa savolga olib boradigan havolaga aylanadi
// (Telegram botga oynani o'zi ochishga ruxsat bermaydi — answerCallbackQuery url → URL_INVALID).
// Havola muhokama guruhida savol turgan joyni ochadi; «orqaga» — kanalga qaytadi.
async function goToThread(c, q, r, link, cmd, chatId, messageId) {
  const fromChannel = String(chatId) === String(r.tg_channel_id);
  await tg(c, 'answerCallbackQuery', { callback_query_id: q.id,
    text: fromChannel && link ? (cmd === 'p' ? 'Yana bir marta «💰 Narx berish» ni bosing — izoh ochiladi' : 'Savol izohga yozildi. «✍️ Sababni izohga yozish ↗» tugmasini bosing') : 'Savol post izohiga yozildi 👇' });
  if (!link || !fromChannel) return;
  const go = { text: cmd === 'p' ? '💰 Narx berish' : '✍️ Sababni izohga yozish ↗', url: link };
  const other = cmd === 'p' ? btn('🚫 Rad etish', `dc:${r.id}`) : (r.accepted_at ? btn('💰 Narx berish', `p:${r.id}`) : btn('✋ Qabul qildim', `a:${r.id}`));
  const rows = cmd === 'p' ? [[go, other]] : [[other, go]];
  return tg(c, 'editMessageReplyMarkup', { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: rows } });
}

// Sotuvchi kanalga a'zo bo'lmasa — izohlarni ko'ra olmaydi: kanalga qo'shilish havolasi
async function joinButton(c, r, userId) {
  if (!r?.tg_channel_id) return null;
  const l = await one(c.db, 'SELECT chat_id FROM tg_links WHERE user_id = ? AND chat_id > 0 LIMIT 1', userId);
  if (!l) return null;
  const m = await tg(c, 'getChatMember', { chat_id: r.tg_channel_id, user_id: Number(l.chat_id) });
  if (m?.ok && ['creator', 'administrator', 'member', 'restricted'].includes(m.result.status)) return null;
  const key = `km_invite:${r.tg_channel_id}`;
  let link = await setting(c.db, key);
  if (!link) {
    const x = await tg(c, 'exportChatInviteLink', { chat_id: r.tg_channel_id });
    if (!x?.ok || !x.result) return null;
    link = x.result;
    await run(c.db, 'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, link);
  }
  return { text: '➕ Kanalga qo‘shilish (izohlarni ko‘rish uchun)', url: link };
}
// Kanal postiga (izohga) havola: t.me/c/<kanal>/<post>?comment=<izoh>
// (?comment= havolasi Telegram Desktop'da «Сообщение не найдено» beradi — shuning uchun oddiy havolalar)
function postLink(r) {
  if (!r?.tg_channel_id || !r.tg_group_msg_id) return null;
  return `https://t.me/c/${String(r.tg_channel_id).replace(/^-100/, '')}/${r.tg_group_msg_id}`;
}
// Muhokama guruhidagi xabarga havola (menejer guruh a'zosi): bosilganda guruh shu xabarda ochiladi
function groupLink(r, messageId) {
  if (!r?.tg_discussion_id || !messageId) return null;
  const thread = r.tg_thread_id ? `?thread=${r.tg_thread_id}` : ''; // shu postning izohlar zanjiri ochiladi
  return `https://t.me/c/${String(r.tg_discussion_id).replace(/^-100/, '')}/${messageId}${thread}`;
}
const STATUS_ICON = { new: '🆕', priced: '💵', buy: '🛒', done: '✅', rejected: '🙅', branch: '📍' };

function channelPost(r) {
  const hint = '';
  return `${STATUS_ICON[r.status] || ''} ${card({ ...r, accepted: !!r.accepted_at }, CHANNEL_VIEW)}\n\n💬 <i>Muhokama — post ostidagi izohlarda</i>${hint}`;
}

// Izoh (comment) yozish: muhokama guruhida kanal postining nusxasiga javob
async function comment(c, r, html, extra = {}) {
  if (!r.tg_discussion_id || !r.tg_thread_id) return null;
  return send(c, r.tg_discussion_id, html, { reply_to_message_id: r.tg_thread_id, ...extra });
}

// So'rovni menejer kanaliga post qilish (rasm bo'lsa — rasm bilan: bitta post = bitta izohlar zanjiri)
async function postRequest(c, r) {
  const ch = await channelFor(c.db, r.manager_id);
  if (!ch) return false;
  const kb = inline(groupButtons(r));
  const sent = r.photo_file_id
    ? await sendPhoto(c, ch.chat_id, r.photo_file_id, channelPost(r), kb)
    : await send(c, ch.chat_id, channelPost(r), kb);
  if (!sent?.ok) return false;
  await run(c.db, 'UPDATE requests SET tg_group_msg_id = ?, tg_channel_id = ?, tg_discussion_id = ?, tg_thread_id = NULL WHERE id = ?',
    sent.result.message_id, ch.chat_id, ch.discussion_id || null, r.id);
  return true;
}

// Ochiq so'rovlarni to'g'ri kanalga keltirish: menejerning kanali o'zgargan bo'lsa eski post o'chiriladi va yangisiga joylanadi
async function resyncChannels(c) {
  const rows = await all(c.db, `SELECT id, manager_id, tg_channel_id, tg_group_msg_id FROM requests
                                WHERE status IN ('new','priced','buy') ORDER BY id LIMIT 15`);
  let moved = 0;
  for (const x of rows) {
    const target = (await channelFor(c.db, x.manager_id))?.chat_id;
    if (!target) {
      // Menejerning kanali yo'q, post esa boshqa menejerning kanalida turibdi — u yerdan olib tashlanadi
      // (menejer kanali ulanganda o'shanga joylanadi; so'rov menejerning shaxsiy chatiga yaratilganda yuborilgan)
      const owner = x.tg_channel_id && await one(c.db, 'SELECT user_id FROM km_channels WHERE chat_id = ?', x.tg_channel_id);
      if (x.tg_group_msg_id && owner?.user_id && owner.user_id !== x.manager_id) {
        await tg(c, 'deleteMessage', { chat_id: x.tg_channel_id, message_id: x.tg_group_msg_id });
        await run(c.db, 'UPDATE requests SET tg_group_msg_id = NULL, tg_channel_id = NULL, tg_discussion_id = NULL, tg_thread_id = NULL WHERE id = ?', x.id);
        moved++;
      }
      continue;
    }
    if (x.tg_group_msg_id && x.tg_channel_id === target) continue;
    if (x.tg_group_msg_id && x.tg_channel_id) await tg(c, 'deleteMessage', { chat_id: x.tg_channel_id, message_id: x.tg_group_msg_id });
    if (await postRequest(c, await getRequest(c.db, x.id))) moved++;
  }
  return moved;
}

export async function telegramGroupSync(c, r, action) {
  if (!c.env.TG_BOT_TOKEN) return null;
  if (action === 'created' || !r.tg_group_msg_id || !r.tg_channel_id) {
    const posted = await postRequest(c, r);
    return { posted, thread: false, link: null };
  }
  const cid = r.tg_channel_id;
  let posted = false;
  if (action === 'accepted' && hasThread(r)) {
    const [html] = await statusComment(c, r, action);
    const sent = await comment(c, r, html);
    if (sent?.result?.message_id) {
      await run(c.db, 'UPDATE requests SET tg_accept_msg_id = ? WHERE id = ?', sent.result.message_id, r.id);
      r = { ...r, tg_accept_msg_id: sent.result.message_id };
    }
    if (!r.tg_branch_msg_id) {
      const ask = await comment(c, r, '📍 <b>Boshqa filialda bor</b> — menejer, qaysi filialda borligini <b>shu xabarga javob qilib</b> yozing (xabarni chapga suring yoki «Ответить / Javob berish»), masalan: <i>F3 filialida 2 dona bor</i>. Karta saytda shu izoh bilan «Boshqa filialda bor»ga o‘tadi.');
      if (ask?.result?.message_id) {
        await run(c.db, 'UPDATE requests SET tg_branch_msg_id = ? WHERE id = ?', ask.result.message_id, r.id);
        r = { ...r, tg_branch_msg_id: ask.result.message_id };
      }
    }
    posted = true;
  }
  const kb = inline(groupButtons(r));
  if (r.photo_file_id) {
    await tg(c, 'editMessageCaption', { chat_id: cid, message_id: r.tg_group_msg_id, caption: channelPost(r).slice(0, 1000), parse_mode: 'HTML', ...kb });
  } else {
    await edit(c, cid, r.tg_group_msg_id, channelPost(r), kb);
  }
  const link = hasThread(r) ? groupLink(r, r.tg_thread_id) : postLink(r); // izohlar chatiga (muhokama guruhi) to'g'ridan-to'g'ri
  if (hasThread(r) && !posted) {
    const [html, rows] = await statusComment(c, r, action);
    await (html && comment(c, r, html, rows ? inline(rows) : {}));
  }
  return { posted: true, thread: hasThread(r), link };
}

// Izohlar ulangan bo'lsa: botda muhokama yo'q — faqat qisqa eslatma va izohga havola
// Narx kelganda sotuvchiga botda to'liq kartochka + 3 tugma (Sotib olish, Mijoz otkaz qildi, Menejerga yozish)
export async function telegramPing(c, userId, title, body, link, requestId, action) {
  if (!c.env.TG_BOT_TOKEN) return;
  const r = requestId && await getRequest(c.db, requestId);
  const isSeller = r && userId === r.seller_id;
  const join = isSeller ? await joinButton(c, r, userId) : null;
  // Narx kelganda kartochka va tugmalar kanal post izohiga tushadi — botga yuborilmaydi (faqat kanalga qo'shilish havolasi kerak bo'lsa)
  const priced = isSeller && action === 'priced';
  if (priced && !join) return;
  const rows = [join && [join]].filter(Boolean);
  const kb = rows.length ? inline(rows) : {};
  for (const row of await all(c.db, 'SELECT l.chat_id, u.* FROM tg_links l JOIN users u ON u.id = l.user_id WHERE l.user_id = ? AND u.active = 1', userId)) {
    const user = { ...row, id: userId };
    const html = priced
      ? `🔔 <b>${esc(title)}</b>\nNarx va tugmalar kanaldagi post izohida. Ko‘rish uchun kanalga qo‘shiling.`
      : `🔔 <b>${esc(title)}</b>\n${esc(body)}\n\n<i>Yozishmalar kanaldagi post izohlarida.</i>`;
    c.ctx.waitUntil(send(c, row.chat_id, html, kb));
  }
}

// Muhokama: xabarni qarama-qarshi tomonga yetkazish (matn, rasm, ovoz — copyMessage hammasini ko'chiradi)
async function relay(c, r, fromUser, msg) {
  const who = fromUser.role === 'seller' ? `${esc(fromUser.name)} (${esc(r.branch)})` : esc(fromUser.name);
  const header = `💬 <b>№${r.id} · ${esc(r.model)}</b>\n${who}:`;
  const targets = [];
  if (fromUser.role === 'seller') {
    // Kanal izohlariga (menejer o'sha yerda ko'radi); izohlar ulanmagan bo'lsa — menejerning shaxsiy chatiga
    if (r.tg_discussion_id && r.tg_thread_id) targets.push({ chat: r.tg_discussion_id, extra: { reply_to_message_id: r.tg_thread_id } });
    else for (const l of await all(c.db, 'SELECT chat_id FROM tg_links WHERE user_id = ?', r.manager_id)) targets.push({ chat: l.chat_id, extra: {}, reply: true });
  } else {
    for (const l of await all(c.db, 'SELECT chat_id FROM tg_links WHERE user_id = ?', r.seller_id)) targets.push({ chat: l.chat_id, extra: {}, reply: true });
  }
  const replyKb = (to) => (to ? inline([[btn('↩️ Javob yozish', `w:${r.id}`)]]) : {});
  for (const t of targets) {
    if (msg.text) await send(c, t.chat, `${header}\n${esc(msg.text)}`, { ...t.extra, ...replyKb(t.reply) });
    else {
      await send(c, t.chat, header, t.extra);
      await tg(c, 'copyMessage', { chat_id: t.chat, from_chat_id: msg.chat.id, message_id: msg.message_id, ...t.extra, ...replyKb(t.reply) });
    }
  }
  return targets.length;
}

// ---------- Webhook ----------
export async function handleTelegram(c) {
  const secret = c.env.TG_WEBHOOK_SECRET;
  const got = c.request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
  const enc = new TextEncoder();
  const a = enc.encode(got), b = enc.encode(secret || '');
  if (!secret || a.byteLength !== b.byteLength || !crypto.subtle.timingSafeEqual(a, b)) {
    await diag(c, 'tg_last_forbidden', { has_secret: !!secret, got_len: got.length });
    return new Response('forbidden', { status: 403 });
  }
  let update;
  try { update = await c.request.json(); } catch { return new Response('ok'); }
  const m = update.message || update.callback_query?.message;
  // Bot o'chirilgan: hech qanday amal bajarilmaydi (eski tugmalar ham zakazni o'zgartirmaydi), faqat yo'l ko'rsatiladi
  if (await botOff(c)) {
    const where = c.env.PUBLIC_ORIGIN || 'saytda';
    const text = `🤖 Bot to‘xtatildi.\nSo‘rovlar endi sayt va mobil ilovada:\n${where}`;
    try {
      if (update.callback_query) await tg(c, 'answerCallbackQuery', { callback_query_id: update.callback_query.id, text: text.slice(0, 190), show_alert: true }, true);
      else if (update.message?.chat?.type === 'private') await tg(c, 'sendMessage', { chat_id: update.message.chat.id, text, disable_web_page_preview: true }, true);
    } catch { /* */ }
    return new Response('ok');
  }
  await diag(c, 'tg_last_update', { id: update.update_id, chat: m?.chat?.id ?? null, chat_type: m?.chat?.type ?? null,
    kind: update.message ? 'message' : update.callback_query ? 'callback' : Object.keys(update).join(','),
    text: (update.message?.text || update.callback_query?.data || '').slice(0, 40) });
  try {
    if (update.channel_post) await autoBindChannel(c, update.channel_post.chat);
    else if (update.my_chat_member) {
      const m = update.my_chat_member;
      if (m.chat?.type === 'channel' && m.new_chat_member?.status === 'administrator') await autoBindChannel(c, m.chat);
    } else if (update.message) await onMessage(c, update.message);
    else if (update.callback_query) await onCallback(c, update.callback_query);
  } catch (err) {
    // Telegramga doim 200 qaytaramiz, aks holda u xabarni qayta-qayta yuboradi
    console.error(JSON.stringify({ msg: 'bot error', error: String(err?.stack || err) }));
    await diag(c, 'tg_last_bot_error', { error: String(err?.stack || err).slice(0, 1500) });
  }
  return new Response('ok');
}

async function showMenu(c, chatId, user, intro) {
  await send(c, chatId, intro || `Asosiy menyu · ${esc(user.name)}`, keyboard(user.role));
}

// Muhokama guruhidagi xabarlar:
//  1) kanal postining avtomatik nusxasi → so'rovga izohlar ildizi sifatida bog'lanadi
//  2) post ostidagi izoh (menejer yoki admin yozgan) → shu so'rovning sotuvchisiga yetkaziladi
async function onGroupMessage(c, msg) {
  const db = c.db;
  const did = String(msg.chat.id);
  const origin = msg.forward_origin;
  if (msg.is_automatic_forward && origin?.type === 'channel') {
    const chId = String(origin.chat?.id);
    if (!(await isKmChannel(db, chId))) return;
    await run(db, 'UPDATE km_channels SET discussion_id = ? WHERE chat_id = ?', did, chId);
    await run(db, 'UPDATE requests SET tg_thread_id = ?, tg_discussion_id = ? WHERE tg_group_msg_id = ? AND tg_channel_id = ?',
      msg.message_id, did, origin.message_id, chId);
    // Post zanjir bog'lanishidan oldin qabul qilingan bo'lsa — «Narx berish» endi izohga havola bo'ladi
    const x = await one(db, 'SELECT id FROM requests WHERE tg_group_msg_id = ? AND tg_channel_id = ?', origin.message_id, chId);
    const req = x && await getRequest(db, x.id);
    // Zanjir bog'langach «Rad etish» (va qabul qilingan bo'lsa «Narx berish») izohga havola bo'ladi
    if (req?.status === 'new') {
      if (!req.tg_decline_msg_id) {
        const ask = await send(c, did, '🚫 <b>Rad etish</b> — menejer, sababini <b>shu xabarga javob qilib</b> yozing (xabarni chapga suring yoki «Ответить / Javob berish»). Karta saytda sabab bilan «Rad etilgan»ga o‘tadi.',
          { reply_to_message_id: msg.message_id });
        if (ask?.result?.message_id) {
          await run(db, 'UPDATE requests SET tg_decline_msg_id = ? WHERE id = ?', ask.result.message_id, req.id);
          req.tg_decline_msg_id = ask.result.message_id;
        }
      }
      const kb = inline(groupButtons(req));
      if (req.photo_file_id) await tg(c, 'editMessageCaption', { chat_id: chId, message_id: origin.message_id, caption: channelPost(req).slice(0, 1000), parse_mode: 'HTML', ...kb });
      else await edit(c, chId, origin.message_id, channelPost(req), kb);
    }
    return;
  }
  if (!(await isKmDiscussion(db, did))) return;
  if (!msg.from || msg.from.is_bot) return;
  const user = await linkedUser(db, msg.from.id);
  if (!user) return;
  // Izohlarda bot so'ragan javob (narx, muddat, sabab, menejerga xabar). Oddiy yozishmalar izohlarda qoladi — botga ko'chirilmaydi.
  if (await declineReply(c, user, msg, did)) return;
  const st = await getState(db, msg.from.id);
  if (!st.state?.startsWith('g_') || String(st.data.g) !== did) {
    if (await threadPrice(c, user, msg, did)) return;
    if (await sellerWord(c, user, msg, did)) return;
    if (await managerWord(c, user, msg, did)) return;
    return notOwnerHint(c, msg, did);
  }
  const root = msg.message_thread_id || msg.reply_to_message?.message_thread_id;
  const replyTo = msg.reply_to_message?.message_id;
  // Guruhning o'zida (izoh zanjirisiz) yozilgan javob ham qabul qilinadi; boshqa postning zanjiridagi xabar — yo'q
  const inThisThread = [root, replyTo].some((x) => x && [st.data.root, st.data.prompt].map(Number).includes(Number(x)));
  if ((root || replyTo) && !inThisThread) { await threadPrice(c, user, msg, did); return; } // eski savol holati yangisi bilan almashadi
  return threadInput(c, user, st, msg);
}
// Menejer «Narx berish» havolasi orqali post izohiga narxni yozsa (bot savolisiz): narx qabul qilinadi, muddat so'raladi.
// Faqat mas'ul menejer, holat «yangi» va qabul qilingan, xabar — faqat raqam (oddiy yozishmalar tegilmaydi)
async function threadPrice(c, user, msg, did) {
  const root = msg.message_thread_id || msg.reply_to_message?.message_thread_id || msg.reply_to_message?.message_id;
  const t = (msg.text || '').trim();
  if (!root || user.role !== 'cm' || !/^[\d\s.,]+(so['‘ʻ’]?m|сум|sum)?$/i.test(t)) return false;
  const x = await one(c.db, 'SELECT id FROM requests WHERE tg_discussion_id = ? AND tg_thread_id = ?', did, root);
  const req = x && await getRequest(c.db, x.id);
  if (!req || req.manager_id !== user.id || req.status !== 'new' || !req.accepted_at) return false;
  const price = Math.round(Number(t.replace(/[^\d]/g, '')));
  if (price < 1000) return false;
  const sent = await send(c, did, `Narx: <b>${fmtMoney(price)} so‘m</b>.\n⏱ Mahsulot qancha vaqtda keladi? (masalan: <i>3 kun</i>, <i>ertaga</i>). Kafolat va boshqa izohni ham yozishingiz mumkin.`,
    { reply_to_message_id: msg.message_id });
  await setState(c.db, msg.from.id, 'g_eta', { id: req.id, g: did, root: req.tg_thread_id, prompt: sent?.result?.message_id ?? null, price });
  return true;
}
// Sotuvchi narx kelgan postning izohiga «olamiz» / «otkaz <sabab>» deb yozsa — tugma bosilgandek ishlaydi
// (ba'zi Telegram ilovalarida izohdagi tugmalar ko'rinmasligi mumkin). Boshqa yozishmalar tegilmaydi.
async function sellerWord(c, user, msg, did) {
  const root = msg.message_thread_id || msg.reply_to_message?.message_thread_id || msg.reply_to_message?.message_id;
  const t = (msg.text || '').trim();
  if (!root || user.role !== 'seller' || !t) return false;
  const buy = /^(✅\s*)?(olamiz|olaman|sotib\s*olamiz|sotib\s*olish|sotib\s*olaman)[.!\s]*$/i.test(t);
  const m = t.match(/^(🙅\s*)?(mijoz\s+)?(otkaz|отказ)(\s+qildi)?[\s:,.\-—]*(.*)$/is);
  if (!buy && !m) return false;
  const x = await one(c.db, 'SELECT id FROM requests WHERE tg_discussion_id = ? AND tg_thread_id = ?', did, root);
  const req = x && await getRequest(c.db, x.id);
  if (!req || req.seller_id !== user.id || req.status !== 'priced') return false;
  try {
    if (buy) await requestAction(c, user, req.id, 'buy');
    else await requestAction(c, user, req.id, 'reject', { reason: (m[5] || '').trim().slice(0, 300) || 'Mijoz otkaz qildi' });
  } catch (err) {
    if (err instanceof HttpError) { await send(c, did, `❌ ${esc(err.message)}`, { reply_to_message_id: msg.message_id }); return true; }
    throw err;
  }
  return true;
}
// Menejer «Rad etish» / «Boshqa filialda bor» havolasi bilan izohga kirib yozadi:
// «rad <sabab>» → rad etiladi, «filial <nomi>» → «Boshqa filialda bor», so'rov yopiladi. Boshqa yozishmalar tegilmaydi.
// Menejer «🚫 Rad etish» xabariga javob yozsa — so'rov shu sabab bilan rad etiladi (boshqa savol holatidan ustun)
async function declineReply(c, user, msg, did) {
  const root = msg.message_thread_id || msg.reply_to_message?.message_thread_id;
  const t = (msg.text || msg.caption || '').trim();
  if (!root || user.role !== 'cm' || !t) return false;
  const replyTo = msg.reply_to_message?.message_id;
  if (replyTo) {
    const d = await one(c.db, "SELECT id, tg_branch_msg_id FROM requests WHERE tg_discussion_id = ? AND tg_thread_id = ? AND ? IN (tg_decline_msg_id, tg_branch_msg_id) AND status = 'new' AND manager_id = ?", did, root, replyTo, user.id);
    if (d) {
      const isBranch = Number(d.tg_branch_msg_id) === Number(replyTo);
      const reason = isBranch ? t : t.replace(/^(🚫\s*)?(rad\s+etaman|rad\s+etildi|rad\s+etish|rad|sabab(i)?)(?=$|[\s:,.\-—])[\s:,.\-—]*/i, '').trim() || t;
      try {
        if (isBranch) await requestAction(c, user, d.id, 'branch', { branch: t.slice(0, 300) });
        else await requestAction(c, user, d.id, 'decline', { reason: reason.slice(0, 300) });
      } catch (err) {
        if (!(err instanceof HttpError)) throw err;
        await send(c, did, `❌ ${esc(err.message)}`, { reply_to_message_id: msg.message_id });
      }
      await clearState(c.db, msg.from.id);
      return true;
    }
  }
  return false;
}
async function managerWord(c, user, msg, did) {
  const root = msg.message_thread_id || msg.reply_to_message?.message_thread_id || msg.reply_to_message?.message_id;
  const t = (msg.text || '').trim();
  if (!root || user.role !== 'cm' || !t) return false;
  // «Rad etish» bosilgan, sababi hali yozilmagan: menejerning shu izohdagi birinchi yozuvi — sabab
  const pend = await one(c.db, "SELECT id FROM requests WHERE tg_discussion_id = ? AND tg_thread_id = ? AND status = 'rejected' AND reject_reason IS NULL AND manager_id = ?", did, root, user.id);
  if (pend) {
    const reason = t.replace(/^(🚫\s*)?(rad\s+etaman|rad\s+etildi|rad\s+etish|rad|sabab(i)?)(?=$|[\s:,.\-—])[\s:,.\-—]*/i, '').trim() || t;
    try {
      await requestAction(c, user, pend.id, 'decline_reason', { reason: reason.slice(0, 300) });
    } catch (err) {
      if (!(err instanceof HttpError)) throw err;
      await send(c, did, `❌ ${esc(err.message)}`, { reply_to_message_id: msg.message_id });
    }
    return true;
  }
  const dec = t.match(/^(🚫\s*)?(rad\s+etaman|rad\s+etildi|rad\s+etish|rad)(?=$|[\s:,.\-—])[\s:,.\-—]*(.*)$/is);
  const br = t.match(/^(📍\s*)?(boshqa\s+filialda(\s+bor)?|filialda\s+bor|filial)(?=$|[\s:,.\-—])[\s:,.\-—]*(.*)$/is);
  // «yo‘q, qolmagan», «tugagan», «mavjud emas»… — rad etish (sabab — butun matn; savol emas)
  const neg = !dec && !br && !t.includes('?')
    && /^(🚫\s*)?(yo['‘’`ʻʼ]?q|qolmagan|qolmadi|tugagan|tugadi|mavjud\s+emas|topilmadi|ishlab\s+chiqarilmaydi|chiqarilmaydi|kelmaydi|bo['‘’`ʻʼ]?lmaydi)(?=$|[\s:,.!\-—])/i.test(t);
  // «F3 da bor», «Chilonzor filialida 2 dona bor» — kalit so'zsiz, javob (reply) qilinmagan filial yozuvi
  const brFree = !dec && !br && !neg && !t.includes('?') && t.length <= 80
    && (/(^|[\s(])F\s*-?\d{1,3}(?=$|[^\d])/i.test(t) || /filial/i.test(t));
  // «filial»: faqat qisqa javob (savol yoki uzun gap — oddiy yozishma)
  if (!dec && !neg && !brFree && (!br || t.includes('?') || (br[4] || '').length > 40)) return false;
  const x = await one(c.db, 'SELECT id FROM requests WHERE tg_discussion_id = ? AND tg_thread_id = ?', did, root);
  const req = x && await getRequest(c.db, x.id);
  if (!req || req.manager_id !== user.id || req.status !== 'new') return false;
  const reply = (html) => send(c, did, html, { reply_to_message_id: msg.message_id });
  if ((neg || brFree) && !req.accepted_at) return false; // qabul qilinmagan bo'lsa — oddiy yozishma
  const rest = (neg || brFree ? t : (dec ? dec[3] : br[4]) || '').trim();
  if (!rest) return reply(dec ? '🚫 Sababini ham yozing, masalan: <code>rad mahsulot yo‘q</code>' : '📍 Filial nomini ham yozing, masalan: <code>filial F3</code>').then(() => true);
  try {
    if (dec || neg) await requestAction(c, user, req.id, 'decline', { reason: rest.slice(0, 300) });
    else await requestAction(c, user, req.id, 'branch', { branch: rest.slice(0, 300) });
  } catch (err) {
    if (err instanceof HttpError) { await reply(`❌ ${esc(err.message)}`); return true; }
    throw err;
  }
  return true;
}
// Bot savoliga boshqa odam javob yozsa: savol kimga ekanini eslatish (javob qabul qilinmaydi)
async function notOwnerHint(c, msg, did) {
  const replyTo = msg.reply_to_message?.message_id;
  if (!replyTo) return;
  for (const row of await all(c.db, "SELECT chat_id, data FROM tg_state WHERE state LIKE 'g_%'")) {
    const d = JSON.parse(row.data || '{}');
    if (String(d.g) !== did || Number(d.prompt) !== Number(replyTo) || Number(row.chat_id) === msg.from.id) continue;
    const owner = await linkedUser(c.db, row.chat_id);
    return send(c, did, `⚠️ Bu savolga ${owner ? await mention(c.db, owner.id, owner.name) : 'mas’ul xodim'} javob yozishi kerak.`, { reply_to_message_id: msg.message_id });
  }
}
const isKmDiscussion = async (db, chatId) => !!(await one(db, 'SELECT 1 FROM km_channels WHERE discussion_id = ?', String(chatId)));

// Izohda so'ralgan narsa (bot savoliga javob)
async function threadInput(c, user, st, msg) {
  const db = c.db;
  const t = (msg.text || msg.caption || '').trim();
  const r = await getRequest(db, st.data.id);
  if (!r) return clearState(db, msg.from.id);
  const reply = (html, extra = {}) => send(c, st.data.g, html, { reply_to_message_id: msg.message_id, ...extra });
  const ask = async (state, data, html, extra = {}) => {
    const sent = await reply(html, extra);
    await setState(db, msg.from.id, state, { ...st.data, ...data, prompt: sent?.result?.message_id ?? st.data.prompt });
  };
  try {
    switch (st.state) {
      case 'g_price': {
        const price = Math.round(Number(t.replace(/[^\d]/g, '')));
        if (!price) return reply('Narxni raqam bilan yozing, masalan: <code>1 250 000</code>');
        return ask('g_eta', { price }, `Narx: <b>${fmtMoney(price)} so‘m</b>.\n⏱ Mahsulot qancha vaqtda keladi? (masalan: <i>3 kun</i>, <i>ertaga</i>). Kafolat va boshqa izohni ham yozishingiz mumkin.`);
      }
      case 'g_eta':
        if (!t) return reply('Mahsulot qancha vaqtda kelishini yozing.');
        await clearState(db, msg.from.id);
        return requestAction(c, user, r.id, 'price', { price: st.data.price, comment: t.slice(0, 1000) });
      case 'g_decline':
        if (!t) return reply('Rad etish sababini yozing.');
        await clearState(db, msg.from.id);
        return requestAction(c, user, r.id, 'decline', { reason: t.slice(0, 300) });
      case 'g_refuse':
        if (!t) return reply('Sababni yozing.');
        await clearState(db, msg.from.id);
        await dropKeyboard(c, st.data.g, st.data.kb);
        return requestAction(c, user, r.id, 'reject', { reason: t.slice(0, 300) });
      case 'g_reopen':
        await clearState(db, msg.from.id);
        await dropKeyboard(c, st.data.g, st.data.kb);
        return requestAction(c, user, r.id, 'reopen', { note: t.slice(0, 500) });
      case 'g_note':
        await clearState(db, msg.from.id);
        return reply(`✍️ ${await mention(db, r.manager_id, r.manager_name)}, sotuvchi sizga yozdi ↑`);
    }
  } catch (err) {
    if (err instanceof HttpError) return reply(`❌ ${esc(err.message)}`);
    throw err;
  }
}
const dropKeyboard = (c, chatId, messageId) => messageId
  ? tg(c, 'editMessageReplyMarkup', { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } }) : null;

// Izohda savol berish: so'rovchi shu izohga javob yozadi (holat xodimning Telegram id siga bog'lanadi)
// Sotuvchi menejerga yozadi: izohda savol (qayta bosilsa takrorlanmaydi); botdan bosilgan bo'lsa — o'sha izohga havola
async function sellerNote(c, q, r, user, privateId, inGroup, answer) {
  const prev = await getState(c.db, privateId);
  let promptId = prev.state === 'g_note' && prev.data.id === r.id ? prev.data.prompt : null;
  if (!promptId) {
    const sent = await askInThread(c, r, privateId, 'g_note', `✍️ ${await mention(c.db, user.id, user.name)}, menejerga xabaringizni shu izohga javob qilib yozing.`);
    promptId = sent?.result?.message_id;
  }
  if (inGroup) return answer();
  await answer('Izohga o‘ting 👇');
  const join = await joinButton(c, r, user.id);
  return send(c, privateId, `✍️ №${r.id}: menejerga xabarni post izohida yozing — tugmani bosing.`,
    inline([join && [join], [{ text: '✍️ Izohga yozish ↗', url: groupLink(r, promptId) }]].filter(Boolean)));
}

async function askInThread(c, r, userTgId, state, html, data = {}, extra = {}) {
  const sent = await comment(c, r, html, extra);
  await setState(c.db, userTgId, state, { id: r.id, g: r.tg_discussion_id, root: r.tg_thread_id, prompt: sent?.result?.message_id ?? null, ...data });
  return sent;
}

// ---------- Admin: KM kanallari ----------
async function sendChannelInfo(c, chatId) {
  const db = c.db;
  const cms = await all(db, `SELECT u.id, u.name, k.title, k.discussion_id FROM users u
                             LEFT JOIN km_channels k ON k.user_id = u.id AND k.disabled = 0
                             WHERE u.role = 'cm' AND u.active = 1 ORDER BY u.name`);
  const general = await one(db, 'SELECT * FROM km_channels WHERE disabled = 0 AND user_id IS NULL ORDER BY updated_at DESC LIMIT 1');
  const lines = ['📣 <b>KM kanallari</b> — har menejerning so‘rovlari o‘z kanaliga tushadi', ''];
  for (const m of cms) {
    lines.push(m.title ? `✅ ${esc(m.name)}\n     «${esc(m.title)}» · ${m.discussion_id ? '💬 izohlar bor' : '⚠️ izohlar ulanmagan'}`
      : `❌ ${esc(m.name)} — kanal yo‘q${general ? ' (umumiy kanalga tushadi)' : ' (shaxsiy chatiga boradi)'}`);
  }
  if (general) lines.push('', `🌐 Umumiy kanal: «${esc(general.title || general.chat_id)}» — o‘z kanali yo‘q menejerlar uchun`);
  lines.push('', '<b>Kanal qo‘shish:</b> kanal nomida menejer familiyasi bo‘lsin (masalan «Zohidov buyurtmalar»). Botni kanalga admin qiling'
    + ' va kanalga bitta post yozing — bot o‘zi ulaydi. Izohlar uchun kanalga muhokama guruhi ulang va botni u yerga ham admin qiling.');
  return send(c, chatId, lines.join('\n'), inline([[btn('➕ Kanal qo‘shish', 'chb'), btn('✖️ Kanalni uzish', 'chu')]]));
}

// Kanalni ulash: tekshiradi, menejerni aniqlaydi (forced: raqam — menejer, null — umumiy, undefined — kanal nomidan),
// saqlaydi va ochiq so'rovlarni to'g'ri kanalga keltiradi
async function connectChannel(c, target, forced) {
  const db = c.db;
  const ch = await tg(c, 'getChat', { chat_id: target });
  if (!ch?.ok || ch.result.type !== 'channel') return { error: '❌ Kanal topilmadi. Bot kanalga admin qilinganini tekshiring va qayta forward qiling.' };
  const me = await tg(c, 'getMe', {});
  const member = me?.ok && await tg(c, 'getChatMember', { chat_id: ch.result.id, user_id: me.result.id });
  if (!member?.ok || !['administrator', 'creator'].includes(member.result.status) || member.result.can_post_messages === false) {
    return { error: `❌ Bot «${esc(ch.result.title)}» kanalida admin emas yoki unga post yozish huquqi berilmagan. Kanal sozlamalari → Administratorlar → botni qo‘shing.` };
  }
  let userId = forced;
  if (userId === undefined) {
    const m = await matchManager(db, ch.result.title);
    if (!m) return { needManager: true, chat: ch.result };
    userId = m.id;
  }
  const id = String(ch.result.id);
  const linked = ch.result.linked_chat_id ? String(ch.result.linked_chat_id) : null;
  if (userId) await run(db, 'DELETE FROM km_channels WHERE user_id = ? AND chat_id != ?', userId, id); // bitta menejer — bitta kanal
  await run(db, `INSERT INTO km_channels (chat_id, user_id, title, discussion_id, disabled, updated_at)
                 VALUES (?, ?, ?, ?, 0, datetime('now','+5 hours'))
                 ON CONFLICT(chat_id) DO UPDATE SET user_id = excluded.user_id, title = excluded.title,
                   discussion_id = excluded.discussion_id, disabled = 0, updated_at = excluded.updated_at`,
    id, userId || null, ch.result.title, linked);
  await run(db, 'DELETE FROM settings WHERE key = ?', `km_unmatched:${id}`);
  const moved = await resyncChannels(c);
  const who = userId ? (await one(db, 'SELECT name FROM users WHERE id = ?', userId))?.name : null;
  const html = `✅ <b>${esc(ch.result.title)}</b> kanali ulandi — ` +
    (who ? `menejer: <b>${esc(who)}</b>. Shu menejerning so‘rovlari endi shu kanalga tushadi.\n` : 'umumiy kanal (o‘z kanali yo‘q menejerlar uchun).\n') +
    (moved ? `📤 ${moved} ta ochiq so‘rov kanalga joylandi.\n` : '') +
    (linked ? '💬 Izohlar ulangan. Bot muhokama guruhida ham admin bo‘lishi kerak — aks holda izohlarni o‘qiy olmaydi.'
      : '⚠️ Kanalga muhokama guruhi ulanmagan: post ostida izoh yozib bo‘lmaydi. Kanal sozlamalari → Discussion → guruh ulang, keyin kanalni qayta ulang.');
  return { ok: true, html };
}

async function askManagerFor(c, chatId, chat) {
  await setState(c.db, chatId, 'bind_pick', { chat: String(chat.id) });
  const cms = await all(c.db, "SELECT id, name FROM users WHERE role = 'cm' AND active = 1 ORDER BY name");
  return send(c, chatId, `«${esc(chat.title)}» kanali nomidan menejer aniqlanmadi. Bu kanal qaysi menejerniki?`,
    inline([...cms.map((m) => [btn(m.name, `chm:${m.id}`)]), [btn('🌐 Umumiy kanal (barcha menejerlar)', 'chm:0')], [btn('↩️ Bekor qilish', 'x')]]));
}

async function bindChannel(c, chatId, msg) {
  const origin = msg.forward_origin;
  let target = origin?.type === 'channel' ? origin.chat.id : (msg.forward_from_chat?.type === 'channel' ? msg.forward_from_chat.id : null);
  const t = (msg.text || '').trim();
  if (!target && /^(@[A-Za-z0-9_]{4,}|-100\d{5,})$/.test(t)) target = t;
  if (!target) return send(c, chatId, 'Kanaldan istalgan postni shu yerga forward qiling (yoki kanal @username ini yozing).', inline([[btn('↩️ Bekor qilish', 'x')]]));
  const res = await connectChannel(c, target);
  if (res.error) return send(c, chatId, res.error);
  if (res.needManager) return askManagerFor(c, chatId, res.chat);
  await clearState(c.db, chatId);
  return send(c, chatId, res.html);
}

const notifyAdmins = async (c, html) => {
  for (const a of await all(c.db, "SELECT l.chat_id FROM tg_links l JOIN users u ON u.id = l.user_id WHERE u.role = 'admin' AND u.active = 1")) await send(c, a.chat_id, html);
};

// Avtomatik ulash: bot admin bo'lgan kanalga post yozilsa yoki bot kanalga admin qilinsa — kanal nomidagi ism bo'yicha
// menejerga biriktiriladi. Admin uzgan kanal avtomatik ulanmaydi. Menejer aniqlanmasa — adminlarga bir marta xabar.
async function autoBindChannel(c, chat) {
  if (!chat || chat.type !== 'channel') return;
  const db = c.db;
  const row = await one(db, 'SELECT * FROM km_channels WHERE chat_id = ?', String(chat.id));
  if (row && (row.disabled || row.user_id)) return;
  const m = await matchManager(db, chat.title || '');
  if (!m) {
    if (row || await setting(db, `km_unmatched:${chat.id}`)) return;
    await run(db, 'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING', `km_unmatched:${chat.id}`, chat.title || '');
    return notifyAdmins(c, `⚠️ «${esc(chat.title)}» kanali nomidan menejer aniqlanmadi. Kanal nomiga menejer familiyasini yozing yoki «📣 KM kanali» → «➕ Kanal qo‘shish» orqali qo‘lda ulang.`);
  }
  const res = await connectChannel(c, chat.id, m.id);
  return notifyAdmins(c, res.error ? `⚠️ Kanalni avtomatik ulab bo‘lmadi.\n${res.error}` : `🤖 Avtomatik: ${res.html}`);
}

// Cron: umumiy kanal sifatida ulangan kanallar nomidan menejer topilsa — o'sha menejerga biriktiriladi
async function refreshDiscussions(c) {
  for (const ch of await all(c.db, 'SELECT chat_id, discussion_id FROM km_channels WHERE disabled = 0')) {
    const info = await tg(c, 'getChat', { chat_id: ch.chat_id });
    if (!info?.ok) continue;
    const linked = info.result.linked_chat_id ? String(info.result.linked_chat_id) : null;
    if (linked === (ch.discussion_id || null)) continue;
    await run(c.db, 'UPDATE km_channels SET discussion_id = ? WHERE chat_id = ?', linked, ch.chat_id);
    await run(c.db, `UPDATE requests SET tg_discussion_id = ? WHERE tg_channel_id = ? AND status IN ('new','priced','buy')`, linked, ch.chat_id);
  }
}

async function rematchChannels(c) {
  await refreshDiscussions(c);
  // Avval nomidan menejer aniqlanmagan kanallar ham qayta tekshiriladi (nomi o'zgargan yoki tanish qoidalari yaxshilangan bo'lsa)
  const unmatched = await all(c.db, "SELECT substr(key, 14) AS chat_id FROM settings WHERE key LIKE 'km_unmatched:%'");
  const general = await all(c.db, 'SELECT chat_id FROM km_channels WHERE disabled = 0 AND user_id IS NULL');
  for (const row of [...general, ...unmatched]) {
    const ch = await tg(c, 'getChat', { chat_id: row.chat_id });
    const m = ch?.ok && await matchManager(c.db, ch.result.title);
    if (!m) continue;
    const res = await connectChannel(c, row.chat_id, m.id);
    if (res.ok) await notifyAdmins(c, `🤖 Avtomatik: ${res.html}`);
  }
}

async function onMessage(c, msg) {
  if (msg.chat?.type === 'group' || msg.chat?.type === 'supergroup') return onGroupMessage(c, msg);
  if (msg.chat?.type !== 'private') return;
  const db = c.db;
  const chatId = msg.chat.id;
  const t = (msg.text || msg.caption || '').trim();
  const user = await linkedUser(db, chatId);
  const st = await getState(db, chatId);

  // --- Kirish (bot hali xodimga bog'lanmagan) ---
  if (!user) {
    if (t === '/start' || !st.state || !st.state.startsWith('login')) {
      await setState(db, chatId, 'login_name');
      return send(c, chatId, 'Assalomu alaykum! <b>BARAKA KM</b> botiga xush kelibsiz.\n\nKirish uchun <b>loginingizni</b> yozing (saytdagi login bilan bir xil).',
        { reply_markup: { remove_keyboard: true } });
    }
    if (st.state === 'login_name') {
      if (!t) return send(c, chatId, 'Loginni matn ko‘rinishida yozing.');
      await setState(db, chatId, 'login_pass', { login: t.slice(0, 100) });
      return send(c, chatId, 'Endi <b>parolingizni</b> yozing. Xavfsizlik uchun parol yozilgan xabar darhol o‘chiriladi.');
    }
    if (st.state === 'login_pass') {
      await tg(c, 'deleteMessage', { chat_id: chatId, message_id: msg.message_id }); // parol chatda qolmasin
      try {
        const u = await verifyCredentials(c, st.data.login, t);
        await run(db, `INSERT INTO tg_links (chat_id, user_id) VALUES (?, ?)
                       ON CONFLICT(chat_id) DO UPDATE SET user_id = excluded.user_id`, chatId, u.id);
        await clearState(db, chatId);
        return showMenu(c, chatId, u, `✅ Xush kelibsiz, <b>${esc(u.name)}</b>!\n\nBildirishnomalar endi shu yerga ham keladi.`);
      } catch (err) {
        await setState(db, chatId, 'login_name');
        return send(c, chatId, `❌ ${esc(err.message)}\n\nQaytadan loginni yozing.`);
      }
    }
    return;
  }

  // --- Menyu tugmalari va buyruqlar (har qanday holatni bekor qiladi) ---
  if (t === '/start' || t === '/menu' || t === '/cancel' || t === '✖️ Bekor qilish') {
    await clearState(db, chatId);
    return showMenu(c, chatId, user, t === '/cancel' || t === '✖️ Bekor qilish' ? 'Bekor qilindi.' : undefined);
  }
  if (ALL_MENU_BUTTONS.has(t)) {
    await clearState(db, chatId);
    return onMenu(c, chatId, user, t);
  }

  // --- Ko'p bosqichli kiritish ---
  switch (st.state) {
    case 'new_cat': return askCategory(c, chatId, t, 'nc');
    case 'new_model': {
      if (!t) return send(c, chatId, 'Model nomini yozing.');
      await setState(db, chatId, 'new_details', { ...st.data, model: t.slice(0, 200) });
      return send(c, chatId, 'Qo‘shimcha ma’lumot yozing: rang, xotira, soni, mijoz va h.k.\nKerak bo‘lmasa — tugmani bosing.',
        inline([[btn('⏭ O‘tkazib yuborish', 'nd:skip')]]));
    }
    case 'new_details':
      return askPhoto(c, chatId, { ...st.data, details: t.slice(0, 1000) });
    case 'new_photo': {
      const photo = msg.photo?.at(-1)?.file_id;
      if (!photo) return send(c, chatId, 'Rasm yuboring yoki «⏭ O‘tkazib yuborish» ni bosing.', inline([[btn('⏭ O‘tkazib yuborish', 'np:skip')]]));
      return confirmNew(c, chatId, { ...st.data, photo_file_id: photo });
    }
    case 'refuse_reason':
      if (!t) return send(c, chatId, 'Sababni matn bilan yozing.');
      return doRefuse(c, chatId, user, st.data.id, t.slice(0, 300));
    case 'reopen_note':
      return doReopen(c, chatId, user, st.data.id, t.slice(0, 500));
    case 'chat_to': {
      await clearState(db, chatId);
      const r = await getRequest(db, st.data.id);
      if (!r || !OPEN.includes(r.status)) return send(c, chatId, 'Bu so‘rov yopilgan.');
      const n = await relay(c, r, user, msg);
      return send(c, chatId, n ? '✅ Yuborildi.' : '⚠️ Qabul qiluvchi hali botga ulanmagan — xabar yetkazilmadi.');
    }
    case 'price_amount': {
      const price = Math.round(Number(t.replace(/[^\d]/g, '')));
      if (!price) return send(c, chatId, 'Narxni raqam bilan yozing, masalan: <code>1 250 000</code>');
      await setState(db, chatId, 'price_comment', { ...st.data, price });
      return send(c, chatId, `Narx: <b>${fmtMoney(price)} so‘m</b>.\nIzoh yozing (yetkazish muddati, kafolat va h.k.) yoki tugmani bosing.`,
        inline([[btn('⏭ Izohsiz yuborish', 'pc:skip')]]));
    }
    case 'branch_name': {
      if (!t) return send(c, chatId, 'Filial nomini matn bilan yozing.');
      await clearState(db, chatId);
      try {
        const r = await requestAction(c, user, st.data.id, 'branch', { branch: t.slice(0, 100) });
        return sendCard(c, chatId, view(r, user), user, '📍 «Boshqa filialda bor» deb belgilandi. Sotuvchiga xabar yuborildi.');
      } catch (err) {
        return send(c, chatId, `❌ ${esc(err.message)}`);
      }
    }
    case 'decline_reason': {
      if (!t) return send(c, chatId, 'Rad etish sababini matn bilan yozing.');
      await clearState(db, chatId);
      try {
        const r = await requestAction(c, user, st.data.id, 'decline', { reason: t.slice(0, 300) });
        return sendCard(c, chatId, view(r, user), user, '🚫 So‘rov rad etildi. Sabab kanaldagi post izohiga va sotuvchiga yuborildi.');
      } catch (err) {
        return send(c, chatId, `❌ ${esc(err.message)}`);
      }
    }
    case 'price_partner': // eski holat (hamkor endi so'ralmaydi) — matn izoh sifatida olinadi
    case 'price_comment':
      return submitPrice(c, chatId, user, { ...st.data, comment: t });
    case 'add_name': {
      if (user.role !== 'admin') break;
      if (!t) return send(c, chatId, 'Ism-familiyani yozing.');
      await setState(db, chatId, 'add_role', { name: t.slice(0, 200) });
      return send(c, chatId, `<b>${esc(t)}</b> — rolini tanlang:`,
        inline([[btn('Sotuvchi', 'ar:seller'), btn('Menejer', 'ar:cm'), btn('Admin', 'ar:admin')]]));
    }
    case 'add_branch': {
      if (user.role !== 'admin') break;
      return finishAddUser(c, chatId, { ...st.data, branch: t.slice(0, 100) });
    }
    case 'bind_channel':
      if (user.role !== 'admin') break;
      return bindChannel(c, chatId, msg);
    case 'cat_search':
      if (user.role !== 'admin') break;
      return askCategory(c, chatId, t, 'ca');
  }
  return showMenu(c, chatId, user, 'Menyudan tanlang 👇');
}

async function onMenu(c, chatId, user, t) {
  const db = c.db;
  if (t === '🚪 Chiqish') {
    await run(db, 'DELETE FROM tg_links WHERE chat_id = ?', chatId);
    return send(c, chatId, 'Botdan chiqdingiz. Qayta kirish uchun /start ni bosing.', { reply_markup: { remove_keyboard: true } });
  }
  if (t === '➕ Yangi so‘rov' && user.role === 'seller') {
    await setState(db, chatId, 'new_cat');
    return sendParents(c, chatId);
  }
  const list = LISTS[user.role]?.[t];
  if (list) {
    const rows = (await myRequests(db, user)).filter((r) => list.includes(r.status));
    if (!rows.length) return send(c, chatId, `${t}: hozircha so‘rov yo‘q.`);
    const shown = rows.slice(0, 10);
    await send(c, chatId, `${t}: <b>${rows.length}</b> ta${rows.length > shown.length ? ` (so‘nggi ${shown.length} tasi)` : ''}`);
    for (const r of shown) await sendCard(c, chatId, r, user);
    return;
  }
  if (user.role === 'admin') {
    if (t === '📊 Dashbord') return sendDashboard(c, chatId, 'today');
    if (t === '🧾 So‘nggi so‘rovlar') {
      const rows = (await adminRequests(db, new URLSearchParams({ period: 'all' }))).slice(0, 8);
      if (!rows.length) return send(c, chatId, 'Hali so‘rov yo‘q.');
      for (const r of rows) await send(c, chatId, card(r, user));
      return;
    }
    if (t === '👥 Xodimlar') return sendStaff(c, chatId);
    if (t === '📣 KM kanali') return sendChannelInfo(c, chatId);
    if (t === '🏷 Kategoriyalar') {
      await setState(db, chatId, 'cat_search');
      return send(c, chatId, 'Qaysi kategoriyaning menejerini o‘zgartirasiz? Bir so‘z yozing (masalan: <i>televizor</i>).');
    }
  }
  return showMenu(c, chatId, user);
}

// ---------- Sotuvchi: yangi so'rov ----------
async function askPhoto(c, chatId, data) {
  await setState(c.db, chatId, 'new_photo', data);
  return send(c, chatId, '📷 Mahsulot rasmi bo‘lsa yuboring (masalan, mijoz ko‘rsatgan rasm).', inline([[btn('⏭ O‘tkazib yuborish', 'np:skip')]]));
}

// Yuborishdan oldin: 60 kun ichida shu kategoriyada o'xshash mahsulotga narx berilganmi?
async function submitNew(c, chatId, user, data, messageId, skipHistory = false) {
  if (!skipHistory) {
    const similar = await similarAnswers(c.db, data.categoryId, data.model);
    if (similar.length) {
      await setState(c.db, chatId, 'new_similar', data);
      const lines = ['📋 <b>Shu mahsulotga yaqinda narx berilgan:</b>', ''];
      for (const x of similar) {
        lines.push(`№${x.id} · <b>${esc(x.model)}</b>`, `💵 ${fmtMoney(x.price)} so‘m${x.partner ? ` · ${esc(x.partner)}` : ''}`,
          `Menejer: ${esc(x.manager_name)} · ${x.days_ago ? `${x.days_ago} kun oldin` : 'bugun'}`);
        if (x.cm_comment) lines.push(`Izoh: ${esc(x.cm_comment)}`);
        lines.push('');
      }
      lines.push('Shu ma’lumot yetarlimi? Yetmasa — so‘rov menejerga yuboriladi.');
      return edit(c, chatId, messageId, lines.join('\n'),
        inline([[btn('✅ Yetarli, yubormayman', 'hs:ok')], [btn('😕 Qoniqmadim — menejerga yuborish', 'hs:send')]]));
    }
  }
  await clearState(c.db, chatId);
  const r = await createRequest(c, user, data);
  const full = await getRequest(c.db, r.id);
  const join = await joinButton(c, full, user.id);
  return edit(c, chatId, messageId, `✅ <b>So‘rov №${r.id} yuborildi.</b>\n${esc(r.model)} — ${esc(r.manager_name)} narx yozadi. Javob kelganda shu yerga xabar keladi.\nKuzatish: «⏳ Kutilmoqda».`
    + (join ? `\n\n⚠️ Menejer bilan yozishma «${esc((await one(c.db, 'SELECT title FROM km_channels WHERE chat_id = ?', full.tg_channel_id))?.title || 'buyurtmalar')}» kanalidagi post izohlarida bo‘ladi. Ko‘rish uchun kanalga qo‘shiling 👇` : ''),
    join ? inline([[join]]) : {});
}

// Mijoz otkazi va «Qoniqmadim»
const REFUSE_REASONS = ['Narx qimmat', 'Muddati uzoq', 'Boshqa joydan olindi', 'Fikridan qaytdi'];
async function doRefuse(c, chatId, user, id, reason) {
  await clearState(c.db, chatId);
  try {
    const r = await requestAction(c, user, id, 'reject', { reason });
    return sendCard(c, chatId, view(r, user), user, '🙅 So‘rov yopildi, menejerga xabar berildi.');
  } catch (err) {
    return send(c, chatId, `❌ ${esc(err.message)}`);
  }
}
async function doReopen(c, chatId, user, id, note) {
  await clearState(c.db, chatId);
  try {
    const r = await requestAction(c, user, id, 'reopen', { note });
    return sendCard(c, chatId, view(r, user), user, '🔁 So‘rov menejerga qaytarildi. Yangi narx kelganda xabar beramiz.');
  } catch (err) {
    return send(c, chatId, `❌ ${esc(err.message)}`);
  }
}
const norm = (s) => String(s).toLowerCase().replace(/[ʻʼ'‘’`]/g, '').replace(/\s+/g, ' ').trim();

// ---------- Kategoriya tanlash: ota kategoriyalar tugmalari → bola kategoriyalar + menejer ismi va telefoni ----------
const OTHER = 'Boshqa';
async function parentGroups(db) {
  return all(db, `SELECT COALESCE(NULLIF(TRIM(c.parent), ''), '${OTHER}') AS parent, MIN(c.id) AS key, COUNT(*) AS n
                  FROM categories c JOIN users u ON u.id = c.manager_id
                  GROUP BY 1 ORDER BY (parent = '${OTHER}'), parent COLLATE NOCASE`);
}
function grid(buttons, perRow = 2) {
  const rows = [];
  for (let i = 0; i < buttons.length; i += perRow) rows.push(buttons.slice(i, i + perRow));
  return rows;
}
async function sendParents(c, chatId, messageId) {
  const groups = await parentGroups(c.db);
  if (!groups.length) return send(c, chatId, 'Hali kategoriyalar kiritilmagan. Adminga murojaat qiling.');
  const html = '🗂 <b>Kategoriyani tanlang</b>\n<i>Yoki qidirish uchun bir so‘z yozing (masalan: televizor).</i>';
  const kb = inline(grid(groups.map((g) => btn(g.parent, `pa:${g.key}`))));
  return messageId ? edit(c, chatId, messageId, html, kb) : send(c, chatId, html, kb);
}
// Telefon alohida qatorda, bo'sh joysiz (+998901234567) — Telegram uni bosib qo'ng'iroq qilsa bo'ladigan havolaga aylantiradi
const telLink = (phone) => {
  const d = String(phone || '').replace(/[^\d+]/g, '');
  if (!d) return '';
  return d.startsWith('+') ? d : `+${d}`;
};
const phoneLine = (name, phone) => `👤 ${esc(name)}${telLink(phone) ? `\n📞 ${telLink(phone)}` : ''}`;
async function sendChildren(c, chatId, messageId, key) {
  const db = c.db;
  const first = await one(db, 'SELECT parent FROM categories WHERE id = ?', Number(key));
  if (!first) return answerless(c, chatId, messageId);
  const parent = (first.parent || '').trim();
  const sel = `SELECT c.id, c.name, u.name AS manager_name, u.phone AS manager_phone
      FROM categories c JOIN users u ON u.id = c.manager_id WHERE `;
  const kids = parent
    ? await all(db, `${sel} TRIM(c.parent) = ? ORDER BY c.name COLLATE NOCASE`, parent)
    : await all(db, `${sel} (c.parent IS NULL OR TRIM(c.parent) = '') ORDER BY c.name COLLATE NOCASE`);
  const managers = [...new Map(kids.map((k) => [k.manager_name, k.manager_phone])).entries()];
  const lines = [`🗂 <b>${esc(parent || OTHER)}</b>`, '', `Kategoriya menejeri:`, ...managers.map(([n, p]) => phoneLine(n, p)), '', 'Bola kategoriyani tanlang:'];
  const kb = inline([...grid(kids.map((k) => btn(k.name, `nc:${k.id}`))), [btn('⬅️ Orqaga', 'pb')]]);
  return edit(c, chatId, messageId, lines.join('\n'), kb);
}
const answerless = (c, chatId, messageId) => edit(c, chatId, messageId, 'Kategoriya topilmadi. Qaytadan «➕ Yangi so‘rov» ni bosing.');

async function askCategory(c, chatId, q, prefix) {
  const cats = await all(c.db, 'SELECT c.id, c.name, u.name AS manager_name FROM categories c JOIN users u ON u.id = c.manager_id ORDER BY c.name');
  const nq = norm(q);
  const found = nq ? cats.filter((x) => norm(x.name).includes(nq)) : [];
  if (!found.length) return send(c, chatId, `“${esc(q)}” bo‘yicha kategoriya topilmadi. Boshqa so‘z yozing.`);
  const rows = found.slice(0, 12).map((x) => [btn(x.name, `${prefix}:${x.id}`)]);
  return send(c, chatId, found.length > 12 ? `${found.length} ta topildi, birinchi 12 tasi. Aniqroq yozsangiz bo‘ladi.` : 'Kategoriyani tanlang:', inline(rows));
}

async function confirmNew(c, chatId, data) {
  await setState(c.db, chatId, 'new_confirm', data);
  const lines = [`<b>So‘rovni tekshiring</b>`, `Kategoriya: ${esc(data.catName)}`, `Mas’ul menejer: ${esc(data.managerName)}`, `Model: ${esc(data.model)}`];
  if (data.details) lines.push(`Ma’lumot: ${esc(data.details)}`);
  if (data.photo_file_id) lines.push('📷 Rasm: bor');
  return send(c, chatId, lines.join('\n'), inline([[btn('✅ Yuborish', 'nc_ok'), btn('✖️ Bekor qilish', 'nc_no')]]));
}

// ---------- Menejer: narx berish ----------
async function submitPrice(c, chatId, user, data) {
  await clearState(c.db, chatId);
  try {
    const r = await requestAction(c, user, data.id, 'price', data);
    return sendCard(c, chatId, view(r, user), user, '✅ Javob sotuvchiga yuborildi.');
  } catch (err) {
    return send(c, chatId, `❌ ${esc(err.message)}`);
  }
}

// ---------- Admin ----------
async function sendDashboard(c, chatId, period, messageId) {
  const s = await stats(c.db, period);
  const T = s.totals;
  const bought = (T.buy || 0) + (T.done || 0);
  const lines = [
    `📊 <b>Dashbord</b> · ${PERIOD_TEXT[period]}`,
    `Jami so‘rov: <b>${T.total}</b>`,
    `✅ Sotib olindi: <b>${bought}</b> (yetkazildi: ${T.done || 0})`,
    `❌ Rad etildi: <b>${T.rejected || 0}</b>`,
    `⏳ Jarayonda: ${(T.new || 0) + (T.priced || 0)} (narx kutilmoqda: ${T.new || 0})`,
    `⏱ O‘rtacha javob: <b>${dur(T.avg_answer_min)}</b> · yetkazish: ${dur(T.avg_deliver_min)}`,
    '', '<b>Menejerlar</b>',
  ];
  for (const m of s.managers) {
    lines.push(`• ${esc(m.name.split(' ').slice(0, 2).join(' '))}: ${m.answered}/${m.total} javob, o‘rtacha ${dur(m.avg_answer_min)}` +
      (m.max_answer_min != null ? `, eng sekin ${dur(m.max_answer_min)}` : '') +
      ` · ✅${m.bought} ❌${m.rejected}` + (m.waiting_price ? ` · kutmoqda ${m.waiting_price}` : ''));
  }
  const active = s.sellers.filter((x) => x.total);
  if (active.length) {
    lines.push('', '<b>Sotuvchilar</b>');
    for (const x of active.slice(0, 10)) lines.push(`• ${esc(x.name.split(' ').slice(0, 2).join(' '))} (${esc(x.branch)}): ${x.total} so‘rov · ✅${x.bought} ❌${x.rejected}`);
  }
  if (T.reopened) lines.splice(6, 0, `🔁 Qoniqmay qaytarilgan: ${T.reopened}`);
  return messageId ? edit(c, chatId, messageId, lines.join('\n'), periodKb('st', period)) : send(c, chatId, lines.join('\n'), periodKb('st', period));
}

const PERIOD_TEXT = { today: 'bugun', 7: '7 kun', 30: '30 kun', all: 'hammasi' };
const periodKb = (cmd, period) => inline([
  [['today', 'Bugun'], ['7', '7 kun'], ['30', '30 kun'], ['all', 'Hammasi']].map(([p, l]) => btn(p === period ? `• ${l}` : l, `${cmd}:${p}`)),
  [btn('📊 Umumiy', `st:${period}`), btn('🏆 KM reytingi', `rt:${period}`), btn('🏢 Filiallar', `br:${period}`)],
]);

// KM reytingi: o'rtacha javob vaqti bo'yicha (kam — yaxshi). Qatnashadi: kamida bitta narx bergan menejer.
async function sendRating(c, chatId, period, messageId) {
  const s = await stats(c.db, period);
  const ranked = s.managers.filter((m) => m.answered).sort((a, b) => a.avg_answer_min - b.avg_answer_min);
  const idle = s.managers.filter((m) => !m.answered && m.total);
  const medal = ['🥇', '🥈', '🥉'];
  const lines = [`🏆 <b>KM reytingi</b> · ${PERIOD_TEXT[period]}`, '<i>O‘rtacha javob vaqti bo‘yicha (kam — yaxshi)</i>', ''];
  if (!ranked.length) lines.push('Bu davrda hali narx berilmagan.');
  ranked.forEach((m, i) => {
    lines.push(`${medal[i] || `${i + 1}.`} <b>${esc(m.name.split(' ').slice(0, 2).join(' '))}</b> — ${dur(m.avg_answer_min)}`);
    lines.push(`    javob ${m.answered}/${m.total}` + (m.avg_accept_min != null ? ` · qabul ${dur(m.avg_accept_min)}` : '') +
      ` · ✅${m.bought} ❌${m.rejected}` + (m.reopened ? ` · 🔁${m.reopened}` : '') + (m.waiting_price ? ` · kutmoqda ${m.waiting_price}` : ''));
  });
  for (const m of idle) lines.push(`⚠️ ${esc(m.name.split(' ').slice(0, 2).join(' '))} — ${m.total} ta so‘rov, hali javob yo‘q`);
  return edit(c, chatId, messageId, lines.join('\n'), periodKb('rt', period));
}

async function sendBranches(c, chatId, period, messageId) {
  const s = await stats(c.db, period);
  const lines = [`🏢 <b>Filiallar</b> · ${PERIOD_TEXT[period]}`, ''];
  if (!s.branches.length) lines.push('Bu davrda so‘rov yo‘q.');
  for (const b of s.branches) {
    lines.push(`<b>${esc(b.branch)}</b>: ${b.total} so‘rov · ✅${b.bought} ❌${b.rejected}` + (b.open ? ` · jarayonda ${b.open}` : '') + ` · javob ${dur(b.avg_answer_min)}`);
  }
  return edit(c, chatId, messageId, lines.join('\n'), periodKb('br', period));
}

async function sendStaff(c, chatId) {
  const users = await adminUsers(c.db);
  const links = await all(c.db, 'SELECT DISTINCT user_id FROM tg_links');
  const linked = new Set(links.map((l) => l.user_id));
  const lines = ['👥 <b>Xodimlar</b> (🔑 — paroli bor, ✈️ — Telegramga ulangan, 🚫 — faol emas)'];
  const rows = [];
  for (const u of users) {
    lines.push(`${u.active ? '' : '🚫 '}<b>${esc(u.name.split(' ').slice(0, 2).join(' '))}</b> — ${roleText(u)}${u.branch ? ` ${esc(u.branch)}` : ''} · <code>${esc(u.login)}</code> ${u.has_password ? '🔑' : ''}${linked.has(u.id) ? '✈️' : ''}`);
    if (u.active && u.role !== 'admin') rows.push([btn(`🔑 Parol: ${u.name.split(' ').slice(0, 2).join(' ')}`.slice(0, 60), `pw:${u.id}`)]);
  }
  rows.push([btn('➕ Xodim qo‘shish', 'add')]);
  await send(c, chatId, lines.join('\n'));
  return send(c, chatId, 'Xodimga yangi parol berish yoki yangi xodim qo‘shish:', inline(rows));
}

async function finishAddUser(c, chatId, data) {
  await clearState(c.db, chatId);
  try {
    const { user: u, password } = await createUser(c, data);
    return send(c, chatId, `✅ Xodim qo‘shildi: <b>${esc(u.name)}</b> (${roleText(u)}${u.branch ? `, ${esc(u.branch)}` : ''})\nLogin: <code>${esc(u.login)}</code>\nParol: <code>${esc(password)}</code>\n\nParol faqat hozir ko‘rsatiladi — xodimga yetkazing.`);
  } catch (err) {
    return send(c, chatId, `❌ ${esc(err.message)}`);
  }
}

// ---------- Tugmalar (callback) ----------
async function onCallback(c, q) {
  const db = c.db;
  const chatId = q.message?.chat?.id;
  const messageId = q.message?.message_id;
  const data = q.data || '';
  const answer = (textMsg, alert = false) => tg(c, 'answerCallbackQuery', { callback_query_id: q.id, text: textMsg, show_alert: alert });
  if (!chatId) return answer();
  // Shaxsiy chat id = foydalanuvchi id. Guruhdagi tugmalarda ham xodim q.from orqali aniqlanadi.
  const inGroup = q.message.chat.type !== 'private'; // kanal posti tugmasi
  const privateId = q.from.id;
  const user = await linkedUser(db, privateId);
  if (!user) { await answer(inGroup ? 'Avval botga shaxsiy chatda /start orqali kiring' : 'Avval /start orqali kiring', true); return; }
  if (inGroup && !(await isKmChannel(db, chatId)) && !(await isKmDiscussion(db, chatId))) return answer();

  const [cmd, arg, arg2] = data.split(':');
  try {
    switch (cmd) {
      // --- sotuvchi: yangi so'rov ---
      case 'nc': {
        if (user.role !== 'seller') throw new HttpError(403, 'Faqat sotuvchi uchun');
        const cat = await one(db, 'SELECT c.id, c.name, c.parent, u.name AS manager_name, u.phone AS manager_phone FROM categories c JOIN users u ON u.id = c.manager_id WHERE c.id = ?', Number(arg));
        if (!cat) throw new HttpError(404, 'Kategoriya topilmadi');
        const catName = cat.parent ? `${cat.parent.trim()} › ${cat.name}` : cat.name;
        await setState(db, chatId, 'new_model', { categoryId: cat.id, catName, managerName: cat.manager_name });
        await answer();
        await edit(c, chatId, messageId, [`🗂 Kategoriya: <b>${esc(catName)}</b>`, '', 'Kategoriya menejeri:', phoneLine(cat.manager_name, cat.manager_phone)].join('\n'));
        return send(c, chatId, ['✍️ Endi <b>mahsulotni</b> yozing: brend + model + asosiy xususiyati.', '',
          'Namuna:', '<code>Samsung 55" QLED QE55Q80C</code>', '<code>iPhone 15 Pro 256GB qora</code>'].join('\n'),
          inline([[btn('⬅️ Orqaga', `pk:${cat.id}`)]]));
      }
      case 'pa': {
        if (user.role !== 'seller') throw new HttpError(403, 'Faqat sotuvchi uchun');
        await answer();
        return sendChildren(c, chatId, messageId, arg);
      }
      case 'pk': { // mahsulot yozish bosqichidan → shu ota kategoriyaning bola kategoriyalariga qaytish
        if (user.role !== 'seller') throw new HttpError(403, 'Faqat sotuvchi uchun');
        const st = await getState(db, chatId);
        if (st.state !== 'new_model') return answer('Bu bosqich tugagan');
        await setState(db, chatId, 'new_cat');
        await answer();
        const cat = await one(db, 'SELECT parent FROM categories WHERE id = ?', Number(arg));
        const key = cat?.parent?.trim()
          ? (await one(db, 'SELECT MIN(id) AS id FROM categories WHERE TRIM(parent) = ?', cat.parent.trim()))?.id
          : (await one(db, "SELECT MIN(id) AS id FROM categories WHERE parent IS NULL OR TRIM(parent) = ''"))?.id;
        return key ? sendChildren(c, chatId, messageId, key) : sendParents(c, chatId, messageId);
      }
      case 'pb': {
        if (user.role !== 'seller') throw new HttpError(403, 'Faqat sotuvchi uchun');
        await answer();
        return sendParents(c, chatId, messageId);
      }
      case 'nd': {
        const st = await getState(db, chatId);
        if (st.state !== 'new_details') return answer('Bu bosqich tugagan');
        await answer();
        return askPhoto(c, chatId, { ...st.data, details: '' });
      }
      case 'np': {
        const st = await getState(db, chatId);
        if (st.state !== 'new_photo') return answer('Bu bosqich tugagan');
        await answer();
        return confirmNew(c, chatId, st.data);
      }
      case 'nc_ok': {
        const st = await getState(db, chatId);
        if (st.state !== 'new_confirm') return answer('So‘rov allaqachon yuborilgan yoki bekor qilingan', true);
        await setState(db, chatId, 'new_sending', st.data); // ikki marta bosilsa ikki so'rov ketmasin
        await answer();
        return submitNew(c, chatId, user, st.data, messageId);
      }
      case 'hs': { // o'xshash javob ko'rsatilgandan keyin
        const st = await getState(db, chatId);
        if (st.state !== 'new_similar') return answer('Bu bosqich tugagan');
        await answer();
        if (arg === 'ok') {
          await clearState(db, chatId);
          return edit(c, chatId, messageId, '👍 So‘rov yuborilmadi — yuqoridagi narxdan foydalaning.\nKerak bo‘lsa, «➕ Yangi so‘rov» orqali qayta so‘rashingiz mumkin.');
        }
        await setState(db, chatId, 'new_sending', st.data);
        return submitNew(c, chatId, user, st.data, messageId, true);
      }
      case 'nc_no': {
        await clearState(db, chatId);
        await answer('Bekor qilindi');
        return edit(c, chatId, messageId, 'So‘rov bekor qilindi.');
      }

      // --- menejer: narx berish / rad etish (izohlar ulangan bo'lsa — post izohida, aks holda shaxsiy chatda) ---
      case 'p': case 'dc': {
        const r = await getRequest(db, arg);
        if (!r) throw new HttpError(404, 'So‘rov topilmadi');
        if (user.role !== 'cm' || r.manager_id !== user.id) throw new HttpError(403, 'Bu so‘rov sizga tegishli emas');
        if (r.status !== 'new') throw new HttpError(409, `Holat: «${STATUS_TEXT[r.status]}»`);
        if (cmd === 'dc' && hasThread(r)) {
          const prev = await getState(db, privateId);
          if (prev.state && Number(prev.data?.id) === r.id) await clearState(db, privateId); // shu so'rovning eski savoli (narx/muddat) bekor
          await requestAction(c, user, r.id, 'decline', { reasonLater: true });
          return answer('Rad etildi 🚫 Sababini post izohiga yozing — saytda ham ko‘rinadi', true);
        }
        if (hasThread(r)) {
          const state = cmd === 'p' ? 'g_price' : 'g_decline';
          // Qayta bosilsa — yangi savol yozilmaydi, o'sha izohga olib boriladi
          const prev = await getState(db, privateId);
          let promptId = prev.state === state && prev.data.id === r.id ? prev.data.prompt : null;
          if (!promptId) {
            const who = await mention(db, user.id, user.name);
            const sent = await askInThread(c, r, privateId, state, cmd === 'p'
              ? `💰 ${who}, narxni shu izohga javob qilib yozing (so‘mda), masalan: <code>1 250 000</code>`
              : `🚫 ${who}, nima sababdan rad etyapsiz? Shu izohga javob qilib yozing.`);
            promptId = sent?.result?.message_id;
          }
          return goToThread(c, q, r, groupLink(r, promptId), cmd, chatId, messageId);
        }
        if (cmd === 'p') {
          await setState(db, privateId, 'price_amount', { id: r.id });
          await answer(inGroup ? 'Narxni bot bilan shaxsiy chatda yozing 👉' : undefined, inGroup);
          return send(c, privateId, `№${r.id} · <b>${esc(r.model)}</b>\nNarxni yozing (so‘mda), masalan: <code>1 250 000</code>`);
        }
        await setState(db, privateId, 'decline_reason', { id: r.id });
        await answer(inGroup ? 'Rad etish sababini bot bilan shaxsiy chatda yozing 👉' : undefined, inGroup);
        return send(c, privateId, `🚫 №${r.id} · <b>${esc(r.model)}</b>\nNima sababdan rad etyapsiz? Qisqacha yozing — sabab kanaldagi post izohiga tushadi.`,
          inline([[btn('↩️ Bekor qilish', 'x')]]));
      }
      case 'ob': { // «📍 Boshqa filialda bor» (izohlar ulanmagan bo'lsa): filial nomi shaxsiy chatda so'raladi
        const r = await getRequest(db, arg);
        if (!r) throw new HttpError(404, 'So‘rov topilmadi');
        if (user.role !== 'cm' || r.manager_id !== user.id) throw new HttpError(403, 'Bu so‘rov sizga tegishli emas');
        if (r.status !== 'new') throw new HttpError(409, `Holat: «${STATUS_TEXT[r.status]}»`);
        await setState(db, privateId, 'branch_name', { id: r.id });
        await answer(inGroup ? 'Filial nomini bot bilan shaxsiy chatda yozing 👉' : undefined, inGroup);
        return send(c, privateId, `📍 №${r.id} · <b>${esc(r.model)}</b>\nMahsulot qaysi filialda bor? Filial nomini yozing (masalan: <i>F3</i>).`,
          inline([[btn('↩️ Bekor qilish', 'x')]]));
      }
      case 'a': {
        const r = await requestAction(c, user, arg, 'accept');
        await answer('Qabul qilindi ✋ Sotuvchiga xabar berildi');
        if (!inGroup) return edit(c, chatId, messageId, card(view(r, user), user), inline(cardButtons(view(r, user), user)));
        return;
      }
      case 'pc': {
        const st = await getState(db, privateId);
        if (st.state !== 'price_comment') return answer('Bu bosqich tugagan');
        await answer();
        return submitPrice(c, privateId, user, { ...st.data, comment: '' });
      }
      case 'bc': { // menejer: sotib olishni tasdiqlash — sotuvchiga «sotib olinmoqda»
        const r = await requestAction(c, user, arg, 'confirm');
        await answer('Tasdiqlandi ✅ Sotuvchiga xabar berildi');
        // Izohdagi «Tasdiqlash» tugmasi olinadi; kanal postining tugmalarini esa holat o'zi yangilaydi («📦 Sotib olindi»)
        if (inGroup) return String(chatId) !== String(r.tg_channel_id) ? dropKeyboard(c, chatId, messageId) : undefined;
        return edit(c, chatId, messageId, card(view(r, user), user), inline(cardButtons(view(r, user), user)));
      }

      // --- sotuvchi: sotib olish / rad etish; menejer: sotib olindi ---
      case 'b': case 'd': {
        const action = { b: 'buy', d: 'purchased' }[cmd];
        const r = await requestAction(c, user, arg, action);
        await answer({ buy: 'Menejerga yuborildi ✅', purchased: 'Sotuvchiga xabar berildi ✅' }[action]);
        if (inGroup) return String(chatId) !== String(r.tg_channel_id) ? dropKeyboard(c, chatId, messageId) : undefined;
        return edit(c, chatId, messageId, card(view(r, user), user), inline(cardButtons(view(r, user), user)));
      }
      case 'r': { // «Mijoz otkaz qildi»: sababni tanlash
        const r = await getRequest(db, arg);
        if (!r || r.seller_id !== user.id) throw new HttpError(403, 'Bu so‘rov sizga tegishli emas');
        if (!['new', 'priced'].includes(r.status)) throw new HttpError(409, `Holat: «${STATUS_TEXT[r.status]}»`);
        await answer();
        return tg(c, 'editMessageReplyMarkup', { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [
          ...REFUSE_REASONS.map((x, i) => [btn(x, `rr:${arg}:${i}`)]),
          [btn('✍️ Boshqa sabab', `rx:${arg}`), btn('↩️ Orqaga', `bk:${arg}`)],
        ] } });
      }
      case 'rr': {
        const reason = REFUSE_REASONS[Number(arg2)];
        if (!reason) return answer();
        const r = await requestAction(c, user, arg, 'reject', { reason });
        await answer('So‘rov yopildi');
        if (inGroup) return dropKeyboard(c, chatId, messageId);
        return edit(c, chatId, messageId, card(view(r, user), user), inline(cardButtons(view(r, user), user)));
      }
      case 'rx': {
        const r = await getRequest(db, arg);
        if (!r || r.seller_id !== user.id) throw new HttpError(403, 'Bu so‘rov sizga tegishli emas');
        await answer();
        if (inGroup && hasThread(r)) {
          return askInThread(c, r, privateId, 'g_refuse', `✍️ ${await mention(db, user.id, user.name)}, mijoz nima sababdan otkaz qildi? Shu izohga javob qilib yozing.`, { kb: messageId });
        }
        await setState(db, privateId, 'refuse_reason', { id: Number(arg) });
        return send(c, privateId, `№${Number(arg)}: mijoz nima sababdan otkaz qildi? Qisqacha yozing.`, inline([[btn('↩️ Bekor qilish', 'x')]]));
      }
      case 'bk': {
        const r = await getRequest(db, arg);
        await answer();
        const rows = inGroup ? (r?.status === 'priced' ? sellerThreadButtons(r) : []) : cardButtons(view(r, user), user);
        return tg(c, 'editMessageReplyMarkup', { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: rows } });
      }
      case 'u': { // «Qoniqmadim»
        const r = await getRequest(db, arg);
        if (!r || r.seller_id !== user.id) throw new HttpError(403, 'Bu so‘rov sizga tegishli emas');
        if (r.status !== 'priced') throw new HttpError(409, `Holat: «${STATUS_TEXT[r.status]}»`);
        await answer();
        if (inGroup && hasThread(r)) {
          return askInThread(c, r, privateId, 'g_reopen', `🔁 ${await mention(db, user.id, user.name)}, nima qoniqtirmadi? Shu izohga javob qilib yozing yoki tugmani bosing.`,
            { kb: messageId }, inline([[btn('⏭ Izohsiz yuborish', `un:${r.id}`)]]));
        }
        await setState(db, privateId, 'reopen_note', { id: r.id });
        return send(c, privateId, `№${r.id} · <b>${esc(r.model)}</b>\nNima qoniqtirmadi? Masalan: <i>narx qimmat, boshqa hamkor kerak, tezroq kerak</i>.\nSo‘rov menejerga qaytadi.`,
          inline([[btn('⏭ Izohsiz qaytarish', `un:${r.id}`)]]));
      }
      case 'un': {
        const st = await getState(db, privateId);
        if (st.state !== 'reopen_note' && st.state !== 'g_reopen') return answer('Bu bosqich tugagan');
        await answer();
        if (st.state === 'g_reopen') {
          await clearState(db, privateId);
          await dropKeyboard(c, chatId, messageId);
          await dropKeyboard(c, st.data.g, st.data.kb);
          await requestAction(c, user, st.data.id, 'reopen', { note: '' });
          return;
        }
        return doReopen(c, privateId, user, st.data.id, '');
      }
      case 'wm': { // sotuvchi: «Menejerga yozish» — xabar post izohida yoziladi (botda emas)
        const r = await getRequest(db, arg);
        if (!r || r.seller_id !== user.id) throw new HttpError(403, 'Bu so‘rov sizga tegishli emas');
        if (!OPEN.includes(r.status)) throw new HttpError(409, 'So‘rov yopilgan');
        if (!hasThread(r)) { // izohlar ulanmagan — eski usul: bot orqali
          await setState(db, privateId, 'chat_to', { id: r.id });
          await answer();
          return send(c, privateId, `💬 №${r.id} · <b>${esc(r.model)}</b>\nMenejerga xabaringizni yozing (matn, rasm yoki ovozli xabar).`, inline([[btn('↩️ Bekor qilish', 'x')]]));
        }
        return sellerNote(c, q, r, user, privateId, inGroup, answer);
      }
      case 'w': { // muhokama: sotuvchi ↔ menejer (izohlar ulanmagan bo'lsa — bot orqali)
        const r = await getRequest(db, arg);
        if (!r || (r.seller_id !== user.id && r.manager_id !== user.id)) throw new HttpError(403, 'Bu so‘rov sizga tegishli emas');
        if (!OPEN.includes(r.status)) throw new HttpError(409, 'So‘rov yopilgan');
        if (hasThread(r)) {
          if (r.seller_id === user.id) return sellerNote(c, q, r, user, privateId, inGroup, answer);
          await answer();
          return send(c, privateId, `💬 №${r.id} bo‘yicha yozishmalar kanaldagi post izohlarida.`, inline([[{ text: '💬 Izohni ochish', url: groupLink(r, r.tg_thread_id) }]]));
        }
        await setState(db, privateId, 'chat_to', { id: r.id });
        await answer();
        return send(c, privateId, `💬 №${r.id} · <b>${esc(r.model)}</b>\n${user.role === 'seller' ? 'Menejerga' : 'Sotuvchiga'} xabaringizni yozing (matn, rasm yoki ovozli xabar).`,
          inline([[btn('↩️ Bekor qilish', 'x')]]));
      }

      // --- admin ---
      case 'st': case 'rt': case 'br': {
        if (user.role !== 'admin') throw new HttpError(403, 'Faqat admin uchun');
        await answer();
        const period = ['today', '7', '30', 'all'].includes(arg) ? arg : 'today';
        return { st: sendDashboard, rt: sendRating, br: sendBranches }[cmd](c, chatId, period, messageId);
      }
      case 'pw': {
        if (user.role !== 'admin') throw new HttpError(403, 'Faqat admin uchun');
        const t = await one(db, 'SELECT id, name FROM users WHERE id = ?', Number(arg));
        if (!t) throw new HttpError(404, 'Xodim topilmadi');
        await answer();
        return send(c, chatId, `<b>${esc(t.name)}</b> uchun yangi parol yaratilsinmi?\nEski parol va barcha kirishlari (sayt, Telegram) yopiladi.`,
          inline([[btn('🔑 Ha, yangi parol', `pwok:${t.id}`), btn('✖️ Yo‘q', 'x')]]));
      }
      case 'pwok': {
        if (user.role !== 'admin') throw new HttpError(403, 'Faqat admin uchun');
        const { password, user: t } = await setUserPassword(c, user, arg);
        await answer('Tayyor');
        return edit(c, chatId, messageId, `✅ <b>${esc(t.name)}</b>\nLogin: <code>${esc(t.login)}</code>\nYangi parol: <code>${esc(password)}</code>\n\nParol faqat hozir ko‘rsatiladi — xodimga yetkazing.`);
      }
      case 'add':
        if (user.role !== 'admin') throw new HttpError(403, 'Faqat admin uchun');
        await setState(db, chatId, 'add_name');
        await answer();
        return send(c, chatId, 'Yangi xodimning <b>ism-familiyasini</b> yozing:');
      case 'ar': {
        if (user.role !== 'admin') throw new HttpError(403, 'Faqat admin uchun');
        const st = await getState(db, chatId);
        if (st.state !== 'add_role') return answer('Bu bosqich tugagan');
        await answer();
        if (arg === 'seller') {
          await setState(db, chatId, 'add_branch', { ...st.data, role: 'seller' });
          return send(c, chatId, 'Filialini yozing (masalan: <code>F2</code>):');
        }
        return finishAddUser(c, chatId, { ...st.data, role: arg });
      }
      case 'ca': {
        if (user.role !== 'admin') throw new HttpError(403, 'Faqat admin uchun');
        const cat = await one(db, 'SELECT c.id, c.name, c.manager_id, u.name AS manager_name FROM categories c JOIN users u ON u.id = c.manager_id WHERE c.id = ?', Number(arg));
        if (!cat) throw new HttpError(404, 'Kategoriya topilmadi');
        const mgrs = await all(db, "SELECT id, name FROM users WHERE role = 'cm' AND active = 1 ORDER BY name");
        await answer();
        await clearState(db, chatId);
        return edit(c, chatId, messageId, `<b>${esc(cat.name)}</b>\nHozirgi menejer: ${esc(cat.manager_name)}\n\nYangi mas’ul menejerni tanlang:`,
          inline(mgrs.map((m) => [btn(`${m.id === cat.manager_id ? '✓ ' : ''}${m.name.split(' ').slice(0, 2).join(' ')}`, `cm:${cat.id}:${m.id}`)])));
      }
      case 'cm': {
        if (user.role !== 'admin') throw new HttpError(403, 'Faqat admin uchun');
        const res = await saveCategory(c, arg, { manager_id: arg2 });
        await answer('Saqlandi ✅');
        const cat = await one(db, 'SELECT name FROM categories WHERE id = ?', Number(res.id));
        return edit(c, chatId, messageId, `✅ <b>${esc(cat.name)}</b> endi <b>${esc(res.manager.name)}</b> ga biriktirildi.\nYangi so‘rovlar unga boradi.`);
      }
      case 'chb':
        if (user.role !== 'admin') throw new HttpError(403, 'Faqat admin uchun');
        await setState(db, chatId, 'bind_channel');
        await answer();
        return send(c, chatId, 'Kanaldan istalgan postni shu yerga <b>forward</b> qiling (yoki kanal @username ini yozing).', inline([[btn('↩️ Bekor qilish', 'x')]]));
      case 'chu': {
        if (user.role !== 'admin') throw new HttpError(403, 'Faqat admin uchun');
        const rows = await all(db, `SELECT k.chat_id, k.title, u.name FROM km_channels k LEFT JOIN users u ON u.id = k.user_id WHERE k.disabled = 0`);
        await answer();
        if (!rows.length) return send(c, chatId, 'Ulangan kanal yo‘q.');
        return send(c, chatId, 'Qaysi kanalni uzasiz? Uzilgan kanal avtomatik qayta ulanmaydi (faqat «➕ Kanal qo‘shish» orqali).',
          inline([...rows.map((r) => [btn(`${r.title || r.chat_id}${r.name ? ` — ${r.name.split(' ')[0]}` : ' — umumiy'}`, `chx:${r.chat_id}`)]), [btn('↩️ Bekor qilish', 'x')]]));
      }
      case 'chx': {
        if (user.role !== 'admin') throw new HttpError(403, 'Faqat admin uchun');
        await run(db, "UPDATE km_channels SET disabled = 1, updated_at = datetime('now','+5 hours') WHERE chat_id = ?", arg);
        const moved = await resyncChannels(c);
        await answer('Uzildi');
        return edit(c, chatId, messageId, `Kanal uzildi.${moved ? ` ${moved} ta ochiq so‘rov umumiy kanalga ko‘chirildi.` : ''}`);
      }
      case 'chm': {
        if (user.role !== 'admin') throw new HttpError(403, 'Faqat admin uchun');
        const st = await getState(db, chatId);
        if (st.state !== 'bind_pick') return answer('Bu bosqich tugagan');
        const res = await connectChannel(c, st.data.chat, Number(arg) || null);
        await clearState(db, chatId);
        await answer();
        return edit(c, chatId, messageId, res.error || res.html);
      }
      case 'x':
        await clearState(db, privateId);
        await answer('Bekor qilindi');
        return edit(c, chatId, messageId, 'Bekor qilindi.');
    }
    return answer();
  } catch (err) {
    if (err instanceof HttpError) return answer(err.message, true);
    throw err;
  }
}

// ---------- Botni ulash (admin API dan) ----------
const ALLOWED_UPDATES = ['message', 'callback_query', 'channel_post', 'my_chat_member'];
export async function setupTelegram(c, origin) {
  if (!c.env.TG_BOT_TOKEN) throw new HttpError(400, 'TG_BOT_TOKEN o‘rnatilmagan (wrangler secret put TG_BOT_TOKEN)');
  if (!c.env.TG_WEBHOOK_SECRET) throw new HttpError(400, 'TG_WEBHOOK_SECRET o‘rnatilmagan');
  const me = await tg(c, 'getMe', {});
  if (!me?.ok) throw new HttpError(400, `Bot tokeni noto‘g‘ri: ${me?.description || 'javob yo‘q'}`);
  const hook = await tg(c, 'setWebhook', {
    url: `${origin}/telegram/webhook`, secret_token: c.env.TG_WEBHOOK_SECRET,
    allowed_updates: ALLOWED_UPDATES, drop_pending_updates: true,
  });
  await tg(c, 'setMyCommands', { commands: [
    { command: 'start', description: 'Kirish / asosiy menyu' },
    { command: 'menu', description: 'Asosiy menyu' },
    { command: 'cancel', description: 'Joriy amalni bekor qilish' },
  ] });
  await tg(c, 'setMyDescription', { description: 'BARAKA KM — kategoriya menejerlari va sotuvchi maslahatchilar uchun so‘rovlar tizimi. Kirish uchun /start ni bosing.' });
  return { bot: me.result.username, webhook: hook?.ok === true, description: hook?.description };
}

// Har 10 daqiqada (cron): Telegram webhook holatini tekshirish. Webhook o'chib qolgan yoki boshqa manzilga
// o'tib qolgan bo'lsa, qayta o'rnatiladi (kutib turgan xabarlar saqlanadi). Natija settings.tg_health ga yoziladi.
export async function telegramHealth(c) {
  if (!c.env.TG_BOT_TOKEN || !c.env.TG_WEBHOOK_SECRET || !c.env.PUBLIC_ORIGIN) return;
  if (await botOff(c)) return; // bot o'chiq — tekshirmaymiz
  const want = `${c.env.PUBLIC_ORIGIN}/telegram/webhook`;
  const info = await tg(c, 'getWebhookInfo', {});
  const me = await tg(c, 'getMe', {});
  const r = info?.result || {};
  let fixed = null;
  // Manzil boshqa bo'lsa yoki kerakli update turlari (kanal posti) yoqilmagan bo'lsa — qayta o'rnatiladi
  const missing = ALLOWED_UPDATES.some((u) => !(r.allowed_updates || ['message', 'callback_query']).includes(u));
  if (info?.ok && (r.url !== want || missing)) {
    const hook = await tg(c, 'setWebhook', { url: want, secret_token: c.env.TG_WEBHOOK_SECRET,
      allowed_updates: ALLOWED_UPDATES });
    fixed = { from: r.url || '', ok: hook?.ok === true, description: hook?.description || null };
  }
  const health = { at: new Date().toISOString(), bot: me?.result ? `@${me.result.username} (${me.result.id})` : null, ok: !!info?.ok, error: info?.ok ? null : (info?.description || 'javob yo‘q'),
    url: r.url || '', pending: r.pending_update_count, last_error: r.last_error_message || null,
    last_error_at: r.last_error_date ? new Date(r.last_error_date * 1000).toISOString() : null, fixed };
  console.log(JSON.stringify({ msg: 'telegram health', ...health }));
  await run(c.db, `INSERT INTO settings (key, value) VALUES ('tg_health', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    JSON.stringify(health));
  await rematchChannels(c);
  if (fixed) await run(c.db, `INSERT INTO settings (key, value) VALUES ('tg_webhook_fixed', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    JSON.stringify({ at: health.at, ...fixed }));
}

// Admin: webhook holati (oxirgi xato, kutib turgan update'lar) — nosozlikni topish uchun
export async function telegramStatus(c) {
  const info = await tg(c, 'getWebhookInfo', {}, true);
  const r = info?.result || {};
  return { ok: !!info?.ok, url: r.url, pending: r.pending_update_count, last_error: r.last_error_message || null,
    last_error_at: r.last_error_date ? new Date(r.last_error_date * 1000).toISOString() : null, allowed_updates: r.allowed_updates };
}
