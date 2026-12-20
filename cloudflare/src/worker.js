// KM — Cloudflare Workers versiyasi (server.js bilan bir xil API).
// Sayt fayllarini (public/) Cloudflare o'zi beradi; bu Worker faqat /api/* so'rovlarini bajaradi.
// Ma'lumotlar: D1 (SQLite). Vaqt Toshkent bo'yicha: UTC+5.
//
// MUHIM: vaqt ma'lumotlari (qachon yuborildi, necha daqiqada javob berildi) faqat adminga beriladi.

import { serveStatic } from './static.js';
import { etaArrival } from '../../public/eta.js';
import { handleTelegram, telegramNotify, telegramPing, telegramGroupSync, setupTelegram, telegramStatus, telegramHealth, botOff } from './bot.js';

const NOW = "datetime('now','+5 hours')";
const SESSION_DAYS = 30;
const PBKDF2_ITER = 20000; // bepul rejada CPU vaqti cheklangan — kirish tez bo'lishi uchun

// ---------- Yordamchilar: baza ----------
const all = async (db, sql, ...a) => (await db.prepare(sql).bind(...a).all()).results;
const one = (db, sql, ...a) => db.prepare(sql).bind(...a).first();
const run = (db, sql, ...a) => db.prepare(sql).bind(...a).run();

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const text = (v, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// ---------- Kriptografiya (Web Crypto) ----------
const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (s) => Uint8Array.from(s.match(/../g) || [], (h) => parseInt(h, 16));
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));

