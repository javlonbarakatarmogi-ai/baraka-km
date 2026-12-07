// KM — Kategoriya menejerlari va sotuvchi maslahatchilar uchun so'rovlar tizimi
// Qo'shimcha kutubxonalar kerak emas: Node.js 22.5+ (node:sqlite) yetarli.
//   Ishga tushirish:  node server.js   →  http://localhost:3000
//
// Rollar:
//   seller — sotuvchi maslahatchi: so'rov yuboradi, sotib olish / rad etish
//   cm     — kategoriya menejeri: narx va hamkor yozadi, "Sotib olindi" qiladi
//   admin  — bosh admin: dashbord, analitika (vaqtlar), xodimlar, loginlar, kategoriyalar
//
// MUHIM: vaqt ma'lumotlari (qachon yuborildi, necha daqiqada javob berildi) faqat adminga beriladi.

import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, scryptSync, timingSafeEqual, createHash, createPrivateKey, generateKeyPairSync, sign } from 'node:crypto';

const ROOT = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const db = new DatabaseSync(process.env.KM_DB || join(ROOT, 'km.db'));
const SESSION_DAYS = 30;

// ---------- Ma'lumotlar bazasi ----------
db.exec(`
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('seller','cm','admin')),
    branch TEXT,
    login TEXT UNIQUE COLLATE NOCASE,
    pass_hash TEXT,
    active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    expires_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    hint TEXT,
    manager_id INTEGER NOT NULL REFERENCES users(id)
  );
  CREATE TABLE IF NOT EXISTS requests (
    id INTEGER PRIMARY KEY,
    seller_id INTEGER NOT NULL REFERENCES users(id),
    manager_id INTEGER NOT NULL REFERENCES users(id),
    category_id INTEGER NOT NULL REFERENCES categories(id),
    branch TEXT NOT NULL,
    model TEXT NOT NULL,
    color TEXT,
    memory TEXT,
    details TEXT,
    customer TEXT,
    status TEXT NOT NULL DEFAULT 'new',
    price INTEGER,
    partner TEXT,
    cm_comment TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),  -- sotuvchi yubordi
    priced_at TEXT,      -- menejer narx berdi
    decided_at TEXT,     -- sotuvchi sotib olish yoki rad etishni bosdi
    purchased_at TEXT,   -- menejer "Sotib olindi"ni bosdi
    updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );
  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY,
    request_id INTEGER NOT NULL REFERENCES requests(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    action TEXT NOT NULL,
    at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );
  -- Xodimga boradigan bildirishnomalar (ilova ichida va telefonga push)
  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    request_id INTEGER REFERENCES requests(id),
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    pushed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX IF NOT EXISTS notifications_user ON notifications(user_id, id);
  -- Qurilmalarning push obunalari (telefon, planshet, kompyuter brauzeri)
  CREATE TABLE IF NOT EXISTS push_subscriptions (
    endpoint TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`);

