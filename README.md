# KM — kategoriya menejerlari va sotuvchi maslahatchilar uchun so'rovlar tizimi

## Ishga tushirish
Faqat Node.js 22.5 yoki yangisi kerak (boshqa kutubxona o'rnatilmaydi):

    node server.js

Keyin brauzerda: http://localhost:3000
Boshqa kompyuterlardan (bir tarmoqda): http://<server-kompyuter-IP>:3000

Birinchi ishga tushganda server konsolga **bosh admin** login va parolini chiqaradi (login: `admin`).
Parolni oldindan o'zingiz belgilamoqchi bo'lsangiz: `KM_ADMIN_PASSWORD=parolingiz node server.js`

## Rollar
- **Sotuvchi maslahatchi** — so'rov yuboradi, narx kelgach "Sotib olish" yoki "Rad etish"ni bosadi.
- **Kategoriya menejeri** — narx va hamkorni yozadi, sotib olingach "Sotib olindi"ni bosadi.
- **Bosh admin** — dashbord va analitika, xodimlar, loginlar/parollar, kategoriyalar.

Vaqt ma'lumotlari (qachon yuborildi, necha daqiqada javob berildi, qancha vaqtda yetkazildi) **faqat adminga** ko'rinadi. Sotuvchi va menejerga server ularni umuman yubormaydi.

## Jarayon
1. Sotuvchi kategoriyani tanlaydi, model, rang va boshqa ma'lumotni yozadi → "Mas'ul menejerga yuborish".
2. So'rov o'sha kategoriyaga mas'ul menejerga avtomatik tushadi ("Narx berish kerak").
3. Menejer narx va hamkorni yozib, "Javob yuborish"ni bosadi.
4. Sotuvchida "Javob keldi": **Sotib olish** yoki **Rad etish**.
   - Rad etish → so'rov yopiladi.
   - Sotib olish → menejerga "Sotib olish kerak" xabari keladi, filial ko'rsatilgan bo'ladi.
5. Menejer filial uchun buyurtma beradi va **Sotib olindi**ni bosadi.

## Admin paneli
- **Dashbord** — jami so'rovlar, sotib olindi, rad etildi, jarayonda; o'rtacha javob va yetkazish vaqti;
  har bir menejer bo'yicha: o'rtacha / eng tez / eng sekin javob, sotib olindi, rad etildi, hozir kutayotganlar;
  har bir sotuvchi bo'yicha natijalar. Davr: bugun / 7 kun / 30 kun / hammasi.
- **So'rovlar** — har bir so'rovning to'liq tarixi: yuborildi → narx berildi (necha daqiqa o'tib) → sotuvchi qarori → sotib olindi.
- **Xodimlar** — qo'shish, tahrirlash (ism, rol, filial, login), parol berish, faolsizlantirish.
  Parol faqat bir marta ko'rsatiladi — bazada shifrlangan holda saqlanadi.
- **Kategoriyalar** — mas'ul menejerni almashtirish, yangi kategoriya qo'shish.

## Bildirishnomalar
Har bir qadamda kerakli xodimga xabar keladi (ovoz + ekrandagi xabar, telefon/kompyuterda tizim xabari):
1. Sotuvchi so'rov yubordi → **menejerga** "Yangi so'rov".
2. Menejer narx berdi → **sotuvchiga** "Narx keldi".
3. Sotuvchi "Sotib olish"ni bosdi → **menejerga** "Sotib olish kerak" (yoki "Rad etildi").
4. Menejer "Sotib olindi"ni bosdi → **sotuvchiga** "Sotib olindi".

Xabar matnida vaqt yo'q. Har bir xodim o'z qurilmasida bir marta "🔔 Bildirishnomalarni yoqish" tugmasini bosadi.
Ilova yopiq bo'lsa ham xabar kelishi uchun ilova **https://** manzilda turishi shart
(oddiy `http://192.168.x.x:3000` da ilova ishlaydi, lekin tizim xabarlari ishlamaydi — 🔕).

## Internetga joylash — Cloudflare (bepul)
Ish versiyasi Cloudflare Workers + D1 bazasida ishlaydi (`cloudflare/` papkasi): bepul, server uxlamaydi,
https o'zi beriladi. **Ish manzili: https://baraka-km.baraka-dev.workers.dev**

