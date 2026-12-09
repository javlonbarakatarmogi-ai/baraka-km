-- Sotuvchi «Sotib olish» bosgach, menejer tasdiqlaydi: mahsulot sotib olinmoqda (holat 'buy' qoladi)
ALTER TABLE requests ADD COLUMN buy_confirmed_at TEXT;
