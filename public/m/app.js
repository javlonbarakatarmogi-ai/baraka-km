// BARAKA KM — mobil ilova (test). Sayt bilan bir xil server va baza: bu yerdagi har bir amal saytda ham ko'rinadi.
// Ekranlar: kirish → so'rovlar ro'yxati → so'rov sahifasi (tugmalar) → chat; sotuvchi uchun «Yangi so'rov»; bildirishnomalar; profil.
// Telegram bot bu test manzilga ulanmagan — bu yerdagi amallar botga xabar yubormaydi.

import { call, esc, money, toast, session, setUnauthorizedHandler, roleText } from '../lib.js';
import { etaFor } from '../eta.js';
import { renderBoard, boardBusy, cardAction, openDefectPhotos } from '../board.js';
import { initServiceWorker, permissionState, enableNotifications, syncPush, currentEndpoint, canInstall, install, onNotifyChange, pushError } from '../notify.js';

const $app = document.getElementById('app');
const S = {
  user: null, cats: [], reqs: [], json: '', lastNotif: null, unread: 0,
  view: 'list', tab: null, id: null, sheet: null, photo: null, msgs: {}, photos: {}, sug: {},
};

// ---------- Holatlar ----------
const isCm = () => S.user?.role === 'cm';
function st(r) {
  if (r.status === 'new') return r.accepted ? ['acc', 'Qabul qilindi'] : ['new', isCm() ? 'Yangi' : 'Narx kutilmoqda'];
  if (r.status === 'priced') return ['priced', isCm() ? 'Narx berildi' : 'Narx keldi'];
  if (r.status === 'buy') return r.confirmed ? ['buy', 'Sotib olishda'] : ['wait', isCm() ? 'Tasdiqlang' : 'Tasdiq kutilmoqda'];
  if (r.status === 'done') return r.delivered ? ['done', 'Mijozga berildi'] : r.defect ? ['rejected', r.defect_closed ? 'Brak — yopildi' : 'Brak'] : ['buy', 'Mahsulot keldi'];
  if (r.status === 'rejected') return ['rejected', 'Rad etildi'];
  return ['branch', 'Boshqa filialda'];
}
// Ustunlar — saytdagi Doska bilan bir xil (public/board.js → COLUMNS)
const COLS = [
  { id: 'new', t: 'Yangi murojaat', color: '#e8b923', f: (r) => r.status === 'new' && !r.accepted },
  { id: 'accepted', t: 'Qabul qilindi', color: '#93b4f7', f: (r) => r.status === 'new' && r.accepted },
  { id: 'priced', t: 'Narx berildi', color: '#1d4ed8', f: (r) => r.status === 'priced' || (r.status === 'buy' && !r.confirmed) },
  { id: 'buy', t: 'Sotib olishda', color: '#e5673b', f: (r) => r.status === 'buy' && r.confirmed },
  { id: 'rejected', t: 'Rad etilgan', color: '#c7393a', f: (r) => r.status === 'rejected' },
  { id: 'branch', t: 'Boshqa filialda bor', color: '#7c3aed', f: (r) => r.status === 'branch' },
];
const colOf = (r) => COLS.find((c) => c.f(r))?.id;
// Kartadagi holat yozuvi — saytdagi Doska bilan bir xil
const STATE_TEXT = { new: '<span class="wait">⏳ qabul kutilmoqda</span>', accepted: '✋ menejer ko‘rib chiqyapti', priced: '💵 narx berildi',
  rejected: '🚫 rad etildi', branch: '📍 boshqa filialda bor' };
