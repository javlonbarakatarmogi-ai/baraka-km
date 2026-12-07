// KM — Telegram bot. Saytdagi barcha amallar shu yerda ham bor:
//   sotuvchi: yangi so'rov, javoblarni ko'rish, sotib olish / rad etish
//   menejer:  narx va hamkor yozish, "Sotib olindi"
//   admin:    dashbord (vaqtlar bilan), so'nggi so'rovlar, xodimlar (qo'shish, parol), kategoriyalar
// Qoidalar sayt bilan bir xil (worker.js dagi umumiy funksiyalar ishlatiladi).
// Vaqt ma'lumotlari faqat adminga ko'rsatiladi.
//
// Sozlash: Cloudflare secret'lari TG_BOT_TOKEN va TG_WEBHOOK_SECRET, keyin admin
// POST /api/admin/telegram/setup ni chaqiradi (webhook va buyruqlar menyusi o'rnatiladi).

import {
  HttpError, all, one, run, text, getRequest, forUser, stats, adminRequests, adminUsers, myRequests,
  STATUS_TEXT, fmtMoney, verifyCredentials, createRequest, requestAction, createUser, setUserPassword, saveCategory,
} from './worker.js';

// ---------- Telegram API ----------
async function tg(c, method, payload) {
  const token = c.env.TG_BOT_TOKEN;
  if (!token) return null;
  const base = c.env.TG_API_BASE || 'https://api.telegram.org';
  try {
    const res = await fetch(`${base}/bot${token}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!data.ok && !/message is not modified/.test(data.description || '')) {
      console.error(JSON.stringify({ msg: 'telegram error', method, description: data.description }));
    }
    return data;
  } catch (err) {
    console.error(JSON.stringify({ msg: 'telegram fetch error', method, error: String(err) }));
    return null;
  }
}

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const send = (c, chatId, html, extra = {}) =>
  tg(c, 'sendMessage', { chat_id: chatId, text: html, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });
const edit = (c, chatId, messageId, html, extra = {}) =>
  tg(c, 'editMessageText', { chat_id: chatId, message_id: messageId, text: html, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });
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
  admin: [['📊 Dashbord', '🧾 So‘nggi so‘rovlar'], ['👥 Xodimlar', '🏷 Kategoriyalar'], ['🚪 Chiqish']],
};
// Ro'yxat tugmalari → qaysi holatlar (saytdagi varaqlar bilan bir xil)
const LISTS = {
  seller: { '📩 Javob keldi': ['priced'], '⏳ Kutilmoqda': ['new', 'buy'], '🗂 Arxiv': ['done', 'rejected'] },
  cm: { '💰 Narx berish kerak': ['new'], '🛒 Sotib olish kerak': ['buy'], '⏳ Sotuvchi javobi': ['priced'], '🗂 Arxiv': ['done', 'rejected'] },
};
const ROLE_TEXT = { seller: 'Sotuvchi maslahatchi', cm: 'Kategoriya menejeri', admin: 'Bosh admin' };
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
  lines.push(`Holat: <b>${STATUS_TEXT[r.status]}</b>`);
  if (r.price) lines.push(`💵 Narx: <b>${fmtMoney(r.price)} so‘m</b> · Hamkor: ${esc(r.partner)}`);
  if (r.cm_comment) lines.push(`Izoh: ${esc(r.cm_comment)}`);
  // Vaqtlar faqat adminga (forUser boshqalardan bu maydonlarni olib tashlagan)
  if (user.role === 'admin') {
    lines.push(`🕒 Yuborildi: ${esc(r.created_at)}`);
    if (r.priced_at) lines.push(`   Narx berildi: ${dur(r.answer_min)} o‘tib`);
    if (r.decided_at) lines.push(`   Sotuvchi qarori: ${dur(r.decide_min)} o‘tib`);
    if (r.purchased_at) lines.push(`   Sotib olindi: ${dur(r.deliver_min)} o‘tib`);
  }
  return lines.join('\n');
}

function cardButtons(r, user) {
  if (user.role === 'cm' && r.manager_id === user.id) {
    if (r.status === 'new') return [[btn('💰 Narx berish', `p:${r.id}`)]];
    if (r.status === 'buy') return [[btn('📦 Sotib olindi', `d:${r.id}`)]];
  }
  if (user.role === 'seller' && r.seller_id === user.id && r.status === 'priced') {
    return [[btn('✅ Sotib olish', `b:${r.id}`), btn('❌ Rad etish', `r:${r.id}`)]];
  }
  return [];
}

const sendCard = (c, chatId, r, user, prefix = '') =>
  send(c, chatId, (prefix ? prefix + '\n\n' : '') + card(r, user), inline(cardButtons(r, user)));

// ---------- Bildirishnoma (worker.js notifyFor dan chaqiriladi) ----------
export async function telegramNotify(c, userId, r, action, title) {
  if (!c.env.TG_BOT_TOKEN) return;
  const chats = await all(c.db, 'SELECT l.chat_id, u.* FROM tg_links l JOIN users u ON u.id = l.user_id WHERE l.user_id = ? AND u.active = 1', userId);
  for (const row of chats) {
    const user = { ...row, id: row.user_id ?? userId };
    const view = forUser(r, user);
    c.ctx.waitUntil(sendCard(c, row.chat_id, view, user, `🔔 <b>${esc(title)}</b>`));
  }
}

// ---------- Webhook ----------
export async function handleTelegram(c) {
  const secret = c.env.TG_WEBHOOK_SECRET;
  const got = c.request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
  const enc = new TextEncoder();
  const a = enc.encode(got), b = enc.encode(secret || '');
  if (!secret || a.byteLength !== b.byteLength || !crypto.subtle.timingSafeEqual(a, b)) {
    return new Response('forbidden', { status: 403 });
  }
  let update;
  try { update = await c.request.json(); } catch { return new Response('ok'); }
  try {
    if (update.message) await onMessage(c, update.message);
    else if (update.callback_query) await onCallback(c, update.callback_query);
  } catch (err) {
    // Telegramga doim 200 qaytaramiz, aks holda u xabarni qayta-qayta yuboradi
    console.error(JSON.stringify({ msg: 'bot error', error: String(err?.stack || err) }));
  }
  return new Response('ok');
}

async function showMenu(c, chatId, user, intro) {
  await send(c, chatId, intro || `Asosiy menyu · ${esc(user.name)} (${ROLE_TEXT[user.role]})`, keyboard(user.role));
}

async function onMessage(c, msg) {
  if (msg.chat?.type !== 'private') return;
  const db = c.db;
  const chatId = msg.chat.id;
  const t = (msg.text || '').trim();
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
        return showMenu(c, chatId, u, `✅ Xush kelibsiz, <b>${esc(u.name)}</b>!\nRol: ${ROLE_TEXT[u.role]}${u.branch ? ` · ${esc(u.branch)}` : ''}\n\nBildirishnomalar endi shu yerga ham keladi.`);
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
      return confirmNew(c, chatId, { ...st.data, details: t.slice(0, 1000) });
    case 'price_amount': {
      const price = Math.round(Number(t.replace(/[^\d]/g, '')));
      if (!price) return send(c, chatId, 'Narxni raqam bilan yozing, masalan: <code>1 250 000</code>');
      await setState(db, chatId, 'price_partner', { ...st.data, price });
      return send(c, chatId, `Narx: <b>${fmtMoney(price)} so‘m</b>.\nEndi <b>hamkor</b> (yetkazib beruvchi) nomini yozing.`);
    }
    case 'price_partner': {
      if (!t) return send(c, chatId, 'Hamkor nomini yozing.');
      await setState(db, chatId, 'price_comment', { ...st.data, partner: t.slice(0, 200) });
      return send(c, chatId, 'Izoh yozing (yetkazish muddati, kafolat va h.k.) yoki tugmani bosing.',
        inline([[btn('⏭ Izohsiz yuborish', 'pc:skip')]]));
    }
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
    return send(c, chatId, 'Kategoriyani topish uchun bir so‘z yozing.\nMasalan: <i>televizor</i>, <i>smartfon</i>, <i>g‘isht</i>, <i>matras</i>');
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
    if (t === '🏷 Kategoriyalar') {
      await setState(db, chatId, 'cat_search');
      return send(c, chatId, 'Qaysi kategoriyaning menejerini o‘zgartirasiz? Bir so‘z yozing (masalan: <i>televizor</i>).');
    }
  }
  return showMenu(c, chatId, user);
}

// ---------- Sotuvchi: yangi so'rov ----------
const norm = (s) => String(s).toLowerCase().replace(/[ʻʼ'‘’`]/g, '').replace(/\s+/g, ' ').trim();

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
  return send(c, chatId, lines.join('\n'), inline([[btn('✅ Yuborish', 'nc_ok'), btn('✖️ Bekor qilish', 'nc_no')]]));
}

