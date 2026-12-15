-- Mobil ilova: so'rov ichidagi chat va ilovadan yuklangan rasm.
-- Faqat yangi jadvallar qo'shiladi, mavjud ma'lumotlarga tegilmaydi.
CREATE TABLE IF NOT EXISTS request_messages (
  id INTEGER PRIMARY KEY,
  request_id INTEGER NOT NULL REFERENCES requests(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','+5 hours'))
);
CREATE INDEX IF NOT EXISTS idx_request_messages_req ON request_messages(request_id, id);
CREATE TABLE IF NOT EXISTS request_photos (
  request_id INTEGER PRIMARY KEY REFERENCES requests(id),
  data TEXT NOT NULL
);
