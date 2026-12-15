// BARAKA KM — mobil ilova (test). Sayt bilan bir xil server va baza: bu yerdagi har bir amal saytda ham ko'rinadi.
// Ekranlar: kirish → so'rovlar ro'yxati → so'rov sahifasi (tugmalar) → chat; sotuvchi uchun «Yangi so'rov»; bildirishnomalar; profil.
// Telegram bot bu test manzilga ulanmagan — bu yerdagi amallar botga xabar yubormaydi.

import { call, esc, money, toast, session, setUnauthorizedHandler, roleText } from '../lib.js';
import { initServiceWorker, permissionState, enableNotifications, syncPush, currentEndpoint, canInstall, install, onNotifyChange } from '../notify.js';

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
  if (r.status === 'done') return ['done', 'Sotib olindi'];
  if (r.status === 'rejected') return ['rejected', 'Rad etildi'];
  return ['branch', 'Boshqa filialda'];
}
const TABS = {
  seller: [
    { id: 'all', t: 'Hammasi', f: () => true },
    { id: 'priced', t: 'Narx keldi', f: (r) => r.status === 'priced', alert: true },
    { id: 'wait', t: 'Kutilmoqda', f: (r) => r.status === 'new' || r.status === 'buy' },
    { id: 'end', t: 'Yopilgan', f: (r) => ['done', 'rejected', 'branch'].includes(r.status) },
  ],
  cm: [
    { id: 'new', t: 'Yangi', f: (r) => r.status === 'new', alert: (r) => !r.accepted },
    { id: 'buy', t: 'Xarid', f: (r) => r.status === 'buy', alert: (r) => !r.confirmed },
    { id: 'priced', t: 'Javob kutilmoqda', f: (r) => r.status === 'priced' },
    { id: 'end', t: 'Yopilgan', f: (r) => ['done', 'rejected', 'branch'].includes(r.status) },
  ],
};
const find = (id) => S.reqs.find((r) => r.id === id);
const dm = (d) => (d ? `${d.slice(8, 10)}.${d.slice(5, 7)}` : '');
// Menejer chatda «F3 da bor» kabi yozsa — kartani «Boshqa filialda bor»ga o'tkazishni taklif qilamiz (bot bilan bir xil qoida)
const looksBranch = (t) => !t.includes('?') && t.length <= 80 && (/(^|[\s(])F\s*-?\d{1,3}(?=$|[^\d])/i.test(t) || /filial/i.test(t));

// ---------- Umumiy qismlar ----------
const testbar = '<div class="testbar">TEST ilova · sayt bilan bir xil baza · Telegram botga xabar bormaydi</div>';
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
  const [k, t] = st(r);
  const sub = isCm() ? `${r.seller_name} · ${r.branch}` : r.category;
  return `<button class="card s-${k}" data-open="${r.id}"><div class="h"><div><div class="m">${esc(r.model)}${r.memory ? ' ' + esc(r.memory) : ''}</div>
    <div class="c">№${r.id} · ${esc(sub)}${r.created_day ? ' · ' + dm(r.created_day) : ''}</div></div><span class="tag">${t}</span></div>
    ${r.price != null && ['priced', 'buy', 'done'].includes(r.status) ? `<div class="p">${money(r.price)}</div>` : ''}
    ${r.status === 'branch' ? `<div class="c" style="color:var(--vio);margin-top:5px">📍 ${esc(r.other_branch)}</div>` : ''}</button>`;
}
function vList() {
  const tabs = TABS[S.user.role];
  const tab = tabs.find((t) => t.id === S.tab) || tabs[0];
  const items = S.reqs.filter(tab.f);
  const nAlert = (t) => (t.alert ? S.reqs.filter(t.f).filter(t.alert === true ? () => true : t.alert).length : 0);
  let alert = '';
  if (isCm()) {
    const a = S.reqs.filter((r) => r.status === 'new' && !r.accepted).length, b = S.reqs.filter((r) => r.status === 'buy' && !r.confirmed).length;
    alert = [a ? `${a} ta yangi so‘rov qabul qilinmagan` : '', b ? `${b} ta xaridni tasdiqlang` : ''].filter(Boolean).join(' · ');
  } else {
    const p = S.reqs.filter((r) => r.status === 'priced').length;
    if (p) alert = `🔔 ${p} ta so‘rovga narx keldi — mijozga ayting va javob bering`;
  }
  return testbar + top(isCm() ? 'So‘rovlar' : 'Mening so‘rovlarim', `${esc(S.user.name)} · ${esc(roleText(S.user))}${S.user.branch ? ' · ' + esc(S.user.branch) : ''}`) +
    `<div class="body">${alert ? `<div class="alert">${alert}</div>` : ''}
    <div class="chips">${tabs.map((t) => { const n = nAlert(t); return `<button class="chip ${t.id === tab.id ? 'on' : ''}" data-tab="${t.id}">${t.t} ${n ? `<b class="alert">${n}</b>` : `<b>${S.reqs.filter(t.f).length}</b>`}</button>`; }).join('')}</div>
    ${items.length ? items.map(card).join('') : `<div class="empty">Bu yerda hozircha so‘rov yo‘q${!isCm() ? '<br><br>Pastdagi sariq <b>+</b> tugmasi bilan yangi so‘rov yuboring' : ''}</div>`}</div>` + nav();
}