const find = (id) => S.reqs.find((r) => r.id === id);
const dm = (d) => (d ? `${d.slice(8, 10)}.${d.slice(5, 7)}` : '');
// Menejer chatda «F3 da bor» kabi yozsa — kartani «Boshqa filialda bor»ga o'tkazishni taklif qilamiz (bot bilan bir xil qoida)
const looksBranch = (t) => !t.includes('?') && t.length <= 80 && (/(^|[\s(])F\s*-?\d{1,3}(?=$|[^\d])/i.test(t) || /filial/i.test(t));

// ---------- Umumiy qismlar ----------
// Sariq «TEST» chizig'i faqat test manzilda (baraka-km-test) ko'rinadi
const IS_TEST = /-test\./.test(location.hostname);
const APP_NAME = IS_TEST ? 'KM test' : 'BARAKA KM';
// Kompyuter versiyasi: asosiy saytda — shu manzilning o'zi (?desktop=1), test manzilda — asosiy sayt
const DESKTOP_URL = IS_TEST ? 'https://baraka-km.baraka-dev.workers.dev/?desktop=1' : '/?desktop=1';
const testbar = IS_TEST ? '<div class="testbar">TEST ilova · sayt bilan bir xil baza · Telegram botga xabar bormaydi</div>' : '';
function top(title, sub, back) {
  return `<div class="top"><div class="row">${back ? '<button class="ib" data-back aria-label="Orqaga">‹</button>' : ''}
    <div class="t">${title}${sub ? `<div class="s">${sub}</div>` : ''}</div>
    ${back ? '' : `<button class="ib" data-go="notes" aria-label="Bildirishnomalar">🔔${S.unread ? `<i>${S.unread}</i>` : ''}</button>`}</div></div>`;
}
function nav() {
  const b = (v, ic, t, extra = '') => `<button class="${S.view === v ? 'on' : ''}" data-go="${v}"><b>${ic}</b>${t}${extra}</button>`;
  return `<nav class="nav">${b('list', '☰', 'So‘rovlar')}${!isCm() ? '<button class="plus" data-go="new"><b>+</b>Yangi</button>' : ''}
    ${b('notes', '🔔', 'Xabarlar', S.unread ? `<i>${S.unread}</i>` : '')}${b('me', '👤', 'Profil')}</nav>`;
}

// ---------- Kirish ----------
function vLogin(msg = '') {
  $app.innerHTML = `${testbar}<div class="login"><form id="flogin">
    <div class="brand"><img src="/logo.svg" alt=""><b>BARAKA KM</b></div>
    <h1>Kirish</h1><p>Saytdagi login va parolingiz bilan kiring.</p>
    <label for="lg">Login</label><input class="in" id="lg" name="login" autocomplete="username" autocapitalize="none" spellcheck="false" required>
    <label for="pw">Parol</label><input class="in" id="pw" name="password" type="password" autocomplete="current-password" required>
    <div class="err" id="lerr">${esc(msg)}</div>
    <button class="btn pri" style="margin-top:10px">Kirish</button></form></div>`;
}

// ---------- Ro'yxat ----------
function card(r) {
  const col = colOf(r);
  const state = col === 'buy' ? '✅ tasdiqlandi, xarid' : r.status === 'buy' ? '🛒 tasdiq kutilmoqda' : STATE_TEXT[col] || '';
  const who = isCm() ? `${esc(r.seller_name)} · ${esc(r.branch)}` : `Menejer: ${esc(r.manager_name)}`;
  const chose = r.status === 'buy' && !r.confirmed;
  // «Narx berildi» va «Sotib olishda»: menejer yozgan muddatdan kelish sanasi va qolgan kun (qora, qalin)
  const eta = col === 'priced' || col === 'buy' ? etaFor(r) : null;
  return `<button class="kcard" data-open="${r.id}">
    <div class="kc-title">№${r.id} · ${esc(r.model)}</div>
    ${r.created_day ? `<div class="kc-date">${dm(r.created_day)}</div>` : ''}
    <div class="kc-state">${state}</div>
    <div class="kc-who">${who}</div>
    ${r.price != null ? `<div class="kc-price">${money(r.price)}${r.cm_comment && col !== 'buy' ? ` <span>· ${esc(r.cm_comment)}</span>` : ''}</div>` : ''}
    ${eta ? `<div class="kc-eta${eta.late ? ' late' : ''}">⏱ ${esc(eta.text)}</div>` : ''}
    ${r.status === 'rejected' ? `<div class="kc-reason">Sabab: ${r.reject_reason ? esc(r.reject_reason) : '<i>yozilmagan</i>'}</div>` : ''}
    ${r.status === 'branch' && r.other_branch ? `<div class="kc-branch">📍 Filial: <b>${esc(r.other_branch)}</b>${!isCm() ? ' — menejerdan so‘rab oling' : ''}</div>` : ''}
    ${chose ? `<div class="kc-chose">🛒 Sotuvchi «Sotib olish»ni bosdi${!isCm() ? ' — menejer tasdig‘i kutilmoqda' : ' — «Sotib olishda»ga o‘tkazing'}</div>` : ''}
    <div class="kc-foot">${esc(r.category)}</div></button>`;
}
function pushBanner() {
  if (!IS_PHONE) return ''; // kompyuterda bildirishnoma asosiy saytdan
  const p = permissionState();
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (p === 'default') return '<button class="alert pushb" data-enable>🔔 Bildirishnomalarni yoqing — yangi xabar telefonga keladi (bosing)</button>';
  if (p === 'unsupported' && ios && !standalone) return '<div class="alert">📲 Bildirishnoma uchun: Safari → «Ulashish» ⬆️ → «Bosh ekranga qo‘shish», keyin ilovani bosh ekrandan oching</div>';
  if (p === 'denied') return `<div class="alert">🔕 Bildirishnomalar bloklangan: telefon Sozlamalari → ${APP_NAME} → Bildirishnomalar → ruxsat bering</div>`;
  return '';
}
// So'rovlar — saytdagi Doskaning o'zi (public/board.js): ustunlar, kartalar, surish qoidalari va savollar bir xil.
// Telefonda: ustunlar chapga-o'ngga suriladi, kartani bosib turib boshqa ustunga sudraladi yoki «➜ Ko‘chirish».
function vList() {
  return testbar + top(isCm() ? 'So‘rovlar' : 'Mening so‘rovlarim', `${esc(S.user.name)} · ${esc(roleText(S.user))}${S.user.branch ? ' · ' + esc(S.user.branch) : ''}`) +
    `<div class="body listbody">${pushBanner()}<div class="mboard" id="mboard"></div></div>` + nav();
}
S.boardUi = { open: new Set(), more: new Set(), date: '', branch: '' };
// Sana filtri uchun kalendar (pastdan ochiladi). Hech narsa oldindan tanlanmaydi — xodim kunni o'zi bosadi.
// Zakaz tushgan kunlar ostida nuqta va soni ko'rsatiladi.
const MONTHS = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];
function openCalendar(current, onPick) {
  const today = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10); // Toshkent vaqti
  let [y, m] = (current || today).split('-').map(Number);
  const counts = {};
  for (const r of S.reqs) { const d = (r.created_day || '').slice(0, 10); if (d) counts[d] = (counts[d] || 0) + 1; }
  const el = document.createElement('div');
  el.id = 'calpick';
  const pad = (n) => String(n).padStart(2, '0');
  const draw = () => {
    const first = new Date(Date.UTC(y, m - 1, 1));
    const lead = (first.getUTCDay() + 6) % 7; // dushanbadan boshlanadi
    const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const cells = [];
    for (let i = 0; i < lead; i++) cells.push('<span></span>');
    for (let d = 1; d <= days; d++) {
      const key = `${y}-${pad(m)}-${pad(d)}`;
      const n = counts[key];
      cells.push(`<button type="button" class="cd${key === current ? ' sel' : ''}${key === today ? ' today' : ''}${n ? ' has' : ''}" data-day="${key}">${d}${n ? `<i>${n}</i>` : ''}</button>`);
    }
    el.innerHTML = `<div class="shbg" data-calclose></div><div class="sheet calsheet" role="dialog" aria-modal="true"><div class="grip"></div>
      <div class="calhead"><button type="button" class="ib cnav" data-cal="-1" aria-label="Oldingi oy">‹</button><b>${MONTHS[m - 1]} ${y}</b><button type="button" class="ib cnav" data-cal="1" aria-label="Keyingi oy">›</button></div>
      <div class="calgrid wk">${['Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh', 'Ya'].map((w) => `<span>${w}</span>`).join('')}</div>
      <div class="calgrid">${cells.join('')}</div>
      <div class="hint">Raqam ostidagi son — o‘sha kuni tushgan zakazlar</div>
      <div class="stk" style="margin-top:12px">${current ? '<button type="button" class="btn gh" data-calclear>✕ Filtrni olib tashlash</button>' : ''}<button type="button" class="btn gh" data-calclose>Bekor qilish</button></div></div>`;
  };
  draw();
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cal],[data-day],[data-calclose],[data-calclear]'); if (!b) return;
    e.stopPropagation();
    if (b.dataset.cal) { m += Number(b.dataset.cal); if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; } return draw(); }
    el.remove();
    if (b.dataset.day) onPick(b.dataset.day);
    else if ('calclear' in b.dataset) onPick('');
  });
  document.body.appendChild(el);
}
function mountBoard() {
  const el = document.getElementById('mboard');
  if (!el) return;
  const keep = el.querySelector('.kboard')?.scrollLeft || S.boardScroll || 0;
  renderBoard(el, S.reqs, {
    role: S.user.role, showTimes: false, ui: S.boardUi,
    hint: 'Kartani boshqa ustunga o‘tkazish — «➜ Ko‘chirish» tugmasi. Kartani bossangiz — to‘liq ochiladi.',
    reload: () => refresh(true),
    onOpen: (id) => { S.boardScroll = el.querySelector('.kboard')?.scrollLeft || 0; go('detail', { id }); },
    pickDate: openCalendar,
    onChat: (id) => { S.boardScroll = el.querySelector('.kboard')?.scrollLeft || 0; go('chat', { id }); },
  });
  const kb = el.querySelector('.kboard');
  if (kb) { kb.scrollLeft = keep; kb.addEventListener('scroll', () => { S.boardScroll = kb.scrollLeft; }, { passive: true }); }
}

