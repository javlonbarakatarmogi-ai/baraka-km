// «Keladi» muddatini sanaga aylantiradi: menejer narx berganda «5 kun» deb yozgan bo'lsa,
// kelish sanasi = narx berilgan kun + 5 kun. Har kuni qolgan kun o'zi kamayadi.
// Raqam topilmasa (masalan «tez orada») — null qaytadi va matn o'zgarmasdan ko'rsatiladi.

const DAY = 86400e3;
const TZ_MS = 5 * 3600e3; // Toshkent vaqti (UTC+5)

// Toshkent bo'yicha kun raqami (soatsiz) — kunlar farqini to'g'ri sanash uchun
const dayNo = (ms) => Math.floor((ms + TZ_MS) / DAY);

// Matndan kun sonini topadi: «5 kun», «2 hafta», «1 oy», «ertaga», «bugun»
export function etaDays(comment) {
  const s = String(comment ?? '').toLowerCase();
  const m = s.match(/(\d+)\s*-?\s*(kun|hafta|oy|день|дн|недел|месяц)?/);
  if (m) {
    const n = Number(m[1]);
    if (!Number.isFinite(n) || n > 365) return null;
    const unit = m[2] || 'kun';
    if (unit.startsWith('hafta') || unit.startsWith('недел')) return n * 7;
    if (unit === 'oy' || unit.startsWith('месяц')) return n * 30;
    return n;
  }
  if (/ertaga|завтра/.test(s)) return 1;
  if (/bugun|сегодня/.test(s)) return 0;
  return null;
}

// pricedAt — «YYYY-MM-DD HH:MM:SS» (Toshkent vaqti). now — ms (sinov uchun).
// Qaytaradi: { date: 'DD.MM', left: qolgan kun (manfiy = kechikdi) } yoki null
export function etaInfo(comment, pricedAt, now = Date.now()) {
  const days = etaDays(comment);
  if (days == null || !pricedAt) return null;
  const start = Date.parse(String(pricedAt).replace(' ', 'T') + '+05:00');
  if (!Number.isFinite(start)) return null;
  const arrive = dayNo(start) + days;
  const d = new Date(arrive * DAY);
  const date = `${String(d.getUTCDate()).padStart(2, '0')}.${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  return { date, left: arrive - dayNo(now) };
}

// Kelish kuni «YYYY-MM-DD» (sotuvchi/menejerga vaqtsiz yuboriladi) yoki null
export function etaArrival(comment, pricedAt) {
  const e = etaInfo(comment, pricedAt, 0);
  if (!e) return null;
  return new Date((dayNo(0) + e.left) * DAY).toISOString().slice(0, 10);
}

const fmt = (dd, mm) => `${dd}.${mm}`;
function textOf(comment, date, left) {
  if (left == null) return { text: `Keladi: ${comment}`, late: false };
  if (left > 0) return { text: `Keladi: ${date} · ${left} kun qoldi`, late: false };
  if (left === 0) return { text: `Bugun keladi (${date})`, late: false };
  return { text: `Kechikdi: ${-left} kun (${date} edi)`, late: true };
}

// Kartochkadagi yozuv
export function etaText(comment, pricedAt, now = Date.now()) {
  const e = etaInfo(comment, pricedAt, now);
  return e ? textOf(comment, e.date, e.left) : textOf(comment);
}

// So'rov yozuvidan: admin — priced_at bilan, sotuvchi/menejer — tayyor eta_arrive bilan
export function etaFor(r, now = Date.now()) {
  if (!r.cm_comment) return null;
  if (r.priced_at) return etaText(r.cm_comment, r.priced_at, now);
  if (r.eta_arrive) {
    const [y, m, d] = r.eta_arrive.split('-');
    const left = Math.round(Date.UTC(+y, m - 1, +d) / DAY) - dayNo(now);
    return textOf(r.cm_comment, fmt(d, m), left);
  }
  return textOf(r.cm_comment);
}