// ---------- Yangi so'rov (sotuvchi) ----------
function vNew() {
  return testbar + top('Yangi so‘rov', '', true) + `<form class="body" id="fnew">
    <label for="cs">Kategoriya *</label><input class="in" type="search" id="cs" placeholder="Qidirish: smartfon, xolodilnik…" autocomplete="off">
    <select class="in" name="categoryId" id="cat" size="5" style="margin-top:6px">${S.cats.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select>
    <div class="hint" id="mgr">Kategoriyani tanlang — so‘rov mas’ul menejerga boradi.</div>
    <label for="model">Model *</label><input class="in" id="model" name="model" maxlength="200" placeholder="Masalan: iPhone 16 Pro" autocomplete="off">
    <div class="two"><div><label for="color">Rangi</label><input class="in" id="color" name="color" maxlength="100" placeholder="Desert"></div>
      <div><label for="memory">Xotira</label><input class="in" id="memory" name="memory" maxlength="100" placeholder="256 GB"></div></div>
    <label>Rasm</label><div id="ph">${photoBox()}</div>
    <label for="details">Qo‘shimcha</label><textarea class="in" id="details" name="details" maxlength="1000" placeholder="Soni, holati, muddati"></textarea>
    <label for="customer">Mijoz (ixtiyoriy)</label><input class="in" id="customer" name="customer" maxlength="200" placeholder="Ism, telefon">
    <div class="err" id="nerr"></div></form>
    <div class="btm"><button class="btn pri" data-send-new>Menejerga yuborish</button></div>`;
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
    info = `<div class="big">${money(r.price)}</div>${r.partner ? `<div class="kv"><span>Hamkor</span><b>${esc(r.partner)}</b></div>` : ''}${r.cm_comment ? `<div class="kv"><span>Izoh</span><b>${esc(r.cm_comment)}</b></div>` : ''}`;
  }
  if (r.status === 'branch') info = `<div class="note" style="background:var(--v50);color:#4c1d95">📍 ${esc(r.other_branch)}<small>Sotuvchi mahsulotni o‘sha filialdan so‘rab oladi</small></div>`;
  if (r.status === 'rejected') info = `<div class="note" style="background:var(--r50);color:var(--red)">🚫 Rad etildi${r.reject_reason ? `: ${esc(r.reject_reason)}` : ''}</div>`;
  if (r.status === 'buy' && !r.confirmed) info += `<div class="note" style="background:var(--b50);color:var(--blue)">🛒 Sotuvchi «Sotib olish»ni bosdi${cm ? ' — tasdiqlang' : ' — menejer tasdig‘i kutilmoqda'}</div>`;
  if (r.status === 'buy' && r.confirmed) info += `<div class="note" style="background:var(--o50);color:var(--orange)">🛒 Sotib olish jarayonida · filial: ${esc(r.branch)}</div>`;
  if (r.reopen_count && r.status === 'new') info += `<div class="note" style="background:var(--g50);color:#6f5200">🔁 Sotuvchi narxdan qoniqmadi${r.prev_price ? ` (oldingi: ${money(r.prev_price)})` : ''}${r.reopen_note ? `<small>${esc(r.reopen_note)}</small>` : ''}</div>`;
  if (!cm) {
    if (r.status === 'priced') btns = `<button class="btn grn" data-a="buy">✅ Mijoz oladi — Sotib olish</button>
      <div class="two"><button class="btn gh" data-a="reopen">🔁 Narx qoniqtirmadi</button><button class="btn red" data-a="reject">Mijoz olmadi</button></div>`;
    if (r.status === 'new') btns = `<button class="btn red" data-a="reject">Mijoz otkaz qildi — bekor qilish</button>`;
  } else {
    if (r.status === 'new' && !r.accepted) btns = `<button class="btn gold" data-a="accept">✋ Qabul qildim</button><div class="two"><button class="btn vio" data-a="branch">📍 Boshqa filialda</button><button class="btn red" data-a="decline">🚫 Rad etish</button></div>`;
    if (r.status === 'new' && r.accepted) btns = `<button class="btn pri" data-a="price">💰 Narx berish</button><div class="two"><button class="btn vio" data-a="branch">📍 Boshqa filialda</button><button class="btn red" data-a="decline">🚫 Rad etish</button></div>`;
    if (r.status === 'buy' && !r.confirmed) btns = `<button class="btn grn" data-a="confirm">✅ Sotib olishga o‘tkazish</button>`;
    if (r.status === 'buy' && r.confirmed) btns = `<button class="btn grn" data-a="purchased">📦 Sotib olindi</button>`;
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
  return testbar + top('Bildirishnomalar', '', false) + `<div class="body">${list == null ? '<div class="empty">Yuklanmoqda…</div>' : list.length
    ? list.map((n) => `<button class="nf" data-open="${n.request_id || ''}"><div class="tt">${esc(n.title)}</div><div class="bb">${esc(n.body)}</div></button>`).join('')
    : '<div class="empty">Bildirishnoma yo‘q</div>'}</div>` + nav();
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
    <div class="det"><div class="kv"><span>Holati</span>${pushRow}</div><div class="kv"><span>Ilova</span><b>${standalone ? 'Bosh ekranga o‘rnatilgan ✓' : 'Brauzerda ochiq'}</b></div></div>
    ${p === 'default' ? '<button class="btn gold" data-enable style="margin-bottom:8px">🔔 Bildirishnomalarni yoqish</button>' : ''}
    ${canInstall() ? '<button class="btn gh" data-install style="margin-bottom:8px">⬇ Telefonga o‘rnatish</button>' : ''}
    ${!standalone ? `<div class="sect">${ios ? 'iPhone’da o‘rnatish' : 'Telefonga o‘rnatish'}</div><div class="det" style="font-size:14px;line-height:1.6">${ios
      ? 'Safari’da oching → pastdagi «Ulashish» ⬆️ → «Bosh ekranga qo‘shish» (На экран «Домой»). Keyin ilovani bosh ekrandan oching va bu yerda bildirishnomalarni yoqing. iOS 16.4 yoki yangisi kerak.'
      : 'Chrome’da ⋮ menyu → «Ilovani o‘rnatish» yoki «Bosh ekranga qo‘shish». Keyin bildirishnomalarni yoqing.'}</div>` : ''}
    <button class="btn red" data-logout style="margin-top:14px">Chiqish</button></div>` + nav();
}
function vAdmin() {
  return testbar + top('BARAKA KM', esc(S.user.name)) + `<div class="body"><div class="det" style="font-size:14.5px;line-height:1.6">
    Mobil test ilova sotuv maslahatchi va kategoriya menejeri uchun. Admin paneli (dashbord, xodimlar, kategoriyalar) saytda qoladi:<br>
    <a href="https://baraka-km.baraka-dev.workers.dev" style="font-weight:700;color:var(--navy)">baraka-km.baraka-dev.workers.dev</a><br><br>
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
    reject: [`<h3>Mijoz olmadi</h3><div class="sub">Sababi menejerga boradi, so‘rov yopiladi</div>${chips(['Qimmat', 'Mijoz o‘ylab ko‘radi', 'Boshqa joydan oldi'], 'rs')}
      <label for="sr">Sabab</label><input class="in" id="sr" maxlength="300" placeholder="Qisqacha yozing">`, 'red', 'Rad etish'],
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
  if (S.view === 'chat') { const cb = document.getElementById('cb'); if (cb) window.scrollTo(0, document.body.scrollHeight); }
}
const busy = () => S.sheet || S.view === 'new' || S.view === 'chat';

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
    case 'reject': return act('reject', { reason: v('sr') }, 'So‘rov yopildi, menejerga xabar ketdi');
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
  const t = e.target.closest('button,[data-close]'); if (!t) return;
  const d = t.dataset;
  if (d.go) return go(d.go === 'chat' ? 'chat' : d.go, d.go === 'new' ? { photo: null } : {});
  if ('back' in d) return go(S.view === 'chat' ? 'detail' : 'list');
  if (d.tab) { S.tab = d.tab; return render(); }
  if ('open' in d) { if (d.open && find(Number(d.open))) return go('detail', { id: Number(d.open) }); return; }
  if (d.a) {
    if (d.a === 'accept') return act('accept', {}, 'Qabul qilindi — endi narx bering');
    if (d.a === 'confirm') return act('confirm', {}, 'Kartochka «Sotib olishda» ga o‘tdi');
    S.sheet = d.a; render(); setTimeout(() => document.querySelector('.sheet .in')?.focus(), 50); return;
  }
  if ('close' in d) { S.sheet = null; return render(); }
  if ('ok' in d) { t.disabled = true; const ok = await confirmSheet(); if (!ok) t.disabled = false; return; }
  if (d.eta) { const sc = document.getElementById('sc'); sc.value = sc.value ? `${d.eta}. ${sc.value}` : d.eta; return; }
  if (d.fil) { document.getElementById('sb').value = `${d.fil} filialida bor`; return; }
  if (d.rs) { document.getElementById('sr').value = d.rs; return; }
  if (d.q) return sendMsg(d.q);
  if (d.sug) {
    const txt = S.sug[S.id]; delete S.sug[S.id];
    if (d.sug === 'yes') { if (await act('branch', { branch: txt }, 'Kartochka «Boshqa filialda bor» ga o‘tdi')) return go('detail'); }
    return paintChat();
  }
  if ('sendNew' in d) return sendNew();
  if ('enable' in d) { const p = await enableNotifications(); toast(p === 'granted' ? 'Bildirishnomalar yoqildi' : 'Ruxsat berilmadi — telefon sozlamalarida ruxsat bering', p !== 'granted'); return render(); }
  if ('install' in d) { await install(); return render(); }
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
  if (e.target.id === 'cs') {
    const norm = (s) => s.toLowerCase().replace(/[‘’ʻʼ`]/g, "'");
    const q = norm(e.target.value.trim()); const sel = document.getElementById('cat'); let first = null;
    for (const o of sel.options) { const show = !q || norm(o.text).includes(q); o.hidden = !show; if (show && !first) first = o; }
    if (first && (!sel.selectedOptions[0] || sel.selectedOptions[0].hidden)) { sel.value = first.value; sel.dispatchEvent(new Event('change', { bubbles: true })); }
  }
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'photo' && e.target.files[0]) readPhoto(e.target.files[0]);
  if (e.target.id === 'cat') {
    const c = S.cats.find((x) => x.id === Number(e.target.value));
    document.getElementById('mgr').innerHTML = c ? `${c.hint ? esc(c.hint) + '<br>' : ''}Mas’ul menejer: <b>${esc(c.manager_name)}</b>` : '';
  }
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

async function start(user) {
  S.user = user; S.view = 'list'; S.tab = null; S.json = ''; S.unread = 0;
  if (user.role === 'admin') return render();
  S.cats = await call('GET', '/api/categories');
  S.lastNotif = (await call('GET', '/api/notifications')).last_id;
  await refresh(true);
  syncPush().then(() => S.view === 'me' && render());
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
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { last = Date.now(); refresh(); } });
  if (!session.token) return render();
  try { await start(await call('GET', '/api/me')); } catch { session.token = null; render(); }
})();