// ---------- Yangi so'rov (sotuvchi) ----------
function vNew() {
  return testbar + top('Yangi so‘rov', '', true) + `<form class="body" id="fnew">
    <label>Kategoriya *</label><input type="hidden" name="categoryId" id="catid">
    <button type="button" class="in catbtn" data-catpick><span id="catname">Kategoriyani tanlang</span><b>›</b></button>
    <div class="hint" id="mgr">Bosing — ota kategoriyalar ro‘yxati chiqadi</div>
    <label for="model">Model *</label><input class="in" id="model" name="model" maxlength="200" placeholder="Masalan: iPhone 16 Pro" autocomplete="off">
    <label for="details">Qo‘shimcha izoh</label><textarea class="in" id="details" name="details" maxlength="1000" placeholder="Rangi, xotira, soni, holati, muddati"></textarea>
    <label>Rasm</label><div id="ph">${photoBox()}</div>
    <div class="err" id="nerr"></div></form>
    <div class="btm"><button class="btn pri" data-send-new>Menejerga yuborish</button></div>`;
}
// Kategoriya tanlash — botdagi kabi: avval ota kategoriyalar, keyin ichidagilar. Yuqorida qidiruv.
const OTHER = 'Boshqa';
const parentOf = (c) => (c.parent || '').trim() || OTHER;
function catPicker(parent, q = '') {
  const norm = (x) => x.toLowerCase().replace(/[‘’ʻʼ`']/g, '');
  let body;
  if (q) {
    const list = S.cats.filter((c) => norm(`${c.parent || ''} ${c.name}`).includes(norm(q)));
    body = list.length ? list.map((c) => `<button type="button" class="catrow" data-cat="${c.id}">${esc(c.name)}<small>${esc(parentOf(c))}</small></button>`).join('') : '<div class="empty">Topilmadi</div>';
  } else if (parent) {
    const kids = S.cats.filter((c) => parentOf(c) === parent);
    const mgrs = [...new Set(kids.map((k) => k.manager_name))].join(', ');
    body = `<button type="button" class="catrow back" data-catback>‹ Orqaga</button><div class="catgrp">🗂 <b>${esc(parent)}</b><small>Kategoriya menejeri: ${esc(mgrs)}</small></div>
      ${kids.map((c) => `<button type="button" class="catrow" data-cat="${c.id}">${esc(c.name)}</button>`).join('')}`;
  } else {
    const parents = [...new Set(S.cats.map(parentOf))].sort((a, b) => (a === OTHER) - (b === OTHER) || a.localeCompare(b));
    body = `<div class="catgrid">${parents.map((p) => `<button type="button" class="catp" data-parent="${esc(p)}">${esc(p)}</button>`).join('')}</div>`;
  }
  return body;
}
function openCatPicker() {
  const el = document.createElement('div');
  el.id = 'catpick';
  el.innerHTML = `<div class="shbg" data-catclose></div><div class="sheet catsheet" role="dialog" aria-modal="true"><div class="grip"></div>
    <h3>🗂 Kategoriyani tanlang</h3><input class="in" type="search" id="catq" placeholder="Yoki qidiring: televizor, smartfon…" autocomplete="off" style="margin:8px 0 10px">
    <div id="catbody">${catPicker(null)}</div></div>`;
  document.body.appendChild(el);
}
const photoBox = () => `${S.photo ? `<img class="thumb" src="${S.photo}" alt="Tanlangan rasm">` : ''}
  <label class="photo">📷 ${S.photo ? 'Boshqa rasm tanlash' : 'Suratga olish yoki galereyadan'}<input type="file" accept="image/*" id="photo"></label>`;

// ---------- So'rov sahifasi ----------
function vDetail() {
  const r = find(S.id);
  if (!r) { S.view = 'list'; return vList(); }
  const [k, t] = st(r);
  const cm = isCm();
  let info = '', btns = '';
  if (r.price != null && ['priced', 'buy', 'done'].includes(r.status)) {
    const eta = ['priced', 'buy'].includes(r.status) ? etaFor(r) : null;
    info = `<div class="big">${money(r.price)}</div>${eta ? `<div class="kc-eta d${eta.late ? ' late' : ''}">⏱ ${esc(eta.text)}</div>` : ''}${r.partner ? `<div class="kv"><span>Hamkor</span><b>${esc(r.partner)}</b></div>` : ''}${r.cm_comment ? `<div class="kv"><span>Izoh</span><b>${esc(r.cm_comment)}</b></div>` : ''}`;
  }
  if (r.status === 'branch') info = `<div class="note" style="background:var(--v50);color:#4c1d95">📍 ${esc(r.other_branch)}<small>Sotuvchi mahsulotni o‘sha filialdan so‘rab oladi</small></div>`;
  if (r.status === 'rejected') info = `<div class="note" style="background:var(--r50);color:var(--red)">🚫 Rad etildi${r.reject_reason ? `: ${esc(r.reject_reason)}` : ''}</div>`;
  if (r.status === 'buy' && !r.confirmed) info += `<div class="note" style="background:var(--b50);color:var(--blue)">🛒 Sotuvchi «Sotib olish»ni bosdi${cm ? ' — tasdiqlang' : ' — menejer tasdig‘i kutilmoqda'}</div>`;
  if (r.status === 'buy' && r.confirmed) info += `<div class="note" style="background:var(--o50);color:var(--orange)">🛒 Sotib olish jarayonida · filial: ${esc(r.branch)}</div>`;
  // «Mahsulot keldi»: mijozga berildi / brak
  if (r.status === 'done' && r.delivered) info += '<div class="note" style="background:var(--gr50);color:var(--green)">✅ Mijozga berildi — jarayon yakunlandi</div>';
  if (r.status === 'done' && r.defect) info += `<div class="note" style="background:var(--r50);color:var(--red)">⚠️ Brak${r.defect_closed ? ' — yopildi (qaytarildi)' : ''}: ${esc(r.defect_note || '')}${r.defect_photos ? `<small><button type="button" class="linkbtn" data-defphotos>📷 ${r.defect_photos} ta rasmni ko‘rish</button></small>` : ''}</div>`;
  if (r.status === 'done' && !r.delivered && !r.defect) info += `<div class="note" style="background:var(--gr50);color:var(--green)">📦 Mahsulot do‘konga keldi${cm ? ' — sotuvchi mijozga beradi' : ' — mijozga bering yoki brak bo‘lsa belgilang'}</div>`;
  if (r.reopen_count && r.status === 'new') info += `<div class="note" style="background:var(--g50);color:#6f5200">🔁 Sotuvchi narxdan qoniqmadi${r.prev_price ? ` (oldingi: ${money(r.prev_price)})` : ''}${r.reopen_note ? `<small>${esc(r.reopen_note)}</small>` : ''}</div>`;
  if (!cm) {
    if (r.status === 'priced') btns = `<button class="btn grn" data-a="buy">✅ Mijoz sotib olishga rozi</button>
      <button class="btn red" data-a="reject">🚫 Mijoz rad etdi</button>`;
    if (r.status === 'new') btns = `<button class="btn red" data-a="reject">🚫 Mijoz rad etdi</button>`;
    if (r.status === 'done' && !r.delivered && !r.defect) btns = `<button class="btn grn" data-ka="delivered">✅ Mijozga berildi</button><button class="btn red" data-ka="defect">⚠️ Brak</button>`;
  } else {
    if (r.status === 'new' && !r.accepted) btns = `<button class="btn gold" data-a="accept">✋ Qabul qildim</button><div class="two"><button class="btn vio" data-a="branch">📍 Boshqa filialda</button><button class="btn red" data-a="decline">🚫 Rad etish</button></div>`;
    if (r.status === 'new' && r.accepted) btns = `<button class="btn pri" data-a="price">💰 Narx berish</button><div class="two"><button class="btn vio" data-a="branch">📍 Boshqa filialda</button><button class="btn red" data-a="decline">🚫 Rad etish</button></div>`;
    if (r.status === 'buy' && !r.confirmed) btns = `<button class="btn grn" data-a="confirm">✅ Sotib olishga o‘tkazish</button>`;
    if (r.status === 'buy' && r.confirmed) btns = `<button class="btn grn" data-ka="purchased">📦 Mahsulot keldi</button>`;
    if (r.status === 'done' && r.defect && !r.defect_closed) btns = `<button class="btn pri" data-ka="replace">🔁 Almashtirish</button><button class="btn gh" data-ka="defect_close">Yopish (qaytarildi)</button>`;
  }
  const photo = S.photos[r.id];
  const n = S.msgs[r.id]?.length;
  return testbar + top(`So‘rov №${r.id}`, `<span class="tag s-${k}" style="display:inline-block;margin-top:4px">${t}</span>`, true) + `<div class="body">
    <div class="det">${photo ? `<img class="thumb" src="${photo}" alt="So‘rov rasmi">` : ''}
      ${r.photo_file_id && !photo ? '<div class="note" style="background:var(--n50);color:var(--navy)">📷 Rasm Telegram orqali yuborilgan — botda ko‘rinadi</div>' : ''}
      <div class="ttl">${esc(r.model)}${r.memory ? ' · ' + esc(r.memory) : ''}${r.color ? ' · ' + esc(r.color) : ''}</div>${info}
      <div class="kv"><span>Kategoriya</span><b>${esc(r.category)}</b></div>
      <div class="kv"><span>${cm ? 'Sotuvchi' : 'Menejer'}</span><b>${esc(cm ? `${r.seller_name} · ${r.branch}` : r.manager_name)}</b></div>
      ${r.customer ? `<div class="kv"><span>Mijoz</span><b>${esc(r.customer)}</b></div>` : ''}
      ${r.details ? `<div class="kv"><span>Qo‘shimcha</span><b>${esc(r.details)}</b></div>` : ''}
      ${r.created_day ? `<div class="kv"><span>Yuborilgan</span><b>${dm(r.created_day)}</b></div>` : ''}</div>
    <button class="btn gh" data-go="chat">💬 ${cm ? 'Sotuvchi' : 'Menejer'} bilan chat${n ? ` (${n})` : ''}</button></div>
    ${btns ? `<div class="btm stk">${btns}</div>` : ''}`;
}

// ---------- Chat ----------
function vChat() {
  const r = find(S.id);
  if (!r) { S.view = 'list'; return vList(); }
  const quick = isCm() ? ['Rangi bormi?', 'Ertaga aniq aytaman', 'Hozir tekshiryapman'] : ['👍 Rahmat', 'Mijoz o‘ylab ko‘radi', 'Tezroq kerak'];
  return testbar + top(`№${r.id} · ${esc(r.model)}`, esc(isCm() ? r.seller_name : r.manager_name), true) + `<div class="body chat" id="cb">${chatInner(r)}</div>
    <div class="compose"><div class="quick">${quick.map((q) => `<button data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>
    <form id="fchat"><input class="in" id="msg" placeholder="Xabar yozing…" autocomplete="off" maxlength="1000"><button class="snd" aria-label="Yuborish">➤</button></form></div>`;
}
function chatInner(r) {
  const msgs = S.msgs[r.id];
  const sug = isCm() && r.status === 'new' && S.sug[r.id];
  return `${msgs == null ? '<div class="empty">Yuklanmoqda…</div>' : msgs.length ? msgs.map((m) => `<div class="msg ${m.mine ? 'me' : 'them'}">${esc(m.body)}<small>${m.mine ? 'Siz' : esc(m.name)}</small></div>`).join('')
      : '<div class="empty" style="padding:24px 10px">Hali xabar yo‘q. Savolingizni yozing.</div>'}
    ${sug ? `<div class="sug">Siz «${esc(sug)}» deb yozdingiz. Kartani <b>«Boshqa filialda bor»</b> ga o‘tkazaymi?<div class="stk"><button class="btn vio" data-sug="yes">Ha, o‘tkaz</button><button class="btn gh" data-sug="no">Yo‘q</button></div></div>` : ''}`;
}
// Chatni butun sahifani qayta chizmasdan yangilaymiz — yozayotgan klaviatura yopilmasin
function paintChat() {
  const cb = document.getElementById('cb'); const r = find(S.id);
  if (!cb || !r) return;
  cb.innerHTML = chatInner(r);
  window.scrollTo(0, document.body.scrollHeight);
}

// ---------- Bildirishnomalar, profil ----------
function vNotes() {
  const list = S.notesList;
  const head = list && list.length ? `<div class="nfhead"><span>${list.length} ta xabar</span>
    <button type="button" class="clearall" data-clearnotes><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v6M14 11v6"/></svg>Hammasini tozalash</button></div>` : '';
  return testbar + top('Bildirishnomalar', '', false) + `<div class="body">${list == null ? '<div class="empty">Yuklanmoqda…</div>' : list.length
    ? head + list.map((n) => `<button class="nf" data-open="${n.request_id || ''}"><div class="tt">${esc(n.title)}</div><div class="bb">${esc(n.body)}</div></button>`).join('')
    : '<div class="nfempty"><div class="bell">🔔</div><b>Bildirishnoma yo‘q</b><span>Yangi xabarlar shu yerda ko‘rinadi</span></div>'}</div>` + nav();
}
// «Hammasini tozalash» — pastdan tasdiqlash oynasi
function confirmClearNotes() {
  const el = document.createElement('div');
  el.innerHTML = `<div class="shbg" data-x></div><div class="sheet" role="dialog" aria-modal="true"><div class="grip"></div>
    <div class="clearask"><div class="ico">🗑</div><h3>Barcha bildirishnomalarni tozalaysizmi?</h3>
    <div class="sub">Faqat xabarlar ro‘yxati tozalanadi. Zakazlar va chat o‘z joyida qoladi.</div></div>
    <div class="stk" style="margin-top:14px"><button type="button" class="btn red" data-yes>Ha, tozalash</button><button type="button" class="btn gh" data-x>Bekor qilish</button></div></div>`;
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-yes],[data-x]'); if (!b) return;
    e.stopPropagation();
    if ('x' in b.dataset) return el.remove();
    b.disabled = true;
    try { const { cleared } = await call('POST', '/api/notifications/clear'); S.notesList = []; S.unread = 0; el.remove(); render(); toast(`${cleared} ta xabar tozalandi`); try { navigator.clearAppBadge?.(); } catch { /* */ } }
    catch (err) { b.disabled = false; toast(err.message, true); }
  });
  document.body.appendChild(el);
}
function vMe() {
  const u = S.user;
  const p = permissionState();
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const pushRow = {
    granted: '<b style="color:var(--green)">Yoqilgan ✓</b>', denied: '<b style="color:var(--red)">Bloklangan</b>',
    default: '<b>O‘chiq</b>', insecure: '<b>Ishlamaydi (https emas)</b>',
    unsupported: `<b>${ios && !standalone ? 'Avval bosh ekranga qo‘shing' : 'Qo‘llanmaydi'}</b>`,
  }[p];
  return testbar + top('Profil', '') + `<div class="body">
    <div class="prof"><div class="av">${esc(u.name[0] || '?')}</div><div style="font-weight:800;font-size:17px">${esc(u.name)}</div>
      <div style="color:var(--mut);font-size:13.5px">${esc(roleText(u))}${u.branch ? ' · ' + esc(u.branch) : ''}</div></div>
    <div class="sect">Bildirishnomalar</div>
    <div class="det"><div class="kv"><span>Ruxsat</span>${pushRow}</div>
      <div class="kv"><span>Serverga ulangan</span><b id="pushlink">${p === 'granted' ? 'tekshirilmoqda…' : '—'}</b></div>
      <div class="kv"><span>Ilova</span><b>${standalone ? 'Bosh ekranga o‘rnatilgan ✓' : 'Brauzerda ochiq'}</b></div>
      ${pushError ? `<div class="kv"><span>Xato</span><b style="color:var(--red)">${esc(pushError)}</b></div>` : ''}</div>
    ${p === 'granted' ? '<button class="btn gh" data-pushtest style="margin-bottom:8px">🔔 Sinov bildirishnomasi yuborish</button>' : ''}
    ${p === 'default' ? '<button class="btn gold" data-enable style="margin-bottom:8px">🔔 Bildirishnomalarni yoqish</button>' : ''}
    ${canInstall() ? '<button class="btn gh" data-install style="margin-bottom:8px">⬇ Telefonga o‘rnatish</button>' : ''}
    ${!standalone ? `<div class="sect">${ios ? 'iPhone’da o‘rnatish' : 'Telefonga o‘rnatish'}</div><div class="det" style="font-size:14px;line-height:1.6">${ios
      ? 'Safari’da oching → pastdagi «Ulashish» ⬆️ → «Bosh ekranga qo‘shish» (На экран «Домой»). Keyin ilovani bosh ekrandan oching va bu yerda bildirishnomalarni yoqing. iOS 16.4 yoki yangisi kerak.'
      : 'Chrome’da ⋮ menyu → «Ilovani o‘rnatish» yoki «Bosh ekranga qo‘shish». Keyin bildirishnomalarni yoqing.'}</div>` : ''}
    <a class="btn gh" href="${DESKTOP_URL}" style="margin-top:14px;text-decoration:none">🖥 Saytning kompyuter versiyasi</a>
    <button class="btn red" data-logout style="margin-top:8px">Chiqish</button></div>` + nav();
}
// Profil: shu telefon serverda hozirgi xodimga bog'langanmi
async function checkPushLink() {
  const el = document.getElementById('pushlink'); if (!el) return;
  const ep = await currentEndpoint();
  if (!ep) { el.textContent = 'Yo‘q ✗'; el.style.color = 'var(--red)'; return; }
  try {
    const st = await call('POST', '/api/push/status', { endpoint: ep });
    el.textContent = st.linked ? 'Ha ✓' : 'Yo‘q ✗'; el.style.color = st.linked ? 'var(--green)' : 'var(--red)';
  } catch { el.textContent = '—'; }
}
function vAdmin() {
  return testbar + top('BARAKA KM', esc(S.user.name)) + `<div class="body"><div class="det" style="font-size:14.5px;line-height:1.6">
    Mobil ilova sotuv maslahatchi va kategoriya menejeri uchun. Admin paneli (dashbord, xodimlar, kategoriyalar) saytda qoladi:<br>
    <a href="${DESKTOP_URL}" style="font-weight:700;color:var(--navy)">Saytning kompyuter versiyasini ochish</a><br><br>
    Sinash uchun sotuvchi yoki menejer login bilan kiring.</div><button class="btn red" data-logout>Chiqish</button></div>`;
}

// ---------- Pastdan ochiladigan oynalar ----------
function sheet() {
  const s = S.sheet; if (!s) return '';
  const r = find(S.id); if (!r) return '';
  const chips = (arr, attr) => `<div class="chips" style="margin:10px 0 0">${arr.map((x) => `<button type="button" class="chip" data-${attr}="${esc(x)}">${esc(x)}</button>`).join('')}</div>`;
  const B = {
    price: [`<h3>💰 Narx berish</h3><div class="sub">${esc(r.model)} · ${esc(r.seller_name)}</div>
      <label for="sp">Narx (so‘m) *</label><input class="in num" id="sp" inputmode="numeric" placeholder="15 900 000" autocomplete="off">
      <label for="sc">Izoh: kelish muddati, kafolat</label>${chips(['Bugun keladi', 'Ertaga keladi', '2–3 kunda keladi', '1 haftada keladi'], 'eta')}
      <textarea class="in" id="sc" style="margin-top:8px" maxlength="1000" placeholder="Masalan: 2–3 kunda keladi, kafolat 1 yil"></textarea>`, 'pri', 'Sotuvchiga yuborish'],
    branch: [`<h3>📍 Boshqa filialda bor</h3><div class="sub">Qaysi filialda va nechta?</div>${chips(['F1', 'F2', 'F3', 'F4', 'F5'], 'fil')}
      <label for="sb">Izoh *</label><input class="in" id="sb" maxlength="300" placeholder="Masalan: F3 filialida 2 dona bor">`, 'vio', 'Tasdiqlash'],
    decline: [`<h3>🚫 Rad etish</h3><div class="sub">Sababi sotuvchiga boradi, so‘rov yopiladi</div>${chips(['Mahsulot yo‘q', 'Ishlab chiqarilmaydi', 'Yetkazib bo‘lmaydi'], 'rs')}
      <label for="sr">Sabab *</label><input class="in" id="sr" maxlength="300" placeholder="Qisqacha yozing">`, 'red', 'Rad etish'],
    // Botdagi savollar bilan bir xil (bot.js → REFUSE_REASONS + «Boshqa sabab»)
    reject: [`<h3>🚫 Mijoz rad etdi</h3><div class="sub">Sababini tanlang — menejerga boradi, so‘rov yopiladi</div>
      <div class="stk rsn" style="margin-top:12px">${['Narx qimmat', 'Muddati uzoq', 'Boshqa joydan olindi', 'Fikridan qaytdi'].map((x) => `<button type="button" class="btn gh" data-rs="${x}">${x}</button>`).join('')}
      <button type="button" class="btn gh" data-rsother>✍️ Boshqa sabab</button></div>
      <div id="rsbox" hidden><label for="sr">Sababni yozing *</label><input class="in" id="sr" maxlength="300" placeholder="Qisqacha yozing"></div>`, 'red', 'Rad etish'],
    reopen: [`<h3>🔁 Narx qoniqtirmadi</h3><div class="sub">So‘rov menejerga qaytadi, qayta narx beradi</div>
      <label for="sn">Izoh</label><input class="in" id="sn" maxlength="500" placeholder="Masalan: mijoz 14 mln gacha tayyor">`, 'pri', 'Menejerga qaytarish'],
    buy: [`<h3>✅ Sotib olish</h3><p style="font-size:14.5px">Mijoz mahsulotni oladi. Menejerga xabar boradi — u tasdiqlab, «Sotib olishda» ga o‘tkazadi.</p>`, 'grn', 'Sotib olish'],
    purchased: ['<h3>📦 Sotib olindi</h3><p style="font-size:14.5px">Mahsulot sotib olindi deb belgilaysizmi? Sotuvchiga xabar boradi, so‘rov yopiladi.</p>', 'grn', 'Ha, sotib olindi'],
  }[s];
  return `<div class="shbg" data-close></div><div class="sheet" role="dialog" aria-modal="true"><div class="grip"></div>${B[0]}<div class="err" id="serr"></div>
    <div class="stk" style="margin-top:12px"><button class="btn ${B[1]}" data-ok>${B[2]}</button><button class="btn gh" data-close>Bekor qilish</button></div></div>`;
}

// ---------- Chizish ----------
function render() {
  if (!S.user) return vLogin();
  if (S.user.role === 'admin') { $app.innerHTML = vAdmin(); return; }
  const v = { list: vList, new: vNew, detail: vDetail, chat: vChat, notes: vNotes, me: vMe }[S.view] || vList;
  $app.innerHTML = v() + sheet();
  if (S.view === 'list') mountBoard();
  if (S.view === 'me') checkPushLink();
  if (S.view === 'chat') { const cb = document.getElementById('cb'); if (cb) window.scrollTo(0, document.body.scrollHeight); }
}
const busy = () => S.sheet || S.view === 'new' || S.view === 'chat' || (S.view === 'list' && boardBusy());

async function go(view, extra = {}) {
  Object.assign(S, { view, sheet: null }, extra);
  if (view === 'notes') { S.unread = 0; S.notesList = null; }
  render();
  window.scrollTo(0, view === 'chat' ? document.body.scrollHeight : 0);
  if (view === 'notes') { try { S.notesList = (await call('GET', '/api/notifications?recent=1')).items; } catch { S.notesList = []; } if (S.view === 'notes') render(); }
  if (view === 'detail' || view === 'chat') loadExtras(S.id);
}
async function loadExtras(id) {
  const r = find(id); if (!r) return;
  const before = JSON.stringify(S.msgs[id] ?? null);
  try { S.msgs[id] = await call('GET', `/api/requests/${id}/messages`); } catch { S.msgs[id] = S.msgs[id] || []; }
  let changed = JSON.stringify(S.msgs[id]) !== before;
  if (S.photos[id] === undefined) { try { S.photos[id] = (await call('GET', `/api/requests/${id}/photo`)).data; } catch { S.photos[id] = null; } changed = true; }
  if (!changed || S.id !== id) return;
  if (S.view === 'chat') paintChat();
  else if (S.view === 'detail' && !S.sheet) render();
}

// ---------- Amallar ----------
async function act(action, body, okText) {
  try {
    await call('POST', `/api/requests/${S.id}/${action}`, body);
    S.sheet = null; S.json = '';
    await refresh(true);
    toast(okText);
    return true;
  } catch (err) { const e = document.getElementById('serr'); if (e) e.textContent = err.message; else toast(err.message, true); return false; }
}
async function confirmSheet() {
  const v = (id) => document.getElementById(id)?.value.trim() || '';
  const err = (t) => { document.getElementById('serr').textContent = t; };
  switch (S.sheet) {
    case 'price': if (!v('sp').replace(/\D/g, '')) return err('Narxni kiriting');
      return act('price', { price: v('sp').replace(/\D/g, ''), comment: v('sc') }, 'Narx sotuvchiga yuborildi');
    case 'branch': if (!v('sb')) return err('Qaysi filialda ekanini yozing');
      return act('branch', { branch: v('sb') }, 'Kartochka «Boshqa filialda bor» ga o‘tdi');
    case 'decline': if (!v('sr')) return err('Sababini yozing');
      return act('decline', { reason: v('sr') }, 'So‘rov rad etildi');
    case 'reject': if (!v('sr')) return err('Sababni tanlang yoki yozing');
      return act('reject', { reason: v('sr') }, 'So‘rov yopildi, menejerga xabar ketdi');
    case 'reopen': return act('reopen', { note: v('sn') }, 'So‘rov menejerga qaytdi');
    case 'buy': return act('buy', {}, 'Menejerga «sotib olinsin» xabari ketdi');
    case 'purchased': return act('purchased', {}, 'Sotib olindi deb belgilandi');
  }
}
async function sendMsg(text) {
  text = text.trim(); if (!text) return;
  const id = S.id;
  try {
    S.msgs[id] = await call('POST', `/api/requests/${id}/messages`, { body: text });
    const r = find(id);
    if (isCm() && r?.status === 'new' && looksBranch(text)) S.sug[id] = text;
    paintChat();
  } catch (err) { toast(err.message, true); }
}
async function sendNew() {
  const f = document.getElementById('fnew');
  const data = Object.fromEntries(new FormData(f));
  const e = document.getElementById('nerr');
  if (!data.categoryId) { e.textContent = 'Kategoriyani tanlang'; return; }
  if (!data.model?.trim()) { e.textContent = 'Modelni yozing'; f.model.focus(); return; }
  const btn = document.querySelector('[data-send-new]'); btn.disabled = true;
  try {
    const r = await call('POST', '/api/requests', data);
    if (S.photo) { try { await call('POST', `/api/requests/${r.id}/photo`, { data: S.photo }); S.photos[r.id] = S.photo; } catch (err) { toast('Rasm yuklanmadi: ' + err.message, true); } }
    S.photo = null; S.json = '';
    await refresh(true);
    toast(`So‘rov №${r.id} ${r.manager_name}ga yuborildi`);
    go('detail', { id: r.id });
  } catch (err) { e.textContent = err.message; btn.disabled = false; }
}
// Rasmni telefonda kichraytirib (eng uzun tomoni 1000px), JPEG qilib yuboramiz
function readPhoto(file) {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    const k = Math.min(1, 1000 / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    let q = 0.75, d = c.toDataURL('image/jpeg', q);
    while (d.length > 650000 && q > 0.3) { q -= 0.15; d = c.toDataURL('image/jpeg', q); }
    URL.revokeObjectURL(url);
    S.photo = d;
    document.getElementById('ph').innerHTML = photoBox();
  };
  img.onerror = () => toast('Rasmni o‘qib bo‘lmadi', true);
  img.src = url;
}

// ---------- Hodisalar ----------
document.addEventListener('click', async (e) => {
  const t = e.target.closest('button,[data-close],[data-catclose]'); if (!t) return;
  const d = t.dataset;
  if ('catpick' in d) return openCatPicker();
  if ('catclose' in d) return document.getElementById('catpick')?.remove();
  if (d.parent) { document.getElementById('catbody').innerHTML = catPicker(d.parent); document.getElementById('catq').value = ''; return; }
  if ('catback' in d) { document.getElementById('catbody').innerHTML = catPicker(null); return; }
  if (d.cat) {
    const c = S.cats.find((x) => x.id === Number(d.cat));
    document.getElementById('catid').value = c.id;
    document.getElementById('catname').textContent = `${parentOf(c)} › ${c.name}`;
    document.querySelector('.catbtn').classList.add('set');
    document.getElementById('mgr').innerHTML = `${c.hint ? esc(c.hint) + '<br>' : ''}Mas’ul menejer: <b>${esc(c.manager_name)}</b>`;
    document.getElementById('catpick')?.remove();
    return;
  }
  if (d.go) return go(d.go === 'chat' ? 'chat' : d.go, d.go === 'new' ? { photo: null } : {});
  if ('back' in d) return go(S.view === 'chat' ? 'detail' : 'list');
  if (d.tab) { S.tab = d.tab; return render(); }
  if ('open' in d) { if (d.open && find(Number(d.open))) return go('detail', { id: Number(d.open) }); return; }
  if (d.a) {
    if (d.a === 'accept') return act('accept', {}, 'Qabul qilindi — endi narx bering');
    if (d.a === 'confirm') return act('confirm', {}, 'Kartochka «Sotib olishda» ga o‘tdi');
    S.sheet = d.a; render(); if (d.a !== 'reject') setTimeout(() => document.querySelector('.sheet .in')?.focus(), 50); return;
  }
  if ('close' in d) { S.sheet = null; return render(); }
  if ('ok' in d) { t.disabled = true; const ok = await confirmSheet(); if (!ok) t.disabled = false; return; }
  if (d.eta) { const sc = document.getElementById('sc'); sc.value = sc.value ? `${d.eta}. ${sc.value}` : d.eta; return; }
  if (d.fil) { document.getElementById('sb').value = `${d.fil} filialida bor`; return; }
  if (d.rs) {
    document.getElementById('sr').value = d.rs;
    document.querySelectorAll('.rsn .btn').forEach((b) => b.classList.toggle('pick', b === t));
    const se = document.getElementById('serr'); if (se) se.textContent = '';
    if (S.sheet === 'reject') document.getElementById('rsbox').hidden = true;
    return;
  }
  if ('rsother' in d) {
    document.querySelectorAll('.rsn .btn').forEach((b) => b.classList.toggle('pick', b === t));
    const box = document.getElementById('rsbox'); box.hidden = false; const i = document.getElementById('sr'); i.value = ''; i.focus(); return;
  }
  if (d.q) return sendMsg(d.q);
  if (d.sug) {
    const txt = S.sug[S.id]; delete S.sug[S.id];
    if (d.sug === 'yes') { if (await act('branch', { branch: txt }, 'Kartochka «Boshqa filialda bor» ga o‘tdi')) return go('detail'); }
    return paintChat();
  }
  if (d.ka) return cardAction(find(S.id), d.ka, () => refresh(true)); // Doska bilan bir xil oynalar
  if ('defphotos' in d) return openDefectPhotos(find(S.id));
  if ('clearnotes' in d) return confirmClearNotes();
  if ('sendNew' in d) return sendNew();
  if ('enable' in d) { const p = await enableNotifications(); toast(p === 'granted' ? 'Bildirishnomalar yoqildi' : 'Ruxsat berilmadi — telefon sozlamalarida ruxsat bering', p !== 'granted'); return render(); }
  if ('install' in d) { await install(); return render(); }
  if ('pushtest' in d) {
    t.disabled = true;
    await syncPush();
    try { const { devices } = await call('POST', '/api/push/test'); toast(devices ? `Yuborildi — ${devices} ta qurilmaga. Ilovani yopib kuting` : 'Bu telefon ulanmagan — ilovani yopib qayta oching', !devices); }
    catch (err) { toast(err.message, true); }
    t.disabled = false; return checkPushLink();
  }
  if ('logout' in d) {
    try { await call('POST', '/api/logout', { endpoint: await currentEndpoint() }); } catch { /* */ }
    session.token = null; S.user = null; return render();
  }
});
document.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (e.target.id === 'fchat') { const i = document.getElementById('msg'); const v = i.value; i.value = ''; return sendMsg(v); }
  if (e.target.id === 'flogin') {
    const f = e.target; const btn = f.querySelector('button'); btn.disabled = true;
    try {
      const { token, user } = await call('POST', '/api/login', { login: f.login.value, password: f.password.value });
      session.token = token; await start(user);
    } catch (err) { document.getElementById('lerr').textContent = err.message; btn.disabled = false; }
  }
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'sp') { const dd = e.target.value.replace(/\D/g, ''); e.target.value = dd ? Number(dd).toLocaleString('ru-RU').replace(/[\s,]/g, ' ') : ''; }
  if (e.target.id === 'catq') document.getElementById('catbody').innerHTML = catPicker(null, e.target.value.trim());
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'photo' && e.target.files[0]) readPhoto(e.target.files[0]);

});

