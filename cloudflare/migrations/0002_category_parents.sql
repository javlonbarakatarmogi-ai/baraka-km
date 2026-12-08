-- Telegram bot uchun: kategoriyalar ota → bola ko'rinishida, menejer telefoni (data/Kategoriyalar.xlsx).
-- Sayt bu ustunlarni ishlatmaydi. Ota kategoriyasi yo'q kategoriya botda «Boshqa» guruhida chiqadi.
ALTER TABLE categories ADD COLUMN parent TEXT;
ALTER TABLE users ADD COLUMN phone TEXT;
UPDATE categories SET parent = 'Avto Extiyot Qismlari' WHERE name COLLATE NOCASE IN ('Avto Extiyot Qismlari bola', 'Avto Kalonka-Magnitafon', 'Avto Shina', 'Buyurtma avto extiyot qisimlar', 'Avto Diskalar');
UPDATE categories SET parent = 'Hovli uchun Mebellari' WHERE name COLLATE NOCASE IN ('Kacheliya mebellari', 'Dachniy stol stullar', 'Surilar');
UPDATE categories SET parent = 'Kiyim va Parfyumeriya' WHERE name COLLATE NOCASE IN ('Kiyimlar', 'Sumka Va Portman', 'Parfyumeriya');
UPDATE categories SET parent = 'Kompyuter va Ofis Texnikasi' WHERE name COLLATE NOCASE IN ('Kompyuter Aksessuar', 'Monitor', 'Noutbuk', 'Kompyuter', 'Printer');
UPDATE categories SET parent = 'Maishiy Texnika' WHERE name COLLATE NOCASE IN ('Gaz Plita', 'Kir Yuvish Mashina Avtomat', 'O''rnatma Gaz Va Duxovka', 'Vitrinniy Morozilnik', 'Vitrinniy Xolodilnik', 'Xolodilnik', 'Yarim Avtomat Kir Yuvish Mash.', 'Konditsioner', 'Mikrotulqinlik pech', 'Pech', 'Pilesos', 'Kuller', 'Isitgich', 'Vityajka', 'Suv isitkich (vodonagrevatel)');
UPDATE categories SET parent = 'Mayda Maishiy Texnika' WHERE name COLLATE NOCASE IN ('Blender', 'Mikser', 'Go‘sht maydalagich', 'Chopper', 'Elektr choynak', 'Toster', 'Aerogrill va multivarka', 'Dazmol', 'Bug‘li dazmol', 'Ventilyator', 'Havo tozalagich va namlagich', 'Fen', 'Soqol oporat va soch tekislagich', 'Qahva mashinasi', 'Kofe maydalagich', 'Tarozi', 'Sushilka', 'Dazmol Stol', 'Sharbat chiqargich', 'Boshqa mayda maishiy texnika');
UPDATE categories SET parent = 'Mebellar' WHERE name COLLATE NOCASE IN ('Kamod Va Dazmol Stol', 'Oshxona bufeti', 'Matras', 'Prihojka', 'Shkaf Va Sandiqlar', 'Spalniy Gornetur', 'Stol Stul', 'Yakka Kravat', 'Gorka', 'Poyabzal javoni (obuvnitsa)', 'Tv Podstavka', 'Oshxona Ugalok Va Stol', 'Yumshoq mebellar', 'Buyurtma mebellar (yasatiladigan)');
UPDATE categories SET parent = 'Ofis va Bolalar Mebellari' WHERE name COLLATE NOCASE IN ('Bolalar mebellari', 'Jurnal stoli', 'Kompyuter Stol', 'Ofisnoy Kreslo');
UPDATE categories SET parent = 'Oshxona Buyumlari' WHERE name COLLATE NOCASE IN ('Idish Tovoq', 'Dasturxon', 'Sochiqlar', 'Qozon', 'Skovorodka', 'Uy Ruzgor Buyumlari');
UPDATE categories SET parent = 'Qurilish va Santexnika' WHERE name COLLATE NOCASE IN ('Eshig Rom', 'Qurilish Mollari', 'Santexnika Anjomlari');
UPDATE categories SET parent = 'Savdo va ishlab chiqarish uskunalari' WHERE name COLLATE NOCASE IN ('Tikuv Mashinalar', 'Elektor Asboblar', 'Stabilizator', 'Propan', 'Metan', 'Dvijok', 'Popkorn apparati', 'Boshqa tadbirkorlik maxsuloti');
UPDATE categories SET parent = 'Sport va bolalar uchun' WHERE name COLLATE NOCASE IN ('Detskiy Mashinalar', 'Sport Maxsulotlari', 'Kolyaska', 'Oyinchoqlar');
UPDATE categories SET parent = 'Telefon va Aksessuar' WHERE name COLLATE NOCASE IN ('Smartfonlar', 'Knopkali telefonlar', 'Telefon Aksessuarlari', 'B/U smartfonlar');
UPDATE categories SET parent = 'Televizorlar va videotexnikalar' WHERE name COLLATE NOCASE IN ('Televizor', 'Muz. Kolonka', 'Tv Aksesuarlar');
UPDATE categories SET parent = 'Uy Bezagi uchun' WHERE name COLLATE NOCASE IN ('Dekor Buyumlar', 'Postel (yotoq anjomlari)', 'Pokrivala (ko‘rpa-yopinchiqlar)', 'Yostiq', 'Gilamlar', 'Lustralar');
UPDATE categories SET parent = 'Velosipedlar, skuterlar va motorollerlar' WHERE name COLLATE NOCASE IN ('Skuter', 'Matorollar', 'Samokadlar', 'Velosipedlar');
UPDATE categories SET parent = 'Avto Extiyot Qismlari' WHERE parent IS NULL AND name LIKE 'Avto Extiyot Qismlari%';
UPDATE users SET phone = '+998 33 150 32 32' WHERE login = 'zohidov' AND phone IS NULL;
UPDATE users SET phone = '+998 90 305 47 10' WHERE login = 'melibayev' AND phone IS NULL;
UPDATE users SET phone = '+998 91 689 89 07' WHERE login = 'nadjimitdinova' AND phone IS NULL;
UPDATE users SET phone = '+998 90 293 21 11' WHERE login = 'giyazov' AND phone IS NULL;
