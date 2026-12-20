-- «Mahsulot keldi» ustuni: sotuvchi mijozga berdi yoki brak topdi.
-- Faqat yangi maydon va jadval qo'shiladi, mavjud ma'lumotlarga tegilmaydi.
ALTER TABLE requests ADD COLUMN delivered_at TEXT;        -- sotuvchi «Mijozga berildi» bosgan vaqt (jarayon yakunlandi)
ALTER TABLE requests ADD COLUMN defect_note TEXT;         -- brak tavsifi (sotuvchi yozadi, majburiy)
ALTER TABLE requests ADD COLUMN defect_at TEXT;           -- brak belgilangan vaqt
ALTER TABLE requests ADD COLUMN defect_closed_at TEXT;    -- menejer brakni yopdi (qaytarildi)
ALTER TABLE requests ADD COLUMN defect_count INTEGER NOT NULL DEFAULT 0; -- necha marta brak chiqqan (almashtirilsa ham hisobda qoladi)
CREATE TABLE IF NOT EXISTS defect_photos (
  id INTEGER PRIMARY KEY,
  request_id INTEGER NOT NULL REFERENCES requests(id),
  data TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','+5 hours'))
);
CREATE INDEX IF NOT EXISTS idx_defect_photos_req ON defect_photos(request_id, id);