// ---------- Parollar ----------
function hashPassword(password) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${scryptSync(password, salt, 32).toString('hex')}`;
}
function checkPassword(password, stored) {
  if (!stored) return false;
  const [salt, hash] = stored.split(':');
  const a = scryptSync(password, Buffer.from(salt, 'hex'), 32);
  const b = Buffer.from(hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}
// Oson o'qiladigan parol (chalkash harflarsiz: 0/O, 1/l yo'q)
function generatePassword(len = 8) {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from(randomBytes(len), (b) => abc[b % abc.length]).join('');
}
// Ismdan login yasash: "Raximova Mukammalxon ..." → "raximova"
function makeLogin(name) {
  const base = name.split(/\s+/)[0].toLowerCase().replace(/[^a-z0-9]/g, '') || 'xodim';
  let login = base;
  for (let i = 2; db.prepare('SELECT 1 FROM users WHERE login = ?').get(login); i++) login = base + i;
  return login;
}

// ---------- Boshlang'ich ma'lumotlar (faqat baza bo'sh bo'lsa yoziladi) ----------
// O'zgartirsangiz: km.db faylini o'chirib, serverni qayta ishga tushiring.
if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n === 0) {
  const managers = [
    [1, "Zohidov Shohruxon Shuhratjon o'g'li (Muhammadali)"],
    [2, "Melibayev Nosir G'afurovich"],
    [3, "Nadjimitdinova Nilufar Ahmadxonovna"],
    [4, "G'iyazov Habib Hamidjonovich"],
    [5, "Karimov Abdulazizxon Raximjon o'g'li"],
  ];
  // [kategoriya nomi, menejer raqami] — manba: KM_menejerlar_kategoriyalar.xlsx
  const categories = [
    ["Avto Extiyot Qismlari bola", 1],
    ["Avto Kalonka-Magnitafon", 1],
    ["Avto Shina", 1],
    ["Buyurtma avto extiyot qisimlar", 1],
    ["Avto Diskalar", 1],
    ["Kompyuter Aksessuar", 1],
    ["Monitor", 1],
    ["Noutbuk", 1],
    ["Kompyuter", 1],
    ["Printer", 1],
    ["Stabilizator", 1],
    ["Propan", 1],
    ["Metan", 1],
    ["Dvijok", 1],
    ["Popkorn apparati", 1],
    ["Boshqa tadbirkorlik maxsuloti", 1],
    ["Kolyaska", 1],
    ["Smartfonlar", 1],
    ["Knopkali telefonlar", 1],
    ["Telefon Aksessuarlari", 1],
    ["Muz. Kolonka", 1],
    ["Tv Aksesuarlar", 1],
    ["Skuter", 1],
    ["Matorollar", 1],
    ["Samokadlar", 1],
    ["Velosipedlar", 1],
    ["Avto Extiyot Qismlari", 1],
    ["Avto Extiyot Qismlari (bola)", 1],
    ["Kacheliya mebellari", 2],
    ["Dachniy stol stullar", 2],
    ["Surilar", 2],
    ["Kamod Va Dazmol Stol", 2],
    ["Oshxona bufeti", 2],
    ["Matras", 2],
    ["Prihojka", 2],
    ["Shkaf Va Sandiqlar", 2],
    ["Spalniy Gornetur", 2],
    ["Stol Stul", 2],
    ["Yakka Kravat", 2],
    ["Gorka", 2],
    ["Poyabzal javoni (obuvnitsa)", 2],
    ["Tv Podstavka", 2],
    ["Oshxona Ugalok Va Stol", 2],
    ["Yumshoq mebellar", 2],
    ["Buyurtma mebellar (yasatiladigan)", 2],
    ["Bolalar mebellari", 2],
    ["Jurnal stoli", 2],
    ["Kompyuter Stol", 2],
    ["Ofisnoy Kreslo", 2],
    ["Gilamlar", 2],
    ["Lustralar", 2],
    ["Kiyimlar", 3],
    ["Sumka Va Portman", 3],
    ["Parfyumeriya", 3],
    ["Sushilka", 3],
    ["Dazmol Stol", 3],
    ["Idish Tovoq", 3],
    ["Dasturxon", 3],
    ["Sochiqlar", 3],
    ["Qozon", 3],
    ["Skovorodka", 3],
    ["Uy Ruzgor Buyumlari", 3],
    ["Oyinchoqlar", 3],
    ["Dekor Buyumlar", 3],
    ["Postel (yotoq anjomlari)", 3],
    ["Pokrivala (ko‘rpa-yopinchiqlar)", 3],
    ["Yostiq", 3],
    ["Detskiy Mashinalar", 3],
    ["Gaz Plita", 4],
    ["Kir Yuvish Mashina Avtomat", 4],
    ["O'rnatma Gaz Va Duxovka", 4],
    ["Vitrinniy Morozilnik", 4],
    ["Vitrinniy Xolodilnik", 4],
    ["Xolodilnik", 4],
    ["Yarim Avtomat Kir Yuvish Mash.", 4],
    ["Konditsioner", 4],
    ["Mikrotulqinlik pech", 4],
    ["Pech", 4],
    ["Pilesos", 4],
    ["Kuller", 4],
    ["Isitgich", 4],
    ["Vityajka", 4],
    ["Suv isitkich (vodonagrevatel)", 4],
    ["Blender", 4],
    ["Mikser", 4],
    ["Go‘sht maydalagich", 4],
    ["Chopper", 4],
    ["Elektr choynak", 4],
    ["Toster", 4],
    ["Aerogrill va multivarka", 4],
    ["Dazmol", 4],
    ["Bug‘li dazmol", 4],
    ["Ventilyator", 4],
    ["Havo tozalagich va namlagich", 4],
    ["Fen", 4],
    ["Soqol oporat va soch tekislagich", 4],
    ["Qahva mashinasi", 4],
    ["Kofe maydalagich", 4],
    ["Tarozi", 4],
    ["Sharbat chiqargich", 4],
    ["Boshqa mayda maishiy texnika", 4],
    ["Eshig Rom", 4],
    ["Qurilish Mollari", 4],
    ["Santexnika Anjomlari", 4],
    ["Tikuv Mashinalar", 4],
    ["Elektor Asboblar", 4],
    ["Sport Maxsulotlari", 4],
    ["Televizor", 4],
    ["B/U smartfonlar", 5],
  ];

  // Sotuvchi maslahatchilar va filiallar — manba: Sotuvchi_maslahatchilar_filiallar.xlsx
  const sellers = [
    [11, "Raximova Mukammalxon Narimonjon qizi", "F1"],
    [12, "Ashirmatov Akmaljon Azamatjon o'g'li", "F1"],
    [13, "Komilova Gulchexraxon Ikromjon qizi", "F1"],
    [14, "Nozimaxon Hayitova No'mnonjon qizi", "F1"],
    [15, "Nazirova Mahbubaxon Shavkatjon qizi", "F2"],
    [16, "Churakova Sabina Jamshedovna", "F2"],
    [17, "Egamberdiyeva Dilafruz Ziyodillo qizi", "F3"],
    [18, "Xasanova Nilufarxon Kamoliddin qizi", "F3"],
    [19, "Ergasheva Mubina Maxsudjon qizi", "F4"],
    [20, "Shuxratova Muslima Nig'matullayevna", "F4"],
    [21, "Komilova Ominaxon Toirjon qizi", "F4"],
    [22, "Axmedova Umida Odil qizi", "F5"],
    [23, "Erkinova Saida Inomjon qizi", "F5"],
    [24, "Javlonova Komila Axrorqul qizi", "F6"],
  ];
  const addUser = db.prepare('INSERT INTO users (id, name, role, branch, login) VALUES (?, ?, ?, ?, ?)');
  const addCat = db.prepare('INSERT INTO categories (name, hint, manager_id) VALUES (?, NULL, ?)');
  db.exec('BEGIN');
  managers.forEach(([id, name]) => addUser.run(id, name, 'cm', null, makeLogin(name)));
  sellers.forEach(([id, name, branch]) => addUser.run(id, name, 'seller', branch, makeLogin(name)));
  categories.forEach(([name, managerId]) => addCat.run(name, managerId));
  db.exec('COMMIT');
  // Xodimlarning parollari bo'sh — ularni admin "Xodimlar" bo'limida beradi.
}

// Bosh admin bo'lmasa — yaratamiz. Parol: KM_ADMIN_PASSWORD yoki tasodifiy (konsolga chiqadi).
if (!db.prepare("SELECT 1 FROM users WHERE role = 'admin'").get()) {
  const password = process.env.KM_ADMIN_PASSWORD || generatePassword(10);
  db.prepare("INSERT INTO users (id, name, role, login, pass_hash) VALUES (100, 'Bosh admin', 'admin', 'admin', ?)")
    .run(hashPassword(password));
  console.log('──────────────────────────────────────────');
  console.log(' Bosh admin yaratildi');
  console.log(' Login:  admin');
  console.log(` Parol:  ${password}`);
  console.log(' (Kirgandan keyin "Xodimlar" bo‘limida parolni almashtiring)');
  console.log('──────────────────────────────────────────');
}

// ---------- Yordamchi funksiyalar ----------
const STATUS_TEXT = {
  new: 'Narx kutilmoqda',
  priced: 'Narx berildi',
  buy: 'Sotib olish so‘raldi',
  done: 'Sotib olindi',
  rejected: 'Rad etildi',
};
const ROLES = ['seller', 'cm', 'admin'];

// Ikki vaqt orasidagi farq daqiqalarda (SQL ichida)
const MIN = (a, b) => `ROUND((julianday(${b}) - julianday(${a})) * 1440, 1)`;

const REQUEST_SELECT = `
  SELECT r.*, c.name AS category, s.name AS seller_name, m.name AS manager_name,
         ${MIN('r.created_at', 'r.priced_at')} AS answer_min,
         ${MIN('r.priced_at', 'r.decided_at')} AS decide_min,
         ${MIN('r.decided_at', 'r.purchased_at')} AS deliver_min
  FROM requests r
  JOIN categories c ON c.id = r.category_id
  JOIN users s ON s.id = r.seller_id
  JOIN users m ON m.id = r.manager_id`;

const TIME_FIELDS = ['created_at', 'priced_at', 'decided_at', 'purchased_at', 'updated_at', 'answer_min', 'decide_min', 'deliver_min'];
// Sotuvchi va menejerga vaqt ma'lumotlari umuman yuborilmaydi
function forUser(req, user) {
  if (!req || user.role === 'admin') return req;
  const copy = { ...req };
  for (const f of TIME_FIELDS) delete copy[f];
  return copy;
}

const publicUser = (u) => u && { id: u.id, name: u.name, role: u.role, branch: u.branch };
const getRequest = (id) => db.prepare(`${REQUEST_SELECT} WHERE r.id = ?`).get(Number(id));

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const text = (v, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function logEvent(requestId, userId, action) {
  db.prepare('INSERT INTO events (request_id, user_id, action) VALUES (?, ?, ?)').run(requestId, userId, action);
  notifyFor(requestId, action);
}

// ---------- Bildirishnomalar ----------
// Har bir bosqichda qarama-qarshi tomonga xabar boradi. Matnda vaqt yo'q (vaqt faqat adminda).
const fmtMoney = (n) => Number(n).toLocaleString('ru-RU').replace(/[\s,]/g, ' ');
function notifyFor(requestId, action) {
  const r = getRequest(requestId);
  if (!r) return;
  const n = {
    created: [r.manager_id, `Yangi so‘rov №${r.id}`, `${r.model} — ${r.seller_name}, ${r.branch}`],
    priced: [r.seller_id, `Narx keldi: №${r.id}`, `${r.model}: ${fmtMoney(r.price)} so‘m, ${r.partner}`],
    buy: [r.manager_id, `Sotib olish kerak: №${r.id}`, `${r.model} — ${r.branch} uchun buyurtma bering`],
    rejected: [r.manager_id, `Rad etildi: №${r.id}`, `${r.model} — ${r.seller_name} rad etdi`],
    purchased: [r.seller_id, `Sotib olindi: №${r.id}`, `${r.model} — ${r.manager_name} sotib oldi`],
  }[action];
  if (!n) return;
  const [userId, title, body] = n;
  db.prepare('INSERT INTO notifications (user_id, request_id, title, body) VALUES (?, ?, ?, ?)').run(userId, r.id, title, body);
  sendPush(userId);
}

// ---------- Web Push (telefon/planshet/kompyuterga, ilova yopiq bo'lsa ham) ----------
// Standart Web Push (VAPID). Xabar matni push ichida yuborilmaydi — qurilma uni serverdan o'zi oladi
// (/api/push/pending), shuning uchun shifrlash kutubxonasi kerak emas.
const b64url = (buf) => Buffer.from(buf).toString('base64url');
function vapidKeys() {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'vapid'").get();
  if (row) {
    const jwk = JSON.parse(row.value);
    return { privateKey: createPrivateKey({ key: jwk, format: 'jwk' }), publicKey: Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]) };
  }
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  db.prepare("INSERT INTO settings (key, value) VALUES ('vapid', ?)").run(JSON.stringify(privateKey.export({ format: 'jwk' })));
  return vapidKeys();
}
const VAPID = vapidKeys();
const VAPID_SUBJECT = process.env.KM_PUSH_CONTACT || 'mailto:admin@baraka.uz';

function vapidAuth(endpoint) {
  const header = b64url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64url(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: VAPID_SUBJECT }));
  const sig = sign('sha256', Buffer.from(`${header}.${claims}`), { key: VAPID.privateKey, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${header}.${claims}.${b64url(sig)}, k=${b64url(VAPID.publicKey)}`;
}

