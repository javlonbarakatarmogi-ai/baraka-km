-- «Boshqa filialda bor»: menejer mahsulot qaysi filialda borligini yozadi, so'rov yopiladi (holat 'branch')
ALTER TABLE requests ADD COLUMN other_branch TEXT;
-- Kanal postidagi «Rad etish» / «Boshqa filialda bor» havolalari ochadigan izoh («qabul qildi» xabari)
ALTER TABLE requests ADD COLUMN tg_accept_msg_id INTEGER;