// ---------- Yangilanish ----------
async function refresh(force) {
  if (!S.user || S.user.role === 'admin') return;
  try {
    const poll = await call('GET', `/api/poll${S.lastNotif != null ? `?after=${S.lastNotif}` : ''}`);
    let gotNew = false;
    if (S.lastNotif != null) {
      const { last_id, items } = poll.notifications;
      S.lastNotif = last_id;
      if (items.length) {
        S.unread += items.length; gotNew = true;
        const n = items[items.length - 1];
        toast(items.length > 1 ? `${n.title} (yana ${items.length - 1} ta)` : `${n.title} — ${n.body}`);
        if (navigator.vibrate) navigator.vibrate(120);
        // Ochiq chatga yangi xabar kelgan bo'lsa — darhol yuklaymiz
        if ((S.view === 'chat' || S.view === 'detail') && items.some((x) => x.request_id === S.id)) loadExtras(S.id);
      }
    }
    const json = JSON.stringify(poll.requests);
    if (force || json !== S.json) {
      S.json = json; S.reqs = poll.requests;
      if (S.view === 'chat') paintChat(); else if (!busy()) render();
    } else if (gotNew && !busy()) render(); // qo'ng'iroqchadagi son yangilansin
  } catch { /* tarmoq xatosi — keyingi safar */ }
}