async function pbkdf2(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256));
}
// Saqlash formati: pbkdf2$<takror>$<tuz>$<hash>
async function hashPassword(password) {
  const salt = randomBytes(16);
  return `pbkdf2$${PBKDF2_ITER}$${hex(salt)}$${hex(await pbkdf2(password, salt, PBKDF2_ITER))}`;
}
async function checkPassword(password, stored) {
  const parts = (stored || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const a = await pbkdf2(password, fromHex(parts[2]), Number(parts[1]));
  const b = fromHex(parts[3]);
  return a.byteLength === b.byteLength && crypto.subtle.timingSafeEqual(a, b);
}
// Oson o'qiladigan parol (chalkash harflarsiz: 0/O, 1/l yo'q)
function generatePassword(len = 8) {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from(randomBytes(len), (b) => abc[b % abc.length]).join('');
}
const tokenHash = async (t) => hex(await crypto.subtle.digest('SHA-256', enc.encode(t)));

// Ismdan login yasash: "Raximova Mukammalxon ..." → "raximova"
async function makeLogin(db, name) {
  const base = name.split(/\s+/)[0].toLowerCase().replace(/[^a-z0-9]/g, '') || 'xodim';
  let login = base;
  for (let i = 2; await one(db, 'SELECT 1 FROM users WHERE login = ?', login); i++) login = base + i;
  return login;
}

// ---------- So'rovlar ----------
const STATUS_TEXT = {
  new: 'Narx kutilmoqda',
  priced: 'Narx berildi',
  buy: 'Sotib olish so‘raldi',
  done: 'Mahsulot keldi',
  rejected: 'Rad etildi',
  branch: 'Boshqa filialda bor',
};
const ROLES = ['seller', 'cm', 'admin'];
// Sotuvchi maslahatchi bilan bir xil huquqli lavozimlar (role = 'seller', users.position)
export const POSITIONS = { contract: 'Shartnoma rasmiylashtiruvchi', agent: 'Sotuv agenti', call: 'Call operatori', branch_call: 'Filial call operatori', supervisor: 'Supervayzer', branch_head: 'Filial rahbari', dept_head: 'Bo‘lim rahbari' };

// Ikki vaqt orasidagi farq daqiqalarda (SQL ichida)
const MIN = (a, b) => `ROUND((julianday(${b}) - julianday(${a})) * 1440, 1)`;

const REQUEST_SELECT = `
  SELECT r.*, c.name AS category, s.name AS seller_name, m.name AS manager_name,
         ${MIN('r.created_at', 'r.accepted_at')} AS accept_min,
         ${MIN('r.created_at', 'r.priced_at')} AS answer_min,
         ${MIN('r.priced_at', 'r.decided_at')} AS decide_min,
         ${MIN('r.decided_at', 'r.purchased_at')} AS deliver_min,
         (SELECT COUNT(*) FROM request_messages rm WHERE rm.request_id = r.id) AS msg_count,
         EXISTS(SELECT 1 FROM request_photos rp WHERE rp.request_id = r.id) AS has_photo,
         (SELECT COUNT(*) FROM defect_photos dp WHERE dp.request_id = r.id) AS defect_photos
  FROM requests r
  JOIN categories c ON c.id = r.category_id
  JOIN users s ON s.id = r.seller_id
  JOIN users m ON m.id = r.manager_id`;

const TIME_FIELDS = ['delivered_at', 'defect_at', 'defect_closed_at', 'buy_confirmed_at', 'created_at', 'priced_at', 'decided_at', 'purchased_at', 'updated_at', 'accepted_at', 'reopened_at',
  'accept_min', 'answer_min', 'decide_min', 'deliver_min'];
// Sotuvchi va menejerga vaqt ma'lumotlari umuman yuborilmaydi
function forUser(req, user) {
  if (!req || user.role === 'admin') return req;
  const copy = { ...req, accepted: !!req.accepted_at, confirmed: !!req.buy_confirmed_at, // vaqtsiz belgi: menejer ko'rib chiqyapti
    eta_arrive: etaArrival(req.cm_comment, req.priced_at), // faqat kelish kuni (Doska: «N kun qoldi»)
    created_day: req.created_at ? req.created_at.slice(0, 10) : null, // faqat tushgan sana (soatsiz) — Doskadagi sana filtri uchun
    // «Mahsulot keldi» ustuni: mijozga berildi / brak (vaqtsiz belgilar; berilgan kun — 7 kundan keyin yashirish uchun)
    delivered: !!req.delivered_at, delivered_day: req.delivered_at ? req.delivered_at.slice(0, 10) : null,
    defect: !!req.defect_at, defect_closed: !!req.defect_closed_at };
  for (const f of TIME_FIELDS) delete copy[f];
  return copy;
}
const publicUser = (u) => u && { id: u.id, name: u.name, role: u.role, position: u.position || null, branch: u.branch };
const getRequest = (db, id) => one(db, `${REQUEST_SELECT} WHERE r.id = ?`, Number(id));

// ---------- Bildirishnomalar ----------
// Har bir bosqichda qarama-qarshi tomonga xabar boradi. Matnda vaqt yo'q (vaqt faqat adminda).
const fmtMoney = (n) => String(Math.round(Number(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

async function logEvent(c, requestId, userId, action) {
  await run(c.db, 'INSERT INTO events (request_id, user_id, action) VALUES (?, ?, ?)', requestId, userId, action);
  await notifyFor(c, requestId, action);
}

const priceLine = (price, partner) => `${fmtMoney(price)} so‘m${partner ? `, ${partner}` : ''}`;

async function notifyFor(c, requestId, action) {
  const r = await getRequest(c.db, requestId);
  if (!r) return;
  const n = {
    created: [r.manager_id, `Yangi so‘rov №${r.id}`, `${r.model} — ${r.seller_name}, ${r.branch}`],
    priced: [r.seller_id, `Narx keldi: №${r.id}`, `${r.model}: ${priceLine(r.price, r.partner)}${r.cm_comment ? `. ${r.cm_comment}` : ''}`],
    decline_reason: [r.seller_id, `Rad etish sababi: №${r.id}`, `${r.model} — ${r.manager_name}: ${r.reject_reason}`],
    declined: [r.seller_id, `Menejer rad etdi: №${r.id}`, `${r.model} — ${r.manager_name} rad etdi${r.reject_reason ? `. Sabab: ${r.reject_reason}` : ''}`],
    buy: [r.manager_id, `Sotib olish kerak: №${r.id}`, `${r.model} — ${r.branch} uchun buyurtma bering`],
    buy_auto: [r.manager_id, `Sotib olish kerak: №${r.id}`, `${r.model} — ${r.branch} uchun buyurtma bering (avtomatik tasdiqlandi)`],
    branch: [r.seller_id, `Boshqa filialda bor: №${r.id}`, `${r.model} — boshqa filialda bor: ${r.other_branch}. ${r.manager_name}dan so‘rab oling`],
    rejected: [r.manager_id, `Rad etildi: №${r.id}`, `${r.model} — ${r.seller_name} rad etdi${r.reject_reason ? `. Sabab: ${r.reject_reason}` : ''}`],
    reopened: [r.manager_id, `Qayta so‘rov: №${r.id}`,
      `${r.model} — sotuvchi narxdan qoniqmadi (${priceLine(r.prev_price, r.prev_partner)})${r.reopen_note ? `. ${r.reopen_note}` : ''}`],
    accepted: [r.seller_id, `Ko‘rib chiqilmoqda: №${r.id}`, `${r.model} — ${r.manager_name} so‘rovni qabul qildi`],
    confirmed: [r.seller_id, `Sotib olinmoqda: №${r.id}`, `${r.model} — ${r.manager_name} tasdiqladi, mahsulot sotib olish jarayonida`],
    purchased: [r.seller_id, `📦 Mahsulot keldi: №${r.id}`, `${r.model} — mijozga bering yoki brak bo‘lsa belgilang`],
    delivered: [r.manager_id, `✅ Mijozga berildi: №${r.id}`, `${r.model} — ${r.seller_name} mijozga berdi. Jarayon yakunlandi`],
    defect: [r.manager_id, `⚠️ Brak: №${r.id}`, `${r.model} — ${r.seller_name}: ${r.defect_note || ''}`],
    replaced: [r.seller_id, `🔁 Brak almashtiriladi: №${r.id}`, `${r.model} — yangi narx: ${priceLine(r.price, r.partner)}${r.cm_comment ? `, keladi: ${r.cm_comment}` : ''}. Mijoz bilan kelishib, «Sotib olish»ni bosing`],
    defect_closed: [r.seller_id, `Brak yopildi: №${r.id}`, `${r.model} — ${r.manager_name} brakni yopdi (qaytarildi)`],
  }[action];
  const sync = await telegramGroupSync(c, r, action); // menejer kanalidagi post va izohlar
  if (!n) return;
  const [userId, title, body] = n;
  // Menejerga: so'rov uning kanaliga tushgan bo'lsa, bot shaxsiy chatiga takror yuborilmaydi (faqat kanalda).
  // Post izohlari (muhokama) ulangan bo'lsa — hamma ish izohlarda; sotuvchiga botda faqat qisqa eslatma + izohga havola.
  const skipTelegram = sync?.posted && userId === r.manager_id;
  await run(c.db, 'INSERT INTO notifications (user_id, request_id, title, body) VALUES (?, ?, ?, ?)', userId, r.id, title, body);
  await sendPush(c, userId);
  if (sync?.thread) { if (!skipTelegram) await telegramPing(c, userId, title, body, sync.link, r.id, action); }
  else if (!skipTelegram) await telegramNotify(c, userId, r, action, title, body); // Telegram botga ham (tugmalar bilan)
}

// ---------- Web Push (VAPID) ----------
// Xabar matni push ichida yuborilmaydi — qurilma uni /api/push/pending dan o'zi oladi.
let vapidCache = null; // kalit bir marta o'qiladi (so'rovga bog'liq holat emas)
async function vapid(db) {
  if (vapidCache) return vapidCache;
  const row = await one(db, "SELECT value FROM settings WHERE key = 'vapid'");
  let jwk;
  if (row) jwk = JSON.parse(row.value);
  else {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    await run(db, "INSERT OR IGNORE INTO settings (key, value) VALUES ('vapid', ?)", JSON.stringify(jwk));
    return vapid(db); // boshqa so'rov oldinroq yozgan bo'lishi mumkin — bazadagisini olamiz
  }
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: jwk.d },
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const pub = new Uint8Array(65);
  pub[0] = 4; pub.set(unb64url(jwk.x), 1); pub.set(unb64url(jwk.y), 33);
  vapidCache = { key, pub };
  return vapidCache;
}

async function vapidAuth(c, endpoint) {
  const { key, pub } = await vapid(c.db);
  const header = b64url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64url(enc.encode(JSON.stringify({
    aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: c.env.PUSH_CONTACT || 'mailto:admin@baraka.uz',
  })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${header}.${claims}`));
  return `vapid t=${header}.${claims}.${b64url(sig)}, k=${b64url(pub)}`;
}

async function sendPush(c, userId) {
  const subs = await all(c.db, 'SELECT endpoint FROM push_subscriptions WHERE user_id = ?', userId);
  for (const { endpoint } of subs) {
    // Javobni kutmaymiz — push fonda yuboriladi
    c.ctx.waitUntil((async () => {
      try {
        const res = await fetch(endpoint, { method: 'POST', headers: { Authorization: await vapidAuth(c, endpoint), TTL: '86400', Urgency: 'high', 'Content-Length': '0' } });
        // 404/410 — qurilma obunadan chiqqan (ilova o'chirilgan va h.k.)
        if (res.status === 404 || res.status === 410) await run(c.db, 'DELETE FROM push_subscriptions WHERE endpoint = ?', endpoint);
        else if (!res.ok) console.error(JSON.stringify({ msg: 'push failed', status: res.status, host: new URL(endpoint).host }));
      } catch (err) {
        console.error(JSON.stringify({ msg: 'push error', error: String(err) }));
      }
    })());
  }
}

// Holatni o'zgartirish: faqat to'g'ri rol, to'g'ri egasi va to'g'ri bosqichda ruxsat.
async function transition(c, req, user, { from, to, role, fields = {}, stamp, stamps = [], action }) {
  // Bosh admin saytdagi Doskada istalgan qadamni menejer yoki sotuvchi nomidan bajara oladi
  if (user.role !== 'admin') {
    if (user.role !== role) throw new HttpError(403, 'Bu amal sizning rolingiz uchun emas');
    const owner = role === 'cm' ? req.manager_id : req.seller_id;
    if (owner !== user.id) throw new HttpError(403, 'Bu so‘rov sizga tegishli emas');
  }
  if (req.status !== from) throw new HttpError(409, `So‘rov holati: «${STATUS_TEXT[req.status]}». Bu amalni bajarib bo‘lmaydi`);

  const sets = ['status = ?', `updated_at = ${NOW}`, ...[stamp, ...stamps].filter(Boolean).map((f) => `${f} = ${NOW}`)];
  const vals = [to];
  for (const [k, v] of Object.entries(fields)) { sets.push(`${k} = ?`); vals.push(v); }
  // updated_at bo'yicha ham tekshiramiz: bir vaqtda ikki amal bir-birini bosib ketmasin
  const r = await run(c.db, `UPDATE requests SET ${sets.join(', ')} WHERE id = ? AND status = ? AND updated_at = ?`,
    ...vals, req.id, from, req.updated_at);
  if (!r.meta.changes) throw new HttpError(409, 'So‘rov holati hozirgina o‘zgardi. Sahifani yangilang');
  await logEvent(c, req.id, user.id, action);
  return forUser(await getRequest(c.db, req.id), user);
}

// ---------- Kirish (login) ----------
async function userFromToken(db, token) {
  if (!token) return null;
  const h = await tokenHash(token);
  const u = await one(db, `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
                           WHERE s.token_hash = ? AND s.expires_at > datetime('now') AND u.active = 1`, h);
  if (u) u._tokenHash = h;
  return u;
}

// Login va parolni tekshiradi (5 marta xato → 5 daqiqa blok). Sayt ham, Telegram bot ham shuni ishlatadi.
export async function verifyCredentials(c, loginRaw, passwordRaw) {
  const db = c.db;
  const loginName = text(loginRaw, 100).toLowerCase();
  const password = typeof passwordRaw === 'string' ? passwordRaw : '';
  const f = await one(db, 'SELECT count, until FROM login_attempts WHERE login = ?', loginName);
  if (f && f.until > Date.now()) {
    throw new HttpError(429, `Ko‘p marta noto‘g‘ri kiritildi. ${Math.ceil((f.until - Date.now()) / 60000)} daqiqadan keyin urinib ko‘ring`);
  }
  const user = await one(db, 'SELECT * FROM users WHERE login = ?', loginName);
  if (!user || !user.active || !(await checkPassword(password, user.pass_hash))) {
    const count = (f?.count || 0) + 1;
    await run(db, `INSERT INTO login_attempts (login, count, until) VALUES (?, ?, ?)
                   ON CONFLICT(login) DO UPDATE SET count = excluded.count, until = excluded.until`,
      loginName, count, count >= 5 ? Date.now() + 5 * 60000 : 0);
    if (user && user.active && !user.pass_hash) throw new HttpError(401, 'Sizga hali parol berilmagan. Adminga murojaat qiling');
    throw new HttpError(401, 'Login yoki parol noto‘g‘ri');
  }
  await run(db, 'DELETE FROM login_attempts WHERE login = ?', loginName);
  return user;
}

async function login(c, body) {
  const db = c.db;
  const user = await verifyCredentials(c, body.login, body.password);
  const token = hex(randomBytes(24));
  await db.batch([
    db.prepare(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, datetime('now', '+${SESSION_DAYS} days'))`)
      .bind(await tokenHash(token), user.id),
    db.prepare("DELETE FROM sessions WHERE expires_at <= datetime('now')"),
  ]);
  return { token, user: publicUser(user) };
}

// ---------- Admin: xodimlar ----------
async function validateUser(db, body, existing) {
  const name = text(body.name, 200);
  // Rol tanlovida lavozim kelsa (masalan 'agent') — huquq sotuvchiniki, lavozim alohida saqlanadi
  const picked = body.role ?? existing?.role;
  const isPos = Object.hasOwn(POSITIONS, picked);
  const role = isPos ? 'seller' : picked;
  const position = isPos ? picked : null;
  const branch = text(body.branch ?? existing?.branch ?? '', 100) || null;
  const loginName = text(body.login ?? existing?.login ?? '', 100).toLowerCase();
  if (!name) throw new HttpError(400, 'Ism-familiyani yozing');
  if (!ROLES.includes(role)) throw new HttpError(400, 'Rolni tanlang');
  if (role === 'seller' && !branch) throw new HttpError(400, 'Ish joyini yozing (masalan: F1 yoki Asosiy ofis)');
  if (!/^[a-z0-9._-]{3,40}$/.test(loginName)) throw new HttpError(400, 'Login: kamida 3 ta lotin harf yoki raqam (bo‘sh joysiz)');
  const clash = await one(db, 'SELECT id FROM users WHERE login = ? AND id != ?', loginName, existing?.id ?? -1);
  if (clash) throw new HttpError(409, `«${loginName}» logini band. Boshqasini tanlang`);
  // Ish joyi (filial yoki «Asosiy ofis»): sotuvchi va unga tenglar uchun majburiy, boshqalar uchun ixtiyoriy
  return { name, role, position, branch, login: loginName };
}

function checkPasswordRules(p) {
  if (p.length < 6) throw new HttpError(400, 'Parol kamida 6 ta belgidan iborat bo‘lsin');
  return p;
}

// Menejerni o'chirish yoki rolini o'zgartirishdan oldin: kategoriyalari bo'sh qolmasin
async function assertNoCategories(db, userId) {
  const { n } = await one(db, 'SELECT COUNT(*) AS n FROM categories WHERE manager_id = ?', userId);
  if (n) throw new HttpError(409, `Bu menejerda ${n} ta kategoriya bor. Avval ularni «Kategoriyalar» bo‘limida boshqa menejerga o‘tkazing`);
}

const adminUsers = (db) => all(db, `
  SELECT u.id, u.name, u.role, u.position, u.branch, u.login, u.active, (u.pass_hash IS NOT NULL) AS has_password,
         (SELECT COUNT(*) FROM categories c WHERE c.manager_id = u.id) AS categories,
         (SELECT COUNT(*) FROM push_subscriptions p WHERE p.user_id = u.id) AS push_devices
  FROM users u ORDER BY CASE u.role WHEN 'admin' THEN 0 WHEN 'cm' THEN 1 ELSE 2 END, u.branch, u.name`);

// ---------- Admin: analitika ----------
// period: today | 7 | 30 | all  →  so'rov yuborilgan sana bo'yicha filtr
async function periodStart(db, period) {
  if (period === 'today') return (await one(db, "SELECT date('now','+5 hours') AS d")).d;
  if (period === '7' || period === '30') return (await one(db, `SELECT datetime('now','+5 hours','-${period} days') AS d`)).d;
  return '0000';
}

async function stats(db, period) {
  const from = await periodStart(db, period);
  const [totals, managers, sellers, branches, categories] = await db.batch([
    db.prepare(`
      SELECT COUNT(*) AS total,
             COALESCE(SUM(status = 'new'), 0) AS new,
             COALESCE(SUM(status = 'priced'), 0) AS priced,
             COALESCE(SUM(status = 'buy'), 0) AS buy,
             COALESCE(SUM(status = 'done'), 0) AS done,
             COALESCE(SUM(status = 'rejected'), 0) AS rejected,
             COALESCE(SUM(status = 'branch'), 0) AS other_branch,
             AVG(${MIN('created_at', 'priced_at')}) AS avg_answer_min,
             AVG(${MIN('decided_at', 'purchased_at')}) AS avg_deliver_min,
             AVG(${MIN('created_at', 'accepted_at')}) AS avg_accept_min,
             COALESCE(SUM(reopen_count > 0), 0) AS reopened,
             COALESCE(SUM(status = 'done' AND delivered_at IS NOT NULL), 0) AS delivered,
             COALESCE(SUM(defect_count > 0), 0) AS defect
      FROM requests WHERE created_at >= ?`).bind(from),
    db.prepare(`
      SELECT u.id, u.name, u.active,
             COUNT(r.id) AS total,
             COALESCE(SUM(r.priced_at IS NOT NULL), 0) AS answered,
             AVG(${MIN('r.created_at', 'r.priced_at')}) AS avg_answer_min,
             MIN(${MIN('r.created_at', 'r.priced_at')}) AS min_answer_min,
             MAX(${MIN('r.created_at', 'r.priced_at')}) AS max_answer_min,
             AVG(${MIN('r.decided_at', 'r.purchased_at')}) AS avg_deliver_min,
             COALESCE(SUM(r.status IN ('buy','done')), 0) AS bought,
             COALESCE(SUM(r.status = 'done'), 0) AS done,
             COALESCE(SUM(r.status = 'rejected'), 0) AS rejected,
             COALESCE(SUM(r.status = 'branch'), 0) AS other_branch,
             COALESCE(SUM(r.status = 'new'), 0) AS waiting_price,
             COALESCE(SUM(r.status = 'buy'), 0) AS waiting_purchase,
             MAX(CASE WHEN r.status = 'new' THEN ${MIN('r.created_at', NOW)} END) AS oldest_waiting_min,
             AVG(${MIN('r.created_at', 'r.accepted_at')}) AS avg_accept_min,
             COALESCE(SUM(r.reopen_count > 0), 0) AS reopened
      FROM users u LEFT JOIN requests r ON r.manager_id = u.id AND r.created_at >= ?
      WHERE u.role = 'cm'
      GROUP BY u.id ORDER BY total DESC, u.name`).bind(from),
    db.prepare(`
      SELECT u.id, u.name, u.branch, u.active,
             COUNT(r.id) AS total,
             COALESCE(SUM(r.status IN ('buy','done')), 0) AS bought,
             COALESCE(SUM(r.status = 'rejected'), 0) AS rejected,
             COALESCE(SUM(r.status IN ('new','priced')), 0) AS open,
             COALESCE(SUM(r.status = 'branch'), 0) AS other_branch,
             AVG(${MIN('r.priced_at', 'r.decided_at')}) AS avg_decide_min
      FROM users u LEFT JOIN requests r ON r.seller_id = u.id AND r.created_at >= ?
      WHERE u.role = 'seller'
      GROUP BY u.id ORDER BY total DESC, u.branch, u.name`).bind(from),
    db.prepare(`
      SELECT branch, COUNT(*) AS total,
             COALESCE(SUM(status IN ('buy','done')), 0) AS bought,
             COALESCE(SUM(status = 'rejected'), 0) AS rejected,
             COALESCE(SUM(status IN ('new','priced')), 0) AS open,
             COALESCE(SUM(status = 'branch'), 0) AS other_branch,
             AVG(${MIN('created_at', 'priced_at')}) AS avg_answer_min
      FROM requests WHERE created_at >= ?
      GROUP BY branch ORDER BY total DESC, branch`).bind(from),
    // Kategoriyalar kesimida (dashbord diagrammalari uchun)
    db.prepare(`
      SELECT c.id, c.name, c.parent, COUNT(*) AS total,
             COALESCE(SUM(r.status IN ('buy','done')), 0) AS bought,
             COALESCE(SUM(r.status = 'rejected'), 0) AS rejected,
             COALESCE(SUM(r.status IN ('new','priced')), 0) AS open,
             COALESCE(SUM(r.status = 'branch'), 0) AS other_branch,
             AVG(${MIN('r.created_at', 'r.priced_at')}) AS avg_answer_min,
             AVG(${MIN('r.decided_at', 'r.purchased_at')}) AS avg_deliver_min
      FROM requests r JOIN categories c ON c.id = r.category_id
      WHERE r.created_at >= ?
      GROUP BY c.id ORDER BY total DESC, c.name`).bind(from),
  ]);
  return { period, from, totals: totals.results[0], managers: managers.results, sellers: sellers.results,
    branches: branches.results, categories: categories.results };
}

async function adminRequests(db, q) {
  const where = ['r.created_at >= ?'];
  const vals = [await periodStart(db, q.get('period'))];
  if (q.get('manager')) { where.push('r.manager_id = ?'); vals.push(Number(q.get('manager'))); }
  if (q.get('seller')) { where.push('r.seller_id = ?'); vals.push(Number(q.get('seller'))); }
  if (STATUS_TEXT[q.get('status')]) { where.push('r.status = ?'); vals.push(q.get('status')); }
  return all(db, `${REQUEST_SELECT} WHERE ${where.join(' AND ')} ORDER BY r.id DESC LIMIT 500`, ...vals);
}

// Ilova ichidagi bildirishnomalar: after=<oxirgi ko'rilgan id>
async function notifications(db, user, query) {
  if (query.has('recent')) { // mobil ilova: oxirgi 30 ta (yangisi birinchi)
    return { items: await all(db, 'SELECT id, title, body, request_id FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 30', user.id) };
  }
  if (!query.has('after')) {
    const { id } = await one(db, 'SELECT COALESCE(MAX(id), 0) AS id FROM notifications WHERE user_id = ?', user.id);
    return { last_id: id, items: [] };
  }
  const after = Number(query.get('after')) || 0;
  const items = await all(db, 'SELECT id, title, body, request_id FROM notifications WHERE user_id = ? AND id > ? ORDER BY id LIMIT 20', user.id, after);
  return { last_id: items.length ? items[items.length - 1].id : after, items };
}

async function myRequests(db, user) {
  if (user.role === 'admin') throw new HttpError(403, 'Admin so‘rovlarni «So‘rovlar» bo‘limida ko‘radi');
  const col = user.role === 'cm' ? 'r.manager_id' : 'r.seller_id';
  return (await all(db, `${REQUEST_SELECT} WHERE ${col} = ? ORDER BY r.updated_at DESC, r.id DESC`, user.id)).map((r) => forUser(r, user));
}

// ---------- API ----------
async function api(c, method, path, body, user, query) {
  const db = c.db;
  if (method === 'POST' && path === '/api/login') return login(c, body);

  // Push kelganda qurilma (service worker) xabar matnini shu yerdan oladi.
  // Kalit — qurilmaning maxfiy obuna manzili, shuning uchun login talab qilinmaydi.
  if (method === 'POST' && path === '/api/push/pending') {
    const sub = await one(db, 'SELECT user_id FROM push_subscriptions WHERE endpoint = ?', text(body.endpoint, 1000));
    if (!sub) return [];
    // Qurilma oxirgi ko'rsatgan bildirishnoma raqamini yuboradi (after) — faqat undan keyingilar beriladi,
    // shunda eski xabar qayta chiqmaydi. Bir xodimning bir nechta qurilmasi bo'lsa ham har biri o'z hisobini yuritadi.
    const after = Number(body.after);
    let list;
    if (Number.isFinite(after) && after > 0) {
      list = await all(db, `SELECT id, title, body, request_id FROM notifications
                            WHERE user_id = ? AND id > ? AND created_at >= datetime('now','+5 hours','-1 day') ORDER BY id DESC LIMIT 5`, sub.user_id, after);
      // Yangi yo'q (oldingi push ikkalasini olib bo'lgan): eng oxirgisi «again» belgisi bilan — qurilma uni
      // o'sha joyda jimgina almashtiradi (iPhone har push'da bildirishnoma ko'rsatishni talab qiladi)
      if (!list.length) list = (await all(db, 'SELECT id, title, body, request_id FROM notifications WHERE user_id = ? AND id <= ? ORDER BY id DESC LIMIT 1', sub.user_id, after)).map((n) => ({ ...n, again: true }));
    } else {
      list = await all(db, `SELECT id, title, body, request_id FROM notifications
                            WHERE user_id = ? AND pushed = 0 AND created_at >= datetime('now','+5 hours','-1 day') ORDER BY id DESC LIMIT 5`, sub.user_id);
      // boshqa qurilma oldinroq olgan bo'lsa — faqat eng oxirgisi (2 daqiqa ichida)
      if (!list.length) list = await all(db, `SELECT id, title, body, request_id FROM notifications
                            WHERE user_id = ? AND created_at >= datetime('now','+5 hours','-2 minutes') ORDER BY id DESC LIMIT 1`, sub.user_id);
    }
    if (list.length && !list[0].again) await run(db, `UPDATE notifications SET pushed = 1 WHERE id IN (${list.map(() => '?').join(',')})`, ...list.map((n) => n.id));
    return list;
  }

  if (!user) throw new HttpError(401, 'Avval tizimga kiring');

  if (method === 'GET' && path === '/api/me') return publicUser(user);
  if (method === 'POST' && path === '/api/logout') {
    await run(db, 'DELETE FROM sessions WHERE user_id = ? AND token_hash = ?', user.id, user._tokenHash);
    if (body.endpoint) await run(db, 'DELETE FROM push_subscriptions WHERE endpoint = ?', text(body.endpoint, 1000));
    return { ok: true };
  }

  if (method === 'GET' && path === '/api/notifications') return notifications(db, user, query);
  // Xodim o'z bildirishnomalar ro'yxatini tozalaydi (faqat o'ziniki; zakazlarga tegmaydi)
  if (method === 'POST' && path === '/api/notifications/clear') {
    const r = await run(db, 'DELETE FROM notifications WHERE user_id = ?', user.id);
    return { cleared: r.meta.changes || 0 };
  }
  // Bitta so'rovda: ro'yxat + yangi xabarlar (bepul rejadagi so'rovlar sonini tejaydi)
  if (method === 'GET' && path === '/api/poll') {
    return { requests: await myRequests(db, user), notifications: await notifications(db, user, query) };
  }
  // Telegram bot yoqilganmi (sayt va ilova «Telegramga ham boradi» kabi yozuvlarni shunga qarab ko'rsatadi)
  if (method === 'GET' && path === '/api/bot') return { off: await botOff(c) };
  if (method === 'GET' && path === '/api/push/key') return { key: b64url((await vapid(db)).pub) };
  // Shu qurilma bildirishnomaga ulanganmi (va shu xodimga bog'langanmi)
  if (method === 'POST' && path === '/api/push/status') {
    const row = await one(db, 'SELECT user_id FROM push_subscriptions WHERE endpoint = ?', text(body.endpoint, 1000));
    return { linked: !!row && row.user_id === user.id, other: !!row && row.user_id !== user.id };
  }
  // «Sinov bildirishnomasi»: o'ziga xabar — telefonga push kelishini tekshirish uchun
  if (method === 'POST' && path === '/api/push/test') {
    await run(db, 'INSERT INTO notifications (user_id, request_id, title, body) VALUES (?, NULL, ?, ?)', user.id, '🔔 Sinov bildirishnomasi', 'Bildirishnomalar ishlayapti ✓');
    const n = (await one(db, 'SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?', user.id)).n;
    await sendPush(c, user.id);
    return { devices: n };
  }
  if (method === 'POST' && path === '/api/push/subscribe') {
    const endpoint = text(body.endpoint, 1000);
    if (!/^https:\/\//.test(endpoint)) throw new HttpError(400, 'Noto‘g‘ri obuna');
    await run(db, `INSERT INTO push_subscriptions (endpoint, user_id) VALUES (?, ?)
                   ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id`, endpoint, user.id);
    return { ok: true };
  }
  if (method === 'GET' && path === '/api/categories') {
    return all(db, `SELECT c.id, c.name, c.hint, c.parent, c.manager_id, u.name AS manager_name, u.phone AS manager_phone
                    FROM categories c JOIN users u ON u.id = c.manager_id ORDER BY c.name COLLATE NOCASE`);
  }

  // Tez tekshiruv: oxirgi o'zgarish raqami (sayt har 3 soniyada so'raydi, o'zgargan bo'lsagina ro'yxatni yangilaydi)
  if (method === 'GET' && path === '/api/stamp') {
    // Chat xabari ham o'zgarish hisoblanadi — bildirishnoma 3 soniyada chiqadi
    const row = await one(db, 'SELECT (SELECT MAX(id) FROM events) AS e, (SELECT MAX(id) FROM request_messages) AS m');
    return { v: (row?.e || 0) + (row?.m || 0) };
  }

  // --- Admin ---
  if (path.startsWith('/api/admin/')) {
    if (user.role !== 'admin') throw new HttpError(403, 'Bu bo‘lim faqat admin uchun');

    if (method === 'GET' && path === '/api/admin/stats') return stats(db, query.get('period') || '30');
    if (method === 'GET' && path === '/api/admin/requests') return adminRequests(db, query);
    if (method === 'GET' && path === '/api/admin/users') return adminUsers(db);

    if (method === 'POST' && path === '/api/admin/users') return createUser(c, body);

    // Telegram botni ulash: webhook, buyruqlar menyusi. Token Cloudflare secret'da (TG_BOT_TOKEN).
    if (method === 'GET' && path === '/api/admin/telegram/status') return telegramStatus(c);
    // Admin: botni o'chirish / qayta yoqish
    if (method === 'POST' && path === '/api/admin/bot') {
      await run(db, "INSERT INTO settings (key, value) VALUES ('bot_off', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", body.off ? '1' : '0');
      return { off: !!body.off };
    }
    if (method === 'POST' && path === '/api/admin/telegram/setup') return setupTelegram(c, new URL(c.request.url).origin);

    let m = path.match(/^\/api\/admin\/users\/(\d+)(\/password)?$/);
    if (method === 'POST' && m) {
      if (m[2]) return { password: (await setUserPassword(c, user, m[1], body.password)).password };
      const target = await one(db, 'SELECT * FROM users WHERE id = ?', Number(m[1]));
      if (!target) throw new HttpError(404, 'Xodim topilmadi');

      // rol berilmasa — avvalgi lavozim (agent, call operatori…) saqlanadi
      const u = await validateUser(db, { ...target, ...body, role: body.role ?? ((target.role === 'seller' && target.position) || target.role) }, target);
      const active = body.active === undefined ? target.active : (body.active ? 1 : 0);
      if (target.id === user.id && (u.role !== 'admin' || !active)) throw new HttpError(409, 'O‘zingizni admin rolidan chiqara olmaysiz');
      if (target.role === 'cm' && (u.role !== 'cm' || !active)) await assertNoCategories(db, target.id);
      await run(db, 'UPDATE users SET name = ?, role = ?, position = ?, branch = ?, login = ?, active = ? WHERE id = ?',
        u.name, u.role, u.position, u.branch, u.login, active, target.id);
      if (!active) {
        await db.batch([
          db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(target.id),
          db.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').bind(target.id), // telefoniga xabar bormaydi
          db.prepare('DELETE FROM tg_links WHERE user_id = ?').bind(target.id), // Telegram botdan ham chiqariladi
        ]);
      }
      return (await adminUsers(db)).find((x) => x.id === target.id);
    }

    m = path.match(/^\/api\/admin\/categories(?:\/(\d+))?$/);
    if (method === 'POST' && m) return { id: (await saveCategory(c, m[1], body)).id };
    throw new HttpError(404, 'Topilmadi');
  }

  // --- Sotuvchi va menejer ---
  if (method === 'GET' && path === '/api/requests') return myRequests(db, user);

  if (method === 'POST' && path === '/api/requests') return createRequest(c, user, body);

  // So'rov ichidagi chat va rasm (mobil ilova)
  const mm = path.match(/^\/api\/requests\/(\d+)\/(messages|photo)$/);
  if (mm && mm[2] === 'messages' && method === 'GET') return listMessages(db, user, mm[1]);
  if (mm && mm[2] === 'messages' && method === 'POST') return postMessage(c, user, mm[1], body);
  if (mm && mm[2] === 'photo' && method === 'GET') return getPhoto(db, user, mm[1]);
  if (mm && mm[2] === 'photo' && method === 'POST') return putPhoto(db, user, mm[1], body);

  // Brak rasmlari (3 tagacha)
  const dm = path.match(/^\/api\/requests\/(\d+)\/defect-photos$/);
  if (dm && method === 'GET') return listDefectPhotos(db, user, dm[1]);
  if (dm && method === 'POST') return addDefectPhoto(db, user, dm[1], body);

  const m = path.match(/^\/api\/requests\/(\d+)\/(price|buy|reject|purchased|reopen|accept|decline|confirm|branch|delivered|defect|replace|defect_close)$/);
  if (method === 'POST' && m) return requestAction(c, user, m[1], m[2], body);
  throw new HttpError(404, 'Topilmadi');
}

// ---------- So'rov chati va rasmi (mobil ilova) ----------
// Faqat so'rovning sotuvchisi, menejeri va admin ko'radi. Vaqt sotuvchi/menejerga yuborilmaydi.
async function chatRequest(db, user, id) {
  const req = await getRequest(db, id);
  if (!req) throw new HttpError(404, 'So‘rov topilmadi');
  if (user.role !== 'admin' && req.seller_id !== user.id && req.manager_id !== user.id) throw new HttpError(403, 'Bu so‘rov sizga tegishli emas');
  return req;
}
async function listMessages(db, user, id) {
  await chatRequest(db, user, id);
  const rows = await all(db, `SELECT m.id, m.user_id, m.body, m.created_at, u.name FROM request_messages m JOIN users u ON u.id = m.user_id
                              WHERE m.request_id = ? ORDER BY m.id`, Number(id));
  return rows.map((r) => ({ id: r.id, name: r.name, mine: r.user_id === user.id, body: r.body, ...(user.role === 'admin' ? { at: r.created_at } : {}) }));
}
async function postMessage(c, user, id, body) {
  const req = await chatRequest(c.db, user, id);
  const msg = text(body.body, 1000);
  if (!msg) throw new HttpError(400, 'Xabar bo‘sh');
  await run(c.db, 'INSERT INTO request_messages (request_id, user_id, body) VALUES (?, ?, ?)', req.id, user.id, msg);
  await run(c.db, "UPDATE requests SET updated_at = datetime('now','+5 hours') WHERE id = ?", req.id);
  // Qarama-qarshi tomonga bildirishnoma (admin yozsa — ikkalasiga)
  const to = user.role === 'admin' ? [req.seller_id, req.manager_id] : [user.id === req.seller_id ? req.manager_id : req.seller_id];
  for (const uid of to) {
    await run(c.db, 'INSERT INTO notifications (user_id, request_id, title, body) VALUES (?, ?, ?, ?)', uid, req.id, `💬 ${user.name}: №${req.id}`, `${req.model}: ${msg}`);
    await sendPush(c, uid);
  }
  return listMessages(c.db, user, id);
}
async function getPhoto(db, user, id) {
  await chatRequest(db, user, id);
  const row = await one(db, 'SELECT data FROM request_photos WHERE request_id = ?', Number(id));
  return { data: row?.data || null };
}
async function putPhoto(db, user, id, body) {
  const req = await chatRequest(db, user, id);
  if (req.seller_id !== user.id) throw new HttpError(403, 'Rasmni so‘rov yuborgan xodim qo‘shadi');
  const data = typeof body.data === 'string' ? body.data : '';
  if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(data) || data.length > 7e5) throw new HttpError(400, 'Rasm noto‘g‘ri yoki juda katta');
  await run(db, 'INSERT OR REPLACE INTO request_photos (request_id, data) VALUES (?, ?)', req.id, data);
  return { ok: true };
}

// Brak rasmlari: sotuvchi brakni belgilagach 3 tagacha rasm qo'shadi; so'rov egalari va admin ko'radi
async function listDefectPhotos(db, user, id) {
  await chatRequest(db, user, id);
  return (await all(db, 'SELECT id, data FROM defect_photos WHERE request_id = ? ORDER BY id', Number(id)));
}
async function addDefectPhoto(db, user, id, body) {
  const req = await chatRequest(db, user, id);
  if (user.role !== 'admin' && req.seller_id !== user.id) throw new HttpError(403, 'Brak rasmini so‘rov yuborgan xodim qo‘shadi');
  if (!req.defect_at) throw new HttpError(409, 'Avval brakni belgilang');
  const data = typeof body.data === 'string' ? body.data : '';
  if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(data) || data.length > 7e5) throw new HttpError(400, 'Rasm noto‘g‘ri yoki juda katta');
  const { n } = await one(db, 'SELECT COUNT(*) AS n FROM defect_photos WHERE request_id = ?', req.id);
  if (n >= 3) throw new HttpError(400, 'Ko‘pi bilan 3 ta rasm');
  await run(db, 'INSERT INTO defect_photos (request_id, data) VALUES (?, ?)', req.id, data);
  return { ok: true, count: n + 1 };
}

// ---------- Umumiy amallar (sayt va Telegram bot bir xil qoidalar bilan ishlatadi) ----------
export async function createRequest(c, user, body) {
  const db = c.db;
  if (user.role !== 'seller') throw new HttpError(403, 'So‘rovni faqat sotuvchi maslahatchi yuboradi');
  const cat = await one(db, 'SELECT * FROM categories WHERE id = ?', Number(body.categoryId));
  if (!cat) throw new HttpError(400, 'Kategoriyani tanlang');
  const model = text(body.model, 200);
  if (!model) throw new HttpError(400, 'Model nomini yozing');
  const photo = text(body.photo_file_id, 300) || null;
  const r = await run(db, `INSERT INTO requests (seller_id, manager_id, category_id, branch, model, color, memory, details, customer, photo_file_id)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    user.id, cat.manager_id, cat.id, user.branch || '—', model,
    text(body.color, 100), text(body.memory, 100), text(body.details, 1000), text(body.customer, 200), photo);
  const id = r.meta.last_row_id;
  await logEvent(c, id, user.id, 'created');
  return forUser(await getRequest(db, id), user);
}

// action: price | buy | reject | purchased | reopen | accept | decline | confirm
export async function requestAction(c, user, id, action, body = {}) {
  const req = await getRequest(c.db, id);
  if (!req) throw new HttpError(404, 'So‘rov topilmadi');
  switch (action) {
    case 'price': {
      const price = Math.round(Number(String(body.price ?? '').replace(/[^\d.]/g, '')));
      if (!price || price <= 0) throw new HttpError(400, 'Narxni to‘g‘ri kiriting');
      const partner = text(body.partner, 200) || null; // ixtiyoriy (botda so'ralmaydi)
      return transition(c, req, user, {
        from: 'new', to: 'priced', role: 'cm', action: 'priced', stamp: 'priced_at',
        fields: { price, partner, cm_comment: text(body.comment, 1000) },
      });
    }
    case 'buy':
      // Saytdagi Doskada «Sotib olishda» ustuniga surilsa — menejer tasdig'isiz, darhol tasdiqlangan bo'ladi
      if (body.autoConfirm) {
        return transition(c, req, user, { from: 'priced', to: 'buy', role: 'seller', action: 'buy_auto', stamp: 'decided_at', stamps: ['buy_confirmed_at'] });
      }
      return transition(c, req, user, { from: 'priced', to: 'buy', role: 'seller', action: 'buy', stamp: 'decided_at' });
    case 'reject': // narx kelgach rad etish yoki narx kutilayotganda «Mijoz otkaz qildi»
      return transition(c, req, user, {
        from: req.status === 'new' ? 'new' : 'priced', to: 'rejected', role: 'seller', action: 'rejected', stamp: 'decided_at',
        fields: { reject_reason: text(body.reason, 300) || null },
      });
    case 'reopen': // «Qoniqmadim»: narx menejerga qaytadi, oldingi narx saqlanadi
      return transition(c, req, user, {
        from: 'priced', to: 'new', role: 'seller', action: 'reopened', stamp: 'reopened_at',
        fields: {
          prev_price: req.price, prev_partner: req.partner, price: null, partner: null, cm_comment: null, priced_at: null,
          accepted_at: null, reopen_count: (req.reopen_count || 0) + 1, reopen_note: text(body.note, 500) || null,
        },
      });
    case 'decline': // menejer «🚫 Rad etish»: sababi majburiy (botda: avval yopiladi, sababi izohdan keyin yoziladi), so'rov yopiladi
      if (!text(body.reason, 300) && !body.reasonLater) throw new HttpError(400, 'Rad etish sababini yozing');
      return transition(c, req, user, {
        from: 'new', to: 'rejected', role: 'cm', action: 'declined', stamp: 'decided_at',
        fields: { reject_reason: text(body.reason, 300) || null },
      });
    case 'decline_reason': { // bot: rad etilgandan keyin menejer izohga yozgan sabab
      const reason = text(body.reason, 300);
      if (!reason) throw new HttpError(400, 'Rad etish sababini yozing');
      if (req.reject_reason) throw new HttpError(409, 'Sabab allaqachon yozilgan');
      return transition(c, req, user, { from: 'rejected', to: 'rejected', role: 'cm', action: 'decline_reason', fields: { reject_reason: reason } });
    }
    case 'branch': { // menejer «📍 Boshqa filialda bor»: filial nomi majburiy, so'rov yopiladi
      const name = text(body.branch, 300);
      if (!name) throw new HttpError(400, 'Qaysi filialda borligini yozing');
      return transition(c, req, user, {
        from: 'new', to: 'branch', role: 'cm', action: 'branch', stamp: 'decided_at', fields: { other_branch: name },
      });
    }
    case 'accept': // menejer «✋ Qabul qildim»: holat o'zgarmaydi, faqat vaqt yoziladi
      if (req.accepted_at) throw new HttpError(409, 'So‘rov allaqachon qabul qilingan');
      return transition(c, req, user, { from: 'new', to: 'new', role: 'cm', action: 'accepted', stamp: 'accepted_at' });
    case 'confirm': // menejer sotuvchining «Sotib olish» so'rovini tasdiqladi — sotib olish jarayonida
      if (req.buy_confirmed_at) throw new HttpError(409, 'Allaqachon tasdiqlangan');
      return transition(c, req, user, { from: 'buy', to: 'buy', role: 'cm', action: 'confirmed', stamp: 'buy_confirmed_at' });
    case 'purchased': // menejer: mahsulot do'konga keldi → «Mahsulot keldi» ustuni
      return transition(c, req, user, { from: 'buy', to: 'done', role: 'cm', action: 'purchased', stamp: 'purchased_at' });
    case 'delivered': // sotuvchi: mijozga berildi — jarayon yakunlandi
      if (req.delivered_at) throw new HttpError(409, 'Allaqachon mijozga berilgan');
      if (req.defect_at) throw new HttpError(409, 'Bu mahsulot brak deb belgilangan');
      return transition(c, req, user, { from: 'done', to: 'done', role: 'seller', action: 'delivered', stamp: 'delivered_at' });
    case 'defect': { // sotuvchi: brak — izoh majburiy (rasmlar alohida yuklanadi)
      const note = text(body.note, 1000);
      if (!note) throw new HttpError(400, 'Brakni izohlab yozing');
      if (req.delivered_at) throw new HttpError(409, 'Mahsulot allaqachon mijozga berilgan');
      if (req.defect_at) throw new HttpError(409, 'Brak allaqachon belgilangan');
      return transition(c, req, user, { from: 'done', to: 'done', role: 'seller', action: 'defect', stamp: 'defect_at',
        fields: { defect_note: note, defect_count: (req.defect_count || 0) + 1, defect_closed_at: null } });
    }
    case 'replace': { // menejer: brak mahsulotni almashtirish — yangi narx va kelish muddati, karta «Narx berildi»ga qaytadi
      if (!req.defect_at || req.defect_closed_at) throw new HttpError(409, 'Almashtirish faqat ochiq brak uchun');
      const price = Math.round(Number(String(body.price ?? '').replace(/[^\d.]/g, '')));
      if (!price || price <= 0) throw new HttpError(400, 'Yangi narxni kiriting');
      const comment = text(body.comment, 1000);
      if (!comment) throw new HttpError(400, 'Mahsulot qancha vaqtda kelishini yozing');
      // Sotuvchi mijoz bilan qayta kelishadi: «Sotib olish»ni yana bosadi, menejer yana tasdiqlaydi
      const res = await transition(c, req, user, { from: 'done', to: 'priced', role: 'cm', action: 'replaced', stamp: 'priced_at',
        fields: { price, cm_comment: comment, prev_price: req.price, defect_at: null, purchased_at: null, decided_at: null, buy_confirmed_at: null } });
      await run(c.db, 'DELETE FROM defect_photos WHERE request_id = ?', req.id); // yangi brak bo'lsa — yangi rasmlar
      return { ...res, defect_photos: 0 };
    }
    case 'defect_close': // menejer: brakni yopish (qaytarildi)
      if (!req.defect_at || req.defect_closed_at) throw new HttpError(409, 'Ochiq brak yo‘q');
      return transition(c, req, user, { from: 'done', to: 'done', role: 'cm', action: 'defect_closed', stamp: 'defect_closed_at' });
  }
  throw new HttpError(404, 'Topilmadi');
}

// Admin: yangi xodim (login avtomatik, parol tasodifiy — bir marta ko'rsatiladi)
export async function createUser(c, body) {
  const db = c.db;
  const u = await validateUser(db, { ...body, login: text(body.login, 100) || await makeLogin(db, text(body.name, 200) || 'xodim') });
  const password = body.password ? checkPasswordRules(String(body.password)) : generatePassword();
  const r = await run(db, 'INSERT INTO users (name, role, position, branch, login, pass_hash) VALUES (?, ?, ?, ?, ?, ?)',
    u.name, u.role, u.position, u.branch, u.login, await hashPassword(password));
  return { user: (await adminUsers(db)).find((x) => x.id === r.meta.last_row_id), password };
}

// Admin: yangi parol. Xodimning barcha kirishlari (sayt va Telegram) yopiladi.
export async function setUserPassword(c, admin, targetId, wanted) {
  const db = c.db;
  const target = await one(db, 'SELECT * FROM users WHERE id = ?', Number(targetId));
  if (!target) throw new HttpError(404, 'Xodim topilmadi');
  const password = wanted ? checkPasswordRules(String(wanted)) : generatePassword();
  await run(db, 'UPDATE users SET pass_hash = ? WHERE id = ?', await hashPassword(password), target.id);
  if (target.id !== admin.id) {
    await db.batch([
      db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(target.id),
      db.prepare('DELETE FROM tg_links WHERE user_id = ?').bind(target.id),
    ]);
  }
  return { password, user: target };
}

// Admin: kategoriyaning mas'ul menejerini (va nomini) o'zgartirish yoki yangi kategoriya
export async function saveCategory(c, catId, body) {
  const db = c.db;
  const name = text(body.name, 200);
  const mgr = await one(db, "SELECT * FROM users WHERE id = ? AND role = 'cm' AND active = 1", Number(body.manager_id));
  if (!mgr) throw new HttpError(400, 'Faol kategoriya menejerini tanlang');
  if (!catId) {
    if (!name) throw new HttpError(400, 'Kategoriya nomini yozing');
    const r = await run(db, 'INSERT INTO categories (name, manager_id) VALUES (?, ?)', name, mgr.id);
    return { id: r.meta.last_row_id };
  }
  const cat = await one(db, 'SELECT * FROM categories WHERE id = ?', Number(catId));
  if (!cat) throw new HttpError(404, 'Kategoriya topilmadi');
  await run(db, 'UPDATE categories SET name = ?, manager_id = ? WHERE id = ?', name || cat.name, mgr.id, cat.id);
  return { id: cat.id, manager: mgr };
}

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});

export default {
  // Cron: Telegram bot holatini tekshirish (wrangler.jsonc → triggers)
  async scheduled(event, env, ctx) {
    ctx.waitUntil(telegramHealth({ db: env.DB, env, ctx }));
  },
  // Sayt fayllari (public/) ham shu yerdan beriladi — src/static.js (kod ichiga joylangan)
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const c = { db: env.DB, env, ctx, request };
    // Telegram bot xabarlari (webhook)
    if (url.pathname === '/telegram/webhook' && request.method === 'POST') return handleTelegram(c);
    if (!url.pathname.startsWith('/api/')) {
      // Telefondan kirganlarga — mobil ilova (public/m/), kompyuterdan — sayt. Test workerda (MOBILE_APP=1) doim mobil.
      // Qo'lda tanlash: /?desktop=1 yoki /?mobile=1 (km_ui cookie'da eslab qolinadi).
      const pick = url.searchParams.has('desktop') ? 'desktop' : url.searchParams.has('mobile') ? 'mobile' : null;
      const saved = ((request.headers.get('cookie') || '').match(/(?:^|;\s*)km_ui=(desktop|mobile)/) || [])[1];
      const phone = /iPhone|iPod|Android.+Mobile|Mobile.+Android/i.test(request.headers.get('user-agent') || '');
      const test = env.MOBILE_APP === '1';
      const mobile = test || (pick || saved || (phone ? 'mobile' : 'desktop')) === 'mobile';
      const p = url.pathname;
      const path = mobile && (p === '/' || p === '/index.html') ? '/m/index.html'
        : mobile && p === '/sw.js' ? '/m/sw.js'
        : test && p === '/manifest.webmanifest' ? '/m/manifest.webmanifest' : p;
      const res = serveStatic(request, path);
      if (!res) return json({ error: 'Topilmadi' }, 404);
      if (!['/', '/index.html', '/manifest.webmanifest', '/sw.js'].includes(p)) return res;
      // Bir manzil — qurilmaga qarab ikki xil sahifa: brauzer keshi ularni aralashtirmasin
      const h = new Headers(res.headers);
      h.set('Vary', 'User-Agent, Cookie');
      h.set('Cache-Control', 'no-cache');
      if (pick) h.append('Set-Cookie', `km_ui=${pick}; Path=/; Max-Age=31536000; SameSite=Lax; Secure`);
      // Test manzilda ilova nomi «KM test» (telefonda asosiy ilova bilan adashtirilmasin)
      if (test && res.status === 200 && (path === '/m/index.html' || path === '/m/manifest.webmanifest')) {
        h.delete('ETag'); h.delete('Content-Length');
        return new Response((await res.text()).replaceAll('BARAKA KM', 'KM test'), { status: 200, headers: h });
      }
      return new Response(res.body, { status: res.status, headers: h });
    }
    try {
      let body = {};
      if (request.method === 'POST') {
        const limit = /^\/api\/requests\/\d+\/(photo|defect-photos)$/.test(url.pathname) ? 8e5 : 1e5; // rasm — kattaroq
        if (Number(request.headers.get('content-length') || 0) > limit) throw new HttpError(413, 'Juda katta');
        const raw = await request.text();
        if (raw.length > limit) throw new HttpError(413, 'Juda katta');
        try { body = raw ? JSON.parse(raw) : {}; } catch { throw new HttpError(400, 'Noto‘g‘ri so‘rov'); }
        if (!body || typeof body !== 'object') body = {};
      }
      const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
      const user = await userFromToken(env.DB, token);
      return json(await api(c, request.method, url.pathname, body, user, url.searchParams));
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status);
      console.error(JSON.stringify({ msg: 'server error', path: url.pathname, error: String(err?.stack || err) }));
      return json({ error: 'Server xatosi' }, 500);
    }
  },
};

// Telegram bot (bot.js) uchun umumiy yordamchilar
export { HttpError, all, one, run, text, getRequest, forUser, stats, adminRequests, adminUsers, myRequests, STATUS_TEXT, fmtMoney };

// ---------- O'xshash so'rovlar (oxirgi N kunda shu kategoriyada narx berilganlari) ----------
const SIMILAR_DAYS = 60;
const SIMILAR_MIN = 0.6;
// Model nomini so'zlarga ajratish: "Samsung 55\" QLED Q80" → ["samsung","55","qled","q80"]
export function tokens(s) {
  return String(s || '').toLowerCase().replace(/[ʻʼ'‘’`]/g, '').split(/[^a-z0-9а-яёўқғҳ]+/i).filter(Boolean);
}
// O'xshashlik 0..1: umumiy so'zlar / qisqaroq nomdagi so'zlar soni (raqamlar mos kelishi shart)
export function similarity(a, b) {
  const ta = new Set(tokens(a)), tb = new Set(tokens(b));
  if (!ta.size || !tb.size) return 0;
  // O'lcham/xotira kabi sof raqamlar ("55", "128") farq qilsa — bu boshqa mahsulot (55" va 65" televizor bir xil emas)
  const numsA = [...ta].filter((t) => /^\d+$/.test(t)), numsB = [...tb].filter((t) => /^\d+$/.test(t));
  if (numsA.length && numsB.length && (numsA.some((t) => !tb.has(t)) || numsB.some((t) => !ta.has(t)))) return 0;
  let common = 0;
  for (const t of ta) if (tb.has(t)) common++;
  return common / Math.min(ta.size, tb.size);
}
export async function similarAnswers(db, categoryId, model, limit = 3) {
  const rows = await all(db, `${REQUEST_SELECT}
    WHERE r.category_id = ? AND r.price IS NOT NULL AND r.priced_at >= datetime('now','+5 hours','-${SIMILAR_DAYS} days')
    ORDER BY r.priced_at DESC LIMIT 300`, Number(categoryId));
  return rows.map((r) => ({ ...r, score: similarity(model, r.model) }))
    .filter((r) => r.score >= SIMILAR_MIN)
    .sort((a, b) => b.score - a.score || (a.priced_at < b.priced_at ? 1 : -1))
    .slice(0, limit)
    .map((r) => ({ id: r.id, model: r.model, price: r.price, partner: r.partner, cm_comment: r.cm_comment,
      manager_name: r.manager_name, days_ago: Math.floor((Date.now() + 5 * 3600e3 - Date.parse(r.priced_at.replace(' ', 'T') + 'Z')) / 86400e3) }));
}