function sendPush(userId) {
  const subs = db.prepare('SELECT endpoint FROM push_subscriptions WHERE user_id = ?').all(userId);
  for (const { endpoint } of subs) {
    fetch(endpoint, { method: 'POST', headers: { Authorization: vapidAuth(endpoint), TTL: '86400', Urgency: 'high', 'Content-Length': '0' } })
      .then((res) => {
        // 404/410 — qurilma obunadan chiqqan (ilova o'chirilgan va h.k.)
        if (res.status === 404 || res.status === 410) db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint);
        else if (!res.ok) console.error(`Push yuborilmadi (${res.status}): ${new URL(endpoint).host}`);
      })
      .catch((err) => console.error('Push xatosi:', err.message));
  }
}

// Holatni o'zgartirish: faqat to'g'ri rol, to'g'ri egasi va to'g'ri bosqichda ruxsat.
function transition(req, user, { from, to, role, fields = {}, stamp, action }) {
  if (user.role !== role) throw new HttpError(403, 'Bu amal sizning rolingiz uchun emas');
  const owner = role === 'cm' ? req.manager_id : req.seller_id;
  if (owner !== user.id) throw new HttpError(403, 'Bu so‘rov sizga tegishli emas');
  if (req.status !== from) throw new HttpError(409, `So‘rov holati: «${STATUS_TEXT[req.status]}». Bu amalni bajarib bo‘lmaydi`);

  const sets = ['status = ?', "updated_at = datetime('now','localtime')", `${stamp} = datetime('now','localtime')`];
  const vals = [to];
  for (const [k, v] of Object.entries(fields)) { sets.push(`${k} = ?`); vals.push(v); }
  db.prepare(`UPDATE requests SET ${sets.join(', ')} WHERE id = ? AND status = ?`).run(...vals, req.id, from);
  logEvent(req.id, user.id, action);
  return forUser(getRequest(req.id), user);
}