Birinchi marta:
1. https://dash.cloudflare.com/sign-up — bepul akkaunt oching.
2. Terminalda: `wrangler login` (brauzerda "Allow" ni bosing).
3. `sh cloudflare/deploy.sh` — sayt, baza va xodimlar/kategoriyalar yuklanadi.
   Admin paroli `ADMIN_PAROL.txt` faylida (kirgach almashtiring, faylni o'chiring).

Kod o'zgarsa: `sh cloudflare/deploy.sh update`. Bazadagi ma'lumotlar saqlanib qoladi.
Bepul chegaralar (kuniga 100 000 so'rov) 20–30 xodim uchun yetarli: ilova ekranda bo'lsa har 12 soniyada,
orqa fonda daqiqada bir marta yangilanadi, qolganini push xabarlar qiladi.

Mahalliy sinov: `wrangler dev --config cloudflare/wrangler.jsonc` → http://localhost:8787
(`node server.js` ham ishlayveradi, lekin u alohida `km.db` bazasidan foydalanadi).

## Boshqa kompyuterdan (Windows, boshqa Mac)
- **Ishlatish uchun** hech narsa o'rnatish shart emas: brauzerda https://baraka-km.baraka-dev.workers.dev
  yoki Telegram bot. Barcha ma'lumot Cloudflare serverida (D1) saqlanadi.
- **Kodni o'zgartirish uchun:** kod yopiq GitHub omborida — https://github.com/javlonbarakatarmogi-ai/baraka-km.
  Claude ilovasida "Code" bo'limida shu omborni tanlang (yoki claude.ai/code), yoki Windowsda:
  `gh repo clone javlonbarakatarmogi-ai/baraka-km` → `npm i -g wrangler` → `wrangler login` → `sh cloudflare/deploy.sh update`.
- GitHub'ga **yuklanmagan** (faqat shu Mac'da, `Hujjatlar/BARAKA-KM`): `ADMIN_PAROL.txt`, `km.db`,
  `cloudflare/seed.sql`, `android/pkg/signing.keystore` va `signing-key-info.txt`. Keystore'ning zaxira nusxasini
  xavfsiz joyda (masalan, parol menejerida) saqlang — usiz APKni yangilab bo'lmaydi.

## Telegram bot
Saytdagi hamma narsa Telegram botda ham ishlaydi (kod: `cloudflare/src/bot.js`, qoidalar sayt bilan bir xil):
- **Kirish:** /start → login → parol (saytdagi bilan bir xil). Parol yozilgan xabar darhol o'chiriladi.
- **Sotuvchi:** ➕ Yangi so'rov (kategoriyani so'z bilan qidirish → model → ma'lumot → tasdiq),
  📩 Javob keldi (✅ Sotib olish / ❌ Rad etish), ⏳ Kutilmoqda, 🗂 Arxiv.
- **Menejer:** 💰 Narx berish kerak (narx → hamkor → izoh), 🛒 Sotib olish kerak (📦 Sotib olindi), ⏳ Sotuvchi javobi, 🗂 Arxiv.
- **Admin:** 📊 Dashbord (bugun/7/30 kun/hammasi), 🧾 So'nggi so'rovlar (vaqtlar bilan), 👥 Xodimlar
  (qo'shish, yangi parol), 🏷 Kategoriyalar (mas'ul menejerni almashtirish).
- Har bir bildirishnoma botga ham tugmalari bilan keladi — saytdan qilingan amallar uchun ham. Vaqt faqat adminga ko'rinadi.
- **Rasm:** yangi so'rovda mahsulot rasmini yuborish mumkin (ixtiyoriy) — menejerga rasm bilan boradi.
- **60 kunlik o'xshash javob:** sotuvchi «Yuborish»ni bosganda, shu kategoriyada oxirgi 60 kunda o'xshash mahsulotga narx
  berilgan bo'lsa, o'sha narx ko'rsatiladi: «✅ Yetarli» (so'rov ketmaydi) yoki «😕 Qoniqmadim» (menejerga yuboriladi).
  O'lcham/xotira raqamlari farq qilsa (55" va 65"), o'xshash hisoblanmaydi.
- **✋ Qabul qildim:** menejer so'rovni ko'ra boshlaganini bildiradi; sotuvchiga «Ko'rib chiqilmoqda» xabari boradi,
  adminga qabul qilish vaqti ko'rinadi.
- **🔁 Qoniqmadim:** narx kelgach sotuvchi qoniqmasa, izoh bilan so'rov menejerga qaytadi (oldingi narx saqlanadi).
- **🙅 Mijoz otkaz qildi:** narx kutilayotganda ham, narx kelgach ham; sabab tanlanadi yoki yoziladi, menejerga boradi.
- **💬 Muhokama:** kartochkadagi «Menejerga yozish / Sotuvchiga yozish» — matn, rasm, ovozli xabar qarama-qarshi tomonga yetkaziladi.
- **Admin dashbordi:** 🏆 KM reytingi (o'rtacha javob vaqti bo'yicha, qabul vaqti, 🔁 qaytarilganlar) va 🏢 filiallar kesimi.