// Push faqat telefonda: kompyuterda bildirishnomalar asosiy saytdan keladi — bu yerdan ham obuna bo'linsa,
// bitta xabar ikki marta chiqadi (sayt + test ilova). Kompyuterdagi eski obunani bekor qilamiz.
const IS_PHONE = /iPhone|iPod|iPad|Android/i.test(navigator.userAgent);
async function pushSync() {
  if (IS_PHONE) return syncPush();
  try { await (await navigator.serviceWorker?.getRegistration())?.pushManager.getSubscription().then((sub) => sub?.unsubscribe()); } catch { /* */ }
}

// Bildirishnoma bosilganda: #r123 → shu so'rov ochiladi
function openFromHash() {
  const m = location.hash.match(/^#r(\d+)$/);
  if (!m || !S.user) return;
  history.replaceState(null, '', location.pathname);
  if (find(Number(m[1]))) go('detail', { id: Number(m[1]) });
}
navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.open) { location.hash = e.data.open.replace(/^\/?/, '').replace(/^#?/, '#'); openFromHash(); } });
window.addEventListener('hashchange', openFromHash);

async function start(user) {
  S.user = user; S.view = 'list'; S.tab = null; S.json = ''; S.unread = 0;
  if (user.role === 'admin') return render();
  S.cats = await call('GET', '/api/categories');
  S.lastNotif = (await call('GET', '/api/notifications')).last_id;
  await refresh(true);
  pushSync().then(() => (S.view === 'me' || S.view === 'list') && render());
  openFromHash();
}

setUnauthorizedHandler(() => { if (S.user) { session.token = null; S.user = null; vLogin('Sessiya tugadi. Qaytadan kiring'); } });
onNotifyChange(() => { if (S.view === 'me') render(); });

(async function init() {
  await initServiceWorker();
  let last = 0, stamp = null;
  setInterval(() => { if (Date.now() - last > (document.hidden ? 60000 : 10000)) { last = Date.now(); refresh(); } }, 2000);
  setInterval(async () => {
    if (document.hidden || !S.user || S.user.role === 'admin') return;
    try { const { v } = await call('GET', '/api/stamp'); if (stamp != null && v !== stamp) { last = Date.now(); refresh(); } stamp = v; } catch { /* */ }
    if (S.view === 'chat' && S.id) loadExtras(S.id); // chatda: har 3 soniyada yangi xabarlar
  }, 3000);
  let lastSync = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    last = Date.now(); refresh();
    try { navigator.clearAppBadge?.(); } catch { /* */ }
    // Ilova ochilganda obunani qayta bog'laymiz (iOS obunani almashtirgan bo'lishi yoki boshqa xodim kirgan bo'lishi mumkin)
    if (S.user && S.user.role !== 'admin' && Date.now() - lastSync > 60000) { lastSync = Date.now(); pushSync().then(() => S.view === 'me' && render()); }
  });
  if (!session.token) return render();
  try { await start(await call('GET', '/api/me')); } catch { session.token = null; render(); }
})();