// ---------- Kirish (login) ----------
const tokenHash = (t) => createHash('sha256').update(t).digest('hex');
const failedLogins = new Map(); // login → { count, until } — parol terib ko'rishdan himoya

function userFromToken(token) {
  if (!token) return null;
  return db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
                     WHERE s.token_hash = ? AND s.expires_at > datetime('now') AND u.active = 1`).get(tokenHash(token)) || null;
}

function login(body) {
  const loginName = text(body.login, 100).toLowerCase();
  const password = typeof body.password === 'string' ? body.password : '';
  const f = failedLogins.get(loginName);
  if (f && f.until > Date.now()) {
    throw new HttpError(429, `Ko‘p marta noto‘g‘ri kiritildi. ${Math.ceil((f.until - Date.now()) / 60000)} daqiqadan keyin urinib ko‘ring`);
  }
  const user = db.prepare('SELECT * FROM users WHERE login = ?').get(loginName);
  if (!user || !user.active || !checkPassword(password, user.pass_hash)) {
    const count = (f?.count || 0) + 1;
    failedLogins.set(loginName, { count, until: count >= 5 ? Date.now() + 5 * 60000 : 0 });
    if (user && user.active && !user.pass_hash) throw new HttpError(401, 'Sizga hali parol berilmagan. Adminga murojaat qiling');
    throw new HttpError(401, 'Login yoki parol noto‘g‘ri');
  }
  failedLogins.delete(loginName);
  const token = randomBytes(24).toString('hex');
  db.prepare(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, datetime('now', '+${SESSION_DAYS} days'))`)
    .run(tokenHash(token), user.id);
  db.prepare("DELETE FROM sessions WHERE expires_at <= datetime('now')").run();
  return { token, user: publicUser(user) };
}