### KM kanali (ixtiyoriy)
Har bir yangi so'rov kanalga **tugmali post** bo'lib tushadi: ✋ Qabul qildim · 💰 Narx berish · 📦 Sotib olindi.
Holat o'zgarsa post yangilanadi (🆕 → 💵 → 🛒 → ✅ / 🙅), tugmalar holatga qarab almashadi.
Har bir post ostida **izoh (comment)** yoziladi: menejer izohi sotuvchiga botda yetkaziladi, sotuvchining
«💬 Menejerga yozish» xabari post ostiga izoh bo'lib tushadi. Holat o'zgarishlari ham izohda qayd etiladi.
Tugmani faqat shu so'rovning mas'ul menejeri bosa oladi (botga kirgan bo'lishi kerak). Narx bot bilan shaxsiy chatda yoziladi.

Ulash:
1. Telegram'da kanal oching (yopiq bo'lishi mumkin).
2. Kanal sozlamalari → **Muhokama** (Discussion) → guruh yarating — izohlar shu orqali ishlaydi.
3. Botni **kanalga** admin qiling (xabar yuborish va tahrirlash huquqi).
4. Botni **muhokama guruhiga** ham qo'shib admin qiling (izohlarni o'qishi uchun).
5. Menejerlarni kanalga qo'shing.
6. Botda bosh admin: **📣 KM kanali** → «Ulash» → kanaldan istalgan postni botga forward qiling.
Kanal ulanmagan bo'lsa ham hammasi ishlaydi: muhokama menejerning shaxsiy chatiga boradi.

### Testlar
`sh cloudflare/test/run.sh` — botni soxta Telegram server va mahalliy baza bilan to'liq sinaydi (haqiqiy Telegram kerak emas).
Har o'zgarishdan keyin ishga tushiring.
- Admin xodimga yangi parol bersa yoki uni faolsizlantirsa, xodim botdan ham chiqariladi.

Ulash (bir marta): @BotFather → /newbot → tokenni oling →
`wrangler secret put TG_BOT_TOKEN --config cloudflare/wrangler.jsonc` → admin sifatida
`POST /api/admin/telegram/setup` (webhook va buyruqlar menyusi o'rnatiladi). `TG_WEBHOOK_SECRET` allaqachon o'rnatilgan.

## Telefon / planshet / kompyuterga o'rnatish
Ilova PWA: https manzilda ochilgach Chrome "Ilovani o'rnatish" (yoki "⬇ O'rnatish" tugmasi) taklif qiladi —
BARAKA ikonkasi bilan alohida ilova bo'lib o'rnatiladi. iPhone/iPad: Safari → Ulashish → "Bosh ekranga qo'shish" (iOS 16.4+).

**Tayyor APK:** `android/BARAKA-KM.apk` (paket: `uz.baraka.km`). Planshet/telefonga yuborib o'rnating
("Noma'lum manbalardan o'rnatish"ga ruxsat berish kerak bo'ladi). `android/pkg/signing.keystore` va
`signing-key-info.txt` ni xavfsiz joyda saqlang — keyingi versiyalar va Google Play uchun shu kalit kerak.
Saytdagi `public/.well-known/assetlinks.json` ilovani manzil satrisiz, to'liq ekranda ochadi.

Yangi APK kerak bo'lsa: Cloudflare'ga joylangach, https://www.pwabuilder.com saytiga workers.dev manzilini kiritib,
"Android" paketini yuklab olinadi (yoki `bubblewrap` bilan). APK ichida aynan shu sayt ochiladi,
shuning uchun server yangilansa, APKni qayta tarqatish shart emas.

## Sozlash
Boshlang'ich xodimlar va kategoriyalar `server.js`dagi "Boshlang'ich ma'lumotlar" bo'limida (Excel fayllardan olingan).
Ular faqat baza birinchi yaratilganda yoziladi. Keyingi o'zgarishlarni admin panelidan qiling.

Ma'lumotlar `km.db` (SQLite) faylida saqlanadi. Bu faylni o'chirsangiz, barcha so'rovlar va parollar yo'qoladi.

## Hozircha yo'q (keyingi bosqich)
- Hisobotni Excelga yuklab olish
- Filiallar qoldig'i hisobotini yuklash va boshqa filialdagi tovarni ko'rsatish (qoldiq faylining haqiqiy namunasi kerak)
