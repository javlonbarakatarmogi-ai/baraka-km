-- Har kategoriya menejerining o'z KM kanali. Kanal nomidagi ism bo'yicha bot menejerni o'zi topadi.
-- user_id NULL — umumiy kanal (o'z kanali yo'q menejerlar uchun). disabled = 1 — admin uzgan (avtomatik ulanmaydi).
CREATE TABLE IF NOT EXISTS km_channels (
  chat_id TEXT PRIMARY KEY,
  user_id INTEGER,
  title TEXT,
  discussion_id TEXT,
  disabled INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now','+5 hours'))
);
-- So'rov posti qaysi kanalda va izohlari qaysi muhokama guruhida
ALTER TABLE requests ADD COLUMN tg_channel_id TEXT;
ALTER TABLE requests ADD COLUMN tg_discussion_id TEXT;
-- Avval ulangan yagona kanal → umumiy kanal sifatida ko'chiriladi (nomi bo'yicha keyin menejerga biriktiriladi)
INSERT OR IGNORE INTO km_channels (chat_id, discussion_id)
  SELECT value, (SELECT value FROM settings WHERE key = 'km_discussion') FROM settings WHERE key = 'km_channel';
UPDATE requests SET tg_channel_id = (SELECT value FROM settings WHERE key = 'km_channel'),
                    tg_discussion_id = (SELECT value FROM settings WHERE key = 'km_discussion')
  WHERE tg_group_msg_id IS NOT NULL;
DELETE FROM settings WHERE key IN ('km_channel', 'km_discussion', 'km_channel_off');