// ---------- Admin: xodimlar ----------
function validateUser(body, existing) {
  const name = text(body.name, 200);
  const role = body.role ?? existing?.role;
  const branch = text(body.branch ?? existing?.branch ?? '', 100) || null;
  const loginName = text(body.login ?? existing?.login ?? '', 100).toLowerCase();
  if (!name) throw new HttpError(400, 'Ism-familiyani yozing');
  if (!ROLES.includes(role)) throw new HttpError(400, 'Rolni tanlang');
  if (role === 'seller' && !branch) throw new HttpError(400, 'Sotuvchi uchun filialni yozing');
  if (!/^[a-z0-9._-]{3,40}$/.test(loginName)) throw new HttpError(400, 'Login: kamida 3 ta lotin harf yoki raqam (bo‘sh joysiz)');
  const clash = db.prepare('SELECT id FROM users WHERE login = ? AND id != ?').get(loginName, existing?.id ?? -1);
  if (clash) throw new HttpError(409, `«${loginName}» logini band. Boshqasini tanlang`);
  return { name, role, branch: role === 'seller' ? branch : null, login: loginName };
}

function checkPasswordRules(p) {
  if (p.length < 6) throw new HttpError(400, 'Parol kamida 6 ta belgidan iborat bo‘lsin');
  return p;
}

// Menejerni o'chirish yoki rolini o'zgartirishdan oldin: kategoriyalari bo'sh qolmasin
function assertNoCategories(userId) {
  const n = db.prepare('SELECT COUNT(*) AS n FROM categories WHERE manager_id = ?').get(userId).n;
  if (n) throw new HttpError(409, `Bu menejerda ${n} ta kategoriya bor. Avval ularni «Kategoriyalar» bo‘limida boshqa menejerga o‘tkazing`);
}

function adminUsers() {
  return db.prepare(`SELECT u.id, u.name, u.role, u.branch, u.login, u.active, (u.pass_hash IS NOT NULL) AS has_password,
                            (SELECT COUNT(*) FROM categories c WHERE c.manager_id = u.id) AS categories
                     FROM users u ORDER BY CASE u.role WHEN 'admin' THEN 0 WHEN 'cm' THEN 1 ELSE 2 END, u.branch, u.name`).all();
}

