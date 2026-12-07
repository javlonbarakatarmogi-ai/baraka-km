-- KM — Cloudflare D1 jadvallari. Vaqt Toshkent bo'yicha (UTC+5) yoziladi.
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
  created_at TEXT NOT NULL DEFAULT (datetime('now','+5 hours')),
  priced_at TEXT,
  decided_at TEXT,
  purchased_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now','+5 hours'))
);
CREATE INDEX IF NOT EXISTS requests_manager ON requests(manager_id);
CREATE INDEX IF NOT EXISTS requests_seller ON requests(seller_id);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY,
  request_id INTEGER NOT NULL REFERENCES requests(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  action TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT (datetime('now','+5 hours'))
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  request_id INTEGER REFERENCES requests(id),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  pushed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','+5 hours'))
);
CREATE INDEX IF NOT EXISTS notifications_user ON notifications(user_id, id);
CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now','+5 hours'))
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- Parol terib ko'rishdan himoya: 5 marta xato → 5 daqiqa kutish
CREATE TABLE IF NOT EXISTS login_attempts (login TEXT PRIMARY KEY, count INTEGER NOT NULL, until INTEGER NOT NULL);
-- Telegram bot: qaysi chat qaysi xodimga tegishli va suhbat holati (masalan, narx yozilyapti)
CREATE TABLE IF NOT EXISTS tg_links (
  chat_id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now','+5 hours'))
);
CREATE INDEX IF NOT EXISTS tg_links_user ON tg_links(user_id);
CREATE TABLE IF NOT EXISTS tg_state (
  chat_id INTEGER PRIMARY KEY,
  state TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT (datetime('now','+5 hours'))
);
