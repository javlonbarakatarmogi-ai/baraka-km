-- Telegram bot uchun qo'shimchalar (mavjud ma'lumotlar saqlanadi, faqat ustunlar qo'shiladi).
-- Qo'llash: wrangler d1 migrations apply baraka-km --remote

-- Mijoz otkazi sababi
ALTER TABLE requests ADD COLUMN reject_reason TEXT;
-- «Qoniqmadim»: sotuvchi narxdan qoniqmasa so'rov menejerga qaytadi, oldingi narx saqlanadi
ALTER TABLE requests ADD COLUMN reopen_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE requests ADD COLUMN reopen_note TEXT;
ALTER TABLE requests ADD COLUMN reopened_at TEXT;
ALTER TABLE requests ADD COLUMN prev_price INTEGER;
ALTER TABLE requests ADD COLUMN prev_partner TEXT;
-- Menejer «✋ Qabul qildim» bosgan vaqt
ALTER TABLE requests ADD COLUMN accepted_at TEXT;
-- Mahsulot rasmi (Telegram file_id)
ALTER TABLE requests ADD COLUMN photo_file_id TEXT;
-- KM guruhidagi mavzu (topic) va kartochka xabari
ALTER TABLE requests ADD COLUMN tg_thread_id INTEGER;
ALTER TABLE requests ADD COLUMN tg_group_msg_id INTEGER;
CREATE INDEX IF NOT EXISTS requests_thread ON requests(tg_thread_id);
CREATE INDEX IF NOT EXISTS requests_cat_priced ON requests(category_id, priced_at);