// ---------- Admin: analitika ----------
// period: today | 7 | 30 | all  →  so'rov yuborilgan sana bo'yicha filtr
function periodStart(period) {
  if (period === 'today') return db.prepare("SELECT date('now','localtime') AS d").get().d;
  if (period === '7' || period === '30') return db.prepare(`SELECT datetime('now','localtime','-${period} days') AS d`).get().d;
  return '0000';
}

function stats(period) {
  const from = periodStart(period);
  const totals = db.prepare(`
    SELECT COUNT(*) AS total,
           COALESCE(SUM(status = 'new'), 0) AS new,
           COALESCE(SUM(status = 'priced'), 0) AS priced,
           COALESCE(SUM(status = 'buy'), 0) AS buy,
           COALESCE(SUM(status = 'done'), 0) AS done,
           COALESCE(SUM(status = 'rejected'), 0) AS rejected,
           AVG(${MIN('created_at', 'priced_at')}) AS avg_answer_min,
           AVG(${MIN('decided_at', 'purchased_at')}) AS avg_deliver_min
    FROM requests WHERE created_at >= ?`).get(from);

  const managers = db.prepare(`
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
           COALESCE(SUM(r.status = 'new'), 0) AS waiting_price,
           COALESCE(SUM(r.status = 'buy'), 0) AS waiting_purchase,
           MAX(CASE WHEN r.status = 'new' THEN ${MIN('r.created_at', "datetime('now','localtime')")} END) AS oldest_waiting_min
    FROM users u LEFT JOIN requests r ON r.manager_id = u.id AND r.created_at >= ?
    WHERE u.role = 'cm'
    GROUP BY u.id ORDER BY total DESC, u.name`).all(from);

  const sellers = db.prepare(`
    SELECT u.id, u.name, u.branch, u.active,
           COUNT(r.id) AS total,
           COALESCE(SUM(r.status IN ('buy','done')), 0) AS bought,
           COALESCE(SUM(r.status = 'rejected'), 0) AS rejected,
           COALESCE(SUM(r.status IN ('new','priced')), 0) AS open,
           AVG(${MIN('r.priced_at', 'r.decided_at')}) AS avg_decide_min
    FROM users u LEFT JOIN requests r ON r.seller_id = u.id AND r.created_at >= ?
    WHERE u.role = 'seller'
    GROUP BY u.id ORDER BY total DESC, u.branch, u.name`).all(from);

  return { period, from, totals, managers, sellers };
}

function adminRequests(q) {
  const where = ['r.created_at >= ?'];
  const vals = [periodStart(q.get('period'))];
  if (q.get('manager')) { where.push('r.manager_id = ?'); vals.push(Number(q.get('manager'))); }
  if (q.get('seller')) { where.push('r.seller_id = ?'); vals.push(Number(q.get('seller'))); }
  if (STATUS_TEXT[q.get('status')]) { where.push('r.status = ?'); vals.push(q.get('status')); }
  return db.prepare(`${REQUEST_SELECT} WHERE ${where.join(' AND ')} ORDER BY r.id DESC LIMIT 500`).all(...vals);
}