// ---------- Menejer: narx berish ----------
async function submitPrice(c, chatId, user, data) {
  await clearState(c.db, chatId);
  try {
    const r = await requestAction(c, user, data.id, 'price', data);
    return sendCard(c, chatId, r, user, '✅ Javob sotuvchiga yuborildi.');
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
    `📊 <b>Dashbord</b> · ${{ today: 'bugun', 7: '7 kun', 30: '30 kun', all: 'hammasi' }[period]}`,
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
  const kb = inline([[btn('Bugun', 'st:today'), btn('7 kun', 'st:7'), btn('30 kun', 'st:30'), btn('Hammasi', 'st:all')]]);
  return messageId ? edit(c, chatId, messageId, lines.join('\n'), kb) : send(c, chatId, lines.join('\n'), kb);
}

async function sendStaff(c, chatId) {
  const users = await adminUsers(c.db);
  const links = await all(c.db, 'SELECT DISTINCT user_id FROM tg_links');
  const linked = new Set(links.map((l) => l.user_id));
  const lines = ['👥 <b>Xodimlar</b> (🔑 — paroli bor, ✈️ — Telegramga ulangan, 🚫 — faol emas)'];
  const rows = [];
  for (const u of users) {
    lines.push(`${u.active ? '' : '🚫 '}<b>${esc(u.name.split(' ').slice(0, 2).join(' '))}</b> — ${ROLE_TEXT[u.role]}${u.branch ? ` ${esc(u.branch)}` : ''} · <code>${esc(u.login)}</code> ${u.has_password ? '🔑' : ''}${linked.has(u.id) ? '✈️' : ''}`);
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
    return send(c, chatId, `✅ Xodim qo‘shildi: <b>${esc(u.name)}</b> (${ROLE_TEXT[u.role]}${u.branch ? `, ${esc(u.branch)}` : ''})\nLogin: <code>${esc(u.login)}</code>\nParol: <code>${esc(password)}</code>\n\nParol faqat hozir ko‘rsatiladi — xodimga yetkazing.`);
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
  const user = await linkedUser(db, chatId);
  if (!user) { await answer('Avval /start orqali kiring', true); return; }

  const [cmd, arg, arg2] = data.split(':');
  try {
    switch (cmd) {
      // --- sotuvchi: yangi so'rov ---
      case 'nc': {
        if (user.role !== 'seller') throw new HttpError(403, 'Faqat sotuvchi uchun');
        const cat = await one(db, 'SELECT c.id, c.name, u.name AS manager_name FROM categories c JOIN users u ON u.id = c.manager_id WHERE c.id = ?', Number(arg));
        if (!cat) throw new HttpError(404, 'Kategoriya topilmadi');
        await setState(db, chatId, 'new_model', { categoryId: cat.id, catName: cat.name, managerName: cat.manager_name });
        await answer();
        await edit(c, chatId, messageId, `Kategoriya: <b>${esc(cat.name)}</b>\nMas’ul menejer: ${esc(cat.manager_name)}`);
        return send(c, chatId, 'Endi <b>model nomini</b> yozing (masalan: Samsung 55" QLED).');
      }
      case 'nd': {
        const st = await getState(db, chatId);
        if (st.state !== 'new_details') return answer('Bu bosqich tugagan');
        await answer();
        return confirmNew(c, chatId, { ...st.data, details: '' });
      }
      case 'nc_ok': {
        const st = await getState(db, chatId);
        if (st.state !== 'new_confirm') return answer('So‘rov allaqachon yuborilgan yoki bekor qilingan', true);
        await clearState(db, chatId);
        const r = await createRequest(c, user, st.data);
        await answer('Yuborildi ✅');
        await edit(c, chatId, messageId, `✅ <b>So‘rov №${r.id} yuborildi.</b>\n${esc(r.model)} — ${esc(r.manager_name)} narx yozadi. Javob kelganda shu yerga xabar keladi.`);
        return;
      }
      case 'nc_no': {
        await clearState(db, chatId);
        await answer('Bekor qilindi');
        return edit(c, chatId, messageId, 'So‘rov bekor qilindi.');
      }

      // --- menejer: narx berish ---
      case 'p': {
        const r = await getRequest(db, arg);
        if (!r) throw new HttpError(404, 'So‘rov topilmadi');
        if (user.role !== 'cm' || r.manager_id !== user.id) throw new HttpError(403, 'Bu so‘rov sizga tegishli emas');
        if (r.status !== 'new') throw new HttpError(409, `Holat: «${STATUS_TEXT[r.status]}»`);
        await setState(db, chatId, 'price_amount', { id: r.id });
        await answer();
        return send(c, chatId, `№${r.id} · <b>${esc(r.model)}</b>\nNarxni yozing (so‘mda), masalan: <code>1 250 000</code>`);
      }
      case 'pc': {
        const st = await getState(db, chatId);
        if (st.state !== 'price_comment') return answer('Bu bosqich tugagan');
        await answer();
        return submitPrice(c, chatId, user, { ...st.data, comment: '' });
      }

      // --- sotuvchi: sotib olish / rad etish; menejer: sotib olindi ---
      case 'b': case 'rd': case 'd': {
        const action = { b: 'buy', rd: 'reject', d: 'purchased' }[cmd];
        const r = await requestAction(c, user, arg, action);
        await answer({ buy: 'Menejerga yuborildi ✅', reject: 'Rad etildi', purchased: 'Sotuvchiga xabar berildi ✅' }[action]);
        return edit(c, chatId, messageId, card(r, user), inline(cardButtons(r, user)));
      }
      case 'r': { // rad etishdan oldin tasdiq
        await answer();
        return tg(c, 'editMessageReplyMarkup', { chat_id: chatId, message_id: messageId,
          reply_markup: { inline_keyboard: [[btn('❌ Ha, rad etaman', `rd:${arg}`), btn('↩️ Yo‘q', `bk:${arg}`)]] } });
      }
      case 'bk': {
        const r = forUser(await getRequest(db, arg), user);
        await answer();
        return tg(c, 'editMessageReplyMarkup', { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: cardButtons(r, user) } });
      }

      // --- admin ---
      case 'st':
        if (user.role !== 'admin') throw new HttpError(403, 'Faqat admin uchun');
        await answer();
        return sendDashboard(c, chatId, ['today', '7', '30', 'all'].includes(arg) ? arg : 'today', messageId);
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
      case 'x':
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
export async function setupTelegram(c, origin) {
  if (!c.env.TG_BOT_TOKEN) throw new HttpError(400, 'TG_BOT_TOKEN o‘rnatilmagan (wrangler secret put TG_BOT_TOKEN)');
  if (!c.env.TG_WEBHOOK_SECRET) throw new HttpError(400, 'TG_WEBHOOK_SECRET o‘rnatilmagan');
  const me = await tg(c, 'getMe', {});
  if (!me?.ok) throw new HttpError(400, `Bot tokeni noto‘g‘ri: ${me?.description || 'javob yo‘q'}`);
  const hook = await tg(c, 'setWebhook', {
    url: `${origin}/telegram/webhook`, secret_token: c.env.TG_WEBHOOK_SECRET,
    allowed_updates: ['message', 'callback_query'], drop_pending_updates: true,
  });
  await tg(c, 'setMyCommands', { commands: [
    { command: 'start', description: 'Kirish / asosiy menyu' },
    { command: 'menu', description: 'Asosiy menyu' },
    { command: 'cancel', description: 'Joriy amalni bekor qilish' },
  ] });
  await tg(c, 'setMyDescription', { description: 'BARAKA KM — kategoriya menejerlari va sotuvchi maslahatchilar uchun so‘rovlar tizimi. Kirish uchun /start ni bosing.' });
  return { bot: me.result.username, webhook: hook?.ok === true, description: hook?.description };
}

// Admin: webhook holati (oxirgi xato, kutib turgan update'lar) — nosozlikni topish uchun
export async function telegramStatus(c) {
  const info = await tg(c, 'getWebhookInfo', {});
  const r = info?.result || {};
  return { ok: !!info?.ok, url: r.url, pending: r.pending_update_count, last_error: r.last_error_message || null,
    last_error_at: r.last_error_date ? new Date(r.last_error_date * 1000).toISOString() : null, allowed_updates: r.allowed_updates };
}
