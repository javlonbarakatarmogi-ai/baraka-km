// Umumiy yordamchilar: server bilan aloqa, xabarlar, formatlash.

const TOKEN_KEY = 'km-token';
export const session = {
  get token() { return localStorage.getItem(TOKEN_KEY); },
  set token(t) { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); },
};

// Sessiya tugasa (401) — kirish oynasiga qaytaramiz
let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

export async function call(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(session.token ? { Authorization: `Bearer ${session.token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/api/login') onUnauthorized();
  if (!res.ok) throw new Error(data.error || 'Xatolik yuz berdi');
  return data;
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const money = (n) => (n == null ? '—' : Number(n).toLocaleString('ru-RU').replace(/[\s,]/g, ' ') + ' so‘m');

// Daqiqalarni o'qishga qulay ko'rinishga: 14 → "14 daq", 135 → "2 soat 15 daq"
export function duration(min) {
  if (min == null) return '—';
  const m = Math.round(Number(min));
  if (m < 1) return '1 daqiqadan kam';
  if (m < 60) return `${m} daq`;
  if (m < 1440) return `${Math.floor(m / 60)} soat${m % 60 ? ` ${m % 60} daq` : ''}`;
  const h = Math.floor((m % 1440) / 60);
  return `${Math.floor(m / 1440)} kun${h ? ` ${h} soat` : ''}`;
}

// "2026-12-05 09:41:12" → "05.12 09:41"
export const dateTime = (s) => (s ? `${s.slice(8, 10)}.${s.slice(5, 7)} ${s.slice(11, 16)}` : '—');

const $toast = document.getElementById('toast');
let toastTimer;
export function toast(msg, isError = false) {
  $toast.textContent = msg;
  $toast.className = 'toast' + (isError ? ' error' : '');
  $toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($toast.hidden = true), 4500);
}

export const STATUS = {
  new: 'Narx kutilmoqda',
  priced: 'Narx berildi',
  buy: 'Sotib olish so‘raldi',
  done: 'Mahsulot keldi',
  rejected: 'Rad etildi',
  branch: 'Boshqa filialda bor',
};

export const ROLE_TEXT = { seller: 'Sotuv maslahatchi', cm: 'Kategoriya menejeri', admin: 'Bosh admin' };
// «Sotuv maslahatchi» bilan bir xil huquqli lavozimlar (server: POSITIONS)
export const POSITION_TEXT = { contract: 'Shartnoma rasmiylashtiruvchi', agent: 'Sotuv agenti', call: 'Call operatori', branch_call: 'Filial call operatori', supervisor: 'Supervayzer', branch_head: 'Filial rahbari', dept_head: 'Bo‘lim rahbari' };
// Rol tanlovi tartibi: sotuvchi va unga tenglar, keyin menejer, admin
export const ROLE_CHOICES = { seller: ROLE_TEXT.seller, ...POSITION_TEXT, cm: ROLE_TEXT.cm, admin: ROLE_TEXT.admin };
export const roleText = (u) => (u.role === 'seller' && POSITION_TEXT[u.position]) || ROLE_TEXT[u.role] || u.role;

// Telegram bot holati: admin botni o'chirgan bo'lsa, «javob Telegramga ham boradi» kabi yozuvlar ko'rsatilmaydi
export const app = { botOff: false };
export async function loadBotState() {
  try { app.botOff = (await call('GET', '/api/bot')).off; } catch { /* eski holat qoladi */ }
}