// ---------- API ----------
async function api(method, path, body, user, query) {
  if (method === 'POST' && path === '/api/login') return login(body);

  // Push kelganda qurilma (service worker) xabar matnini shu yerdan oladi.
  // Kalit — qurilmaning maxfiy obuna manzili, shuning uchun login talab qilinmaydi.
  if (method === 'POST' && path === '/api/push/pending') {
    const sub = db.prepare('SELECT user_id FROM push_subscriptions WHERE endpoint = ?').get(text(body.endpoint, 1000));
    if (!sub) return [];
    const list = db.prepare(`SELECT id, title, body, request_id FROM notifications
                             WHERE user_id = ? AND pushed = 0 AND created_at >= datetime('now','localtime','-1 day')
                             ORDER BY id DESC LIMIT 5`).all(sub.user_id);
    if (list.length) db.prepare(`UPDATE notifications SET pushed = 1 WHERE id IN (${list.map(() => '?').join(',')})`).run(...list.map((n) => n.id));
    return list;
  }

  if (!user) throw new HttpError(401, 'Avval tizimga kiring');

  if (method === 'GET' && path === '/api/me') return publicUser(user);
  if (method === 'POST' && path === '/api/logout') {
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash = ?').run(user.id, user._tokenHash);
    if (body.endpoint) db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(text(body.endpoint, 1000));
    return { ok: true };
  }

  // Ilova ichidagi bildirishnomalar: ?after=<oxirgi ko'rilgan id>
  if (method === 'GET' && path === '/api/notifications') {
    const after = Number(query.get('after'));
    if (!query.has('after')) {
      return { last_id: db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM notifications WHERE user_id = ?').get(user.id).id, items: [] };
    }
    const items = db.prepare('SELECT id, title, body, request_id FROM notifications WHERE user_id = ? AND id > ? ORDER BY id LIMIT 20').all(user.id, after || 0);
    return { last_id: items.length ? items[items.length - 1].id : after, items };
  }
  // Bitta so'rovda: ro'yxat + yangi xabarlar (Cloudflare versiyasi bilan bir xil)
  if (method === 'GET' && path === '/api/poll') {
    return {
      requests: await api('GET', '/api/requests', {}, user, query),
      notifications: await api('GET', '/api/notifications', {}, user, query),
    };
  }
  if (method === 'GET' && path === '/api/push/key') return { key: b64url(VAPID.publicKey) };
  if (method === 'POST' && path === '/api/push/subscribe') {
    const endpoint = text(body.endpoint, 1000);
    if (!/^https:\/\//.test(endpoint)) throw new HttpError(400, 'Noto‘g‘ri obuna');
    db.prepare(`INSERT INTO push_subscriptions (endpoint, user_id) VALUES (?, ?)
                ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id`).run(endpoint, user.id);
    return { ok: true };
  }
  if (method === 'GET' && path === '/api/categories') {
    return db.prepare(`SELECT c.id, c.name, c.hint, c.manager_id, u.name AS manager_name
                       FROM categories c JOIN users u ON u.id = c.manager_id ORDER BY c.name COLLATE NOCASE`).all();
  }

  // --- Admin ---
  if (path.startsWith('/api/admin/')) {
    if (user.role !== 'admin') throw new HttpError(403, 'Bu bo‘lim faqat admin uchun');

    if (method === 'GET' && path === '/api/admin/stats') return stats(query.get('period') || '30');
    if (method === 'GET' && path === '/api/admin/requests') return adminRequests(query);
    if (method === 'GET' && path === '/api/admin/users') return adminUsers();

    if (method === 'POST' && path === '/api/admin/users') {
      const u = validateUser({ ...body, login: text(body.login, 100) || makeLogin(text(body.name, 200) || 'xodim') });
      const password = body.password ? checkPasswordRules(String(body.password)) : generatePassword();
      const r = db.prepare('INSERT INTO users (name, role, branch, login, pass_hash) VALUES (?, ?, ?, ?, ?)')
        .run(u.name, u.role, u.branch, u.login, hashPassword(password));
      return { user: adminUsers().find((x) => x.id === Number(r.lastInsertRowid)), password };
    }

    let m = path.match(/^\/api\/admin\/users\/(\d+)(\/password)?$/);
    if (method === 'POST' && m) {
      const target = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(m[1]));
      if (!target) throw new HttpError(404, 'Xodim topilmadi');

      if (m[2]) { // yangi parol
        const password = body.password ? checkPasswordRules(String(body.password)) : generatePassword();
        db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(hashPassword(password), target.id);
        if (target.id !== user.id) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id); // eski kirishlar yopiladi
        return { password };
      }

      const u = validateUser({ ...target, ...body }, target);
      const active = body.active === undefined ? target.active : (body.active ? 1 : 0);
      if (target.id === user.id && (u.role !== 'admin' || !active)) throw new HttpError(409, 'O‘zingizni admin rolidan chiqara olmaysiz');
      if (target.role === 'cm' && (u.role !== 'cm' || !active)) assertNoCategories(target.id);
      db.prepare('UPDATE users SET name = ?, role = ?, branch = ?, login = ?, active = ? WHERE id = ?')
        .run(u.name, u.role, u.branch, u.login, active, target.id);
      if (!active) {
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
        db.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').run(target.id); // telefoniga xabar bormaydi
      }
      return adminUsers().find((x) => x.id === target.id);
    }

    m = path.match(/^\/api\/admin\/categories(?:\/(\d+))?$/);
    if (method === 'POST' && m) {
      const name = text(body.name, 200);
      const mgr = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'cm' AND active = 1").get(Number(body.manager_id));
      if (!mgr) throw new HttpError(400, 'Faol kategoriya menejerini tanlang');
      if (!m[1]) {
        if (!name) throw new HttpError(400, 'Kategoriya nomini yozing');
        const r = db.prepare('INSERT INTO categories (name, manager_id) VALUES (?, ?)').run(name, mgr.id);
        return { id: Number(r.lastInsertRowid) };
      }
      const cat = db.prepare('SELECT * FROM categories WHERE id = ?').get(Number(m[1]));
      if (!cat) throw new HttpError(404, 'Kategoriya topilmadi');
      db.prepare('UPDATE categories SET name = ?, manager_id = ? WHERE id = ?').run(name || cat.name, mgr.id, cat.id);
      return { id: cat.id };
    }
    throw new HttpError(404, 'Topilmadi');
  }

  // --- Sotuvchi va menejer ---
  if (method === 'GET' && path === '/api/requests') {
    if (user.role === 'admin') throw new HttpError(403, 'Admin so‘rovlarni «So‘rovlar» bo‘limida ko‘radi');
    const col = user.role === 'cm' ? 'r.manager_id' : 'r.seller_id';
    return db.prepare(`${REQUEST_SELECT} WHERE ${col} = ? ORDER BY r.updated_at DESC, r.id DESC`).all(user.id).map((r) => forUser(r, user));
  }

  if (method === 'POST' && path === '/api/requests') {
    if (user.role !== 'seller') throw new HttpError(403, 'So‘rovni faqat sotuvchi maslahatchi yuboradi');
    const cat = db.prepare('SELECT * FROM categories WHERE id = ?').get(Number(body.categoryId));
    if (!cat) throw new HttpError(400, 'Kategoriyani tanlang');
    const model = text(body.model, 200);
    if (!model) throw new HttpError(400, 'Model nomini yozing');
    const r = db.prepare(`INSERT INTO requests (seller_id, manager_id, category_id, branch, model, color, memory, details, customer)
                          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(user.id, cat.manager_id, cat.id, user.branch || '—', model,
        text(body.color, 100), text(body.memory, 100), text(body.details, 1000), text(body.customer, 200));
    logEvent(Number(r.lastInsertRowid), user.id, 'created');
    return forUser(getRequest(r.lastInsertRowid), user);
  }

  const m = path.match(/^\/api\/requests\/(\d+)\/(price|buy|reject|purchased)$/);
  if (method === 'POST' && m) {
    const req = getRequest(m[1]);
    if (!req) throw new HttpError(404, 'So‘rov topilmadi');
    switch (m[2]) {
      case 'price': {
        const price = Math.round(Number(String(body.price ?? '').replace(/[^\d.]/g, '')));
        if (!price || price <= 0) throw new HttpError(400, 'Narxni to‘g‘ri kiriting');
        const partner = text(body.partner, 200);
        if (!partner) throw new HttpError(400, 'Hamkorni yozing');
        return transition(req, user, {
          from: 'new', to: 'priced', role: 'cm', action: 'priced', stamp: 'priced_at',
          fields: { price, partner, cm_comment: text(body.comment, 1000) },
        });
      }
      case 'buy':
        return transition(req, user, { from: 'priced', to: 'buy', role: 'seller', action: 'buy', stamp: 'decided_at' });
      case 'reject':
        return transition(req, user, { from: 'priced', to: 'rejected', role: 'seller', action: 'rejected', stamp: 'decided_at' });
      case 'purchased':
        return transition(req, user, { from: 'buy', to: 'done', role: 'cm', action: 'purchased', stamp: 'purchased_at' });
    }
  }
  throw new HttpError(404, 'Topilmadi');
}

// ---------- HTTP server ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) {
      let body = {};
      if (req.method === 'POST') {
        let raw = '';
        for await (const chunk of req) { raw += chunk; if (raw.length > 1e5) throw new HttpError(413, 'Juda katta'); }
        body = raw ? JSON.parse(raw) : {};
      }
      const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const user = userFromToken(token);
      if (user) user._tokenHash = tokenHash(token);
      const data = await api(req.method, url.pathname, body, user, url.searchParams);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify(data));
    }
    // Statik fayllar
    const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (file.includes('..')) throw new HttpError(400, 'Noto‘g‘ri yo‘l');
    const content = await readFile(join(ROOT, 'public', file)).catch(() => null);
    if (!content) throw new HttpError(404, 'Topilmadi');
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' });
    res.end(content);
  } catch (err) {
    const status = err instanceof HttpError ? err.status : err instanceof SyntaxError ? 400 : 500;
    if (status === 500) console.error(err);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: status === 500 ? 'Server xatosi' : err.message }));
  }
});

server.listen(PORT, () => console.log(`KM ishga tushdi: http://localhost:${PORT}`));
