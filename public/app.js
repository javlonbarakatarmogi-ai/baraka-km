// KM — brauzer qismi. Kirish, sotuvchi va kategoriya menejeri ekranlari.
// Admin paneli alohida faylda: admin.js
// Sotuvchi va menejer ekranida vaqt ko'rsatilmaydi (server ham yubormaydi) — vaqt faqat adminda.

import { call, esc, money, toast, session, setUnauthorizedHandler, STATUS, ROLE_TEXT, roleText, app, loadBotState } from './lib.js';
import { renderAdmin, stopAdmin } from './admin.js';
import { renderBoard, boardBusy, openChat, openPhoto, cardAction } from './board.js';
import {
  initServiceWorker, permissionState, enableNotifications, syncPush, showSystemNotification,
  currentEndpoint, canInstall, install, onNotifyChange,
} from './notify.js';

const POLL_MS = 12000;
const STAMP_MS = 3000; // yengil tekshiruv: o'zgarish bo'lsa darhol yangilanadi
const POLL_HIDDEN_MS = 60000;
const $app = document.getElementById('app');
const $who = document.getElementById('who');

// Har bir rol uchun varaqlar: qaysi holatlar ko'rinadi va qaysi biri harakat talab qiladi.
const TABS = {
  seller: [
    { id: 'answer', title: 'Javob keldi', statuses: ['priced'], alert: true },
    { id: 'waiting', title: 'Kutilmoqda', statuses: ['new', 'buy'] },
    { id: 'arrived', title: 'Mahsulot keldi', statuses: ['done'], alert: true },
    { id: 'archive', title: 'Arxiv', statuses: ['rejected', 'branch'] },
  ],
  cm: [
    { id: 'toPrice', title: 'Narx berish kerak', statuses: ['new'], alert: true },
    { id: 'toBuy', title: 'Sotib olish kerak', statuses: ['buy'], alert: true },
    { id: 'waiting', title: 'Sotuvchi javobi kutilmoqda', statuses: ['priced'] },
    { id: 'archive', title: 'Arxiv', statuses: ['done', 'rejected', 'branch'] },
  ],
};

const state = {
  user: null,
  categories: [],
  requests: [],
  tab: null,
  lastJson: '',
  lastNotifId: null, // oxirgi ko'rilgan bildirishnoma (yangilarini bilish uchun)
  drafts: {},       // KM yozayotgan narx/izoh — yangilanishda o'chib ketmasligi uchun
  view: localStorage.getItem('km-view') === 'board' ? 'board' : 'list', // Ro'yxat yoki Doska
  board: { open: new Set(), more: new Set() },
};

function beep() {
  try {
    const ctx = new AudioContext();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.connect(g); g.connect(ctx.destination);
    o.frequency.value = 880; g.gain.value = 0.08;
    o.start(); o.stop(ctx.currentTime + 0.15);
  } catch { /* ovoz ixtiyoriy */ }
}

// ---------- Kirish ----------
function renderLogin(message = '') {
  $who.innerHTML = '';
  document.title = 'KM · BARAKA';
  document.body.classList.add('login-page');
  $app.innerHTML = `
    <div class="login-wrap"><div>
    <section class="login-box">
      <div class="login-brand">
        <img src="logo.svg" alt="">
        <div><b>BARAKA</b><span>Development</span></div>
      </div>
      <h1>Tizimga kirish</h1>
      <p>KM so‘rovlar tizimi. Login va parolni admin beradi.</p>
      <form id="login-form">
        <label>Login</label>
        <input name="login" autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus>
        <label>Parol</label>
        <input name="password" type="password" autocomplete="current-password" required>
        <div class="form-error" id="login-error">${esc(message)}</div>
        <button class="btn full" type="submit">Kirish</button>
      </form>
    </section>
    <div class="login-foot">© BARAKA Development</div>
    </div></div>`;
  const form = document.getElementById('login-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button');
    btn.disabled = true;
    try {
      const { token, user } = await call('POST', '/api/login', Object.fromEntries(new FormData(form)));
      session.token = token;
      await startSession(user);
    } catch (err) {
      document.getElementById('login-error').textContent = err.message;
      form.password.value = '';
      form.password.focus();
    } finally { btn.disabled = false; }
  });
}

async function startSession(user) {
  document.body.classList.remove('login-page');
  state.user = user;
  state.lastJson = '';
  state.requests = [];
  state.drafts = {};
  state.lastNotifId = null;
  $who.innerHTML = `
    <span id="notify-controls" class="notify-controls"></span>
    <div><b>${esc(user.name)}</b><br><small>${roleText(user)}${user.branch ? ' · ' + esc(user.branch) : ''}</small></div>
    <button class="btn ghost" id="logout">Chiqish</button>`;
  document.getElementById('logout').addEventListener('click', logout);
  renderNotifyControls();

  await loadBotState();
  state.categories = await call('GET', '/api/categories');
  if (user.role === 'admin') return renderAdmin($app, state.categories);
  state.tab = TABS[user.role][0].id;
  renderShell();
  // Hozirgacha kelgan xabarlarni "ko'rilgan" deb olamiz — faqat bundan keyingilari ovoz beradi
  state.lastNotifId = (await call('GET', '/api/notifications')).last_id;
  syncPush().then(renderNotifyControls);
  refresh();
}

// ---------- Bildirishnoma tugmasi (yuqori panelda) ----------
function renderNotifyControls() {
  const el = document.getElementById('notify-controls');
  if (!el || !state.user) return;
  const installBtn = canInstall() ? '<button class="btn ghost" id="install-app" title="Telefon/kompyuterga ilova sifatida o‘rnatish">⬇ O‘rnatish</button>' : '';
  if (state.user.role === 'admin') { el.innerHTML = installBtn; bindNotifyControls(); return; }
  const p = permissionState();
  const bell = {
    default: '<button class="btn gold" id="enable-notify">🔔 Bildirishnomalarni yoqish</button>',
    granted: '<span class="bell on" title="Bildirishnomalar yoqilgan: yangi xabar kelsa ovoz va tizim xabari chiqadi">🔔</span>',
    denied: '<span class="bell off" title="Bildirishnomalar bloklangan. Brauzer sozlamalarida shu sayt uchun ruxsat bering">🔕</span>',
    insecure: '<span class="bell off" title="Tizim bildirishnomalari faqat https:// manzilda ishlaydi. Hozir faqat ochiq turganda ovoz chiqadi">🔕</span>',
    unsupported: '<span class="bell off" title="Bu brauzer bildirishnomalarni qo‘llamaydi. Faqat ochiq turganda ovoz chiqadi">🔕</span>',
  }[p];
  el.innerHTML = installBtn + bell;
  bindNotifyControls();
}

function bindNotifyControls() {
  document.getElementById('install-app')?.addEventListener('click', install);
  document.getElementById('enable-notify')?.addEventListener('click', async () => {
    const p = await enableNotifications();
    if (p === 'granted') { toast('Bildirishnomalar yoqildi'); beep(); }
    else if (p === 'denied') toast('Ruxsat berilmadi. Brauzer sozlamalarida ruxsat bering', true);
    renderNotifyControls();
  });
}
onNotifyChange(renderNotifyControls);

async function logout() {
  // Shu qurilmani push ro'yxatidan chiqaramiz (umumiy planshetda keyingi xodimga eski xabarlar bormasin)
  try { await call('POST', '/api/logout', { endpoint: await currentEndpoint() }); } catch { /* baribir chiqamiz */ }
  endSession();
}

function endSession(message) {
  stopAdmin();
  session.token = null;
  state.user = null;
  renderLogin(message);
}

setUnauthorizedHandler(() => { if (state.user) endSession('Sessiya tugadi. Qaytadan kiring'); });

// ---------- Sotuvchi / menejer ko'rinishi ----------
const cmCategories = (id) => state.categories.filter((c) => c.manager_id === id).map((c) => c.name).join(', ') || 'Kategoriya biriktirilmagan';

// Yuqoridagi almashtirgich: Ro'yxat | Doska
const viewSwitch = () => `
  <div class="toolbar view-switch">
    <div class="seg">
      <button class="${state.view === 'list' ? 'on' : ''}" data-view="list">📋 Ro‘yxat</button>
      <button class="${state.view === 'board' ? 'on' : ''}" data-view="board">🗂 Doska</button>
    </div>
    ${state.view === 'board' ? `<span class="hint">Kartani boshqa ustunga suring yoki «➜ Ko‘chirish»ni bosing${app.botOff ? '' : ' — javob Telegramga ham boradi'}.</span>` : ''}
  </div>`;

function renderShell() {
  const u = state.user;
  if (state.view === 'board') {
    $app.innerHTML = `${viewSwitch()}<section id="list-panel"></section>`;
    bindViewSwitch();
    return renderList();
  }
  if (u.role === 'seller') {
    $app.innerHTML = `<div class="layout"><aside class="panel" id="form-panel"></aside><section id="list-panel"></section></div>`;
    renderNewRequestForm();
  } else {
    $app.innerHTML = `
      <details class="panel" style="margin-bottom:16px"><summary><b>Sizning kategoriyalaringiz (${state.categories.filter((c) => c.manager_id === u.id).length} ta)</b></summary><p class="hint" style="font-size:13px">${esc(cmCategories(u.id))}</p></details>
      <section id="list-panel"></section>`;
  }
  $app.insertAdjacentHTML('afterbegin', viewSwitch());
  bindViewSwitch();
  renderList();
}

function bindViewSwitch() {
  $app.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => {
    state.view = b.dataset.view;
    localStorage.setItem('km-view', state.view);
    renderShell();
  }));
}

function renderNewRequestForm() {
  const el = document.getElementById('form-panel');
  el.innerHTML = `
    <h2>Yangi so‘rov</h2>
    <form id="new-req">
      <label>Kategoriya *</label>
      <input type="search" id="cat-search" placeholder="Qidirish: masalan, smartfon, xolodilnik…" autocomplete="off">
      <select name="categoryId" required size="6" style="margin-top:6px">
        ${state.categories.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}
      </select>
      <div class="hint" id="cat-hint">Kategoriyani tanlasangiz, so‘rov mas’ul menejerga avtomatik boradi.</div>

      <label>Model *</label>
      <input name="model" required maxlength="200" placeholder="Masalan: iPhone 16 Pro Max">

      <div class="row">
        <div><label>Rangi</label><input name="color" maxlength="100" placeholder="Desert Titanium"></div>
        <div><label>Xotira</label><input name="memory" maxlength="100" placeholder="256 GB"></div>
      </div>

      <label>Qo‘shimcha ma’lumot</label>
      <textarea name="details" maxlength="1000" placeholder="Soni, holati, muddati va h.k."></textarea>

      <label>Mijoz (ism, telefon)</label>
      <input name="customer" maxlength="200" placeholder="Ixtiyoriy">

      <button class="btn full" type="submit">Mas’ul menejerga yuborish</button>
    </form>`;

  const form = el.querySelector('form');
  const search = document.getElementById('cat-search');
  // Qidiruv: yozilgan so'zga mos kategoriyalarnigina ko'rsatadi (katta-kichik harf, o‘/o' farqi hisobga olinmaydi).
  const norm = (s) => s.toLowerCase().replace(/[‘’ʻʼ`]/g, "'");
  search.addEventListener('input', () => {
    const q = norm(search.value.trim());
    let first = null;
    for (const opt of form.categoryId.options) {
      const show = !q || norm(opt.text).includes(q);
      opt.hidden = !show;
      if (show && !first) first = opt;
    }
    const cur = form.categoryId.selectedOptions[0];
    if (first && (!cur || cur.hidden)) { form.categoryId.value = first.value; form.categoryId.dispatchEvent(new Event('change')); }
  });
  form.categoryId.addEventListener('change', () => {
    const c = state.categories.find((x) => x.id === Number(form.categoryId.value));
    document.getElementById('cat-hint').innerHTML = c
      ? `${c.hint ? esc(c.hint) + '<br>' : ''}Mas’ul menejer: <b>${esc(c.manager_name)}</b>`
      : 'Kategoriyani tanlasangiz, so‘rov mas’ul menejerga avtomatik boradi.';
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button');
    btn.disabled = true;
    try {
      const r = await call('POST', '/api/requests', Object.fromEntries(new FormData(form)));
      toast(`So‘rov №${r.id} ${r.manager_name}ga yuborildi`);
      form.reset();
      search.dispatchEvent(new Event('input'));
      form.categoryId.value = '';
      form.categoryId.dispatchEvent(new Event('change'));
      state.tab = 'waiting';
      await refresh();
    } catch (err) { toast(err.message, true); } finally { btn.disabled = false; }
  });
}

function renderList() {
  const el = document.getElementById('list-panel');
  if (!el) return;
  if (state.view === 'board') {
    return renderBoard(el, state.requests, { role: state.user.role, showTimes: false, ui: state.board, reload: () => { state.lastJson = ''; return refresh(); } });
  }
  const tabs = TABS[state.user.role];
  const tab = tabs.find((t) => t.id === state.tab) || tabs[0];
  const items = state.requests.filter((r) => tab.statuses.includes(r.status));

  el.innerHTML = `
    <div class="tabs">
      ${tabs.map((t) => {
        const n = state.requests.filter((r) => t.statuses.includes(r.status)).length;
        const badge = t.alert && n ? `<span class="badge">${n}</span>` : `<span class="count">${n}</span>`;
        return `<button class="tab ${t.id === tab.id ? 'active' : ''}" data-tab="${t.id}">${t.title}${badge}</button>`;
      }).join('')}
    </div>
    <div class="list">
      ${items.length ? items.map(renderCard).join('') : `<div class="empty">Bu yerda hozircha so‘rov yo‘q</div>`}
    </div>`;

  el.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => { state.tab = b.dataset.tab; renderList(); }));
  el.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => act(b.dataset.act, Number(b.dataset.id), b)));
  el.querySelectorAll('[data-chat]').forEach((b) => b.addEventListener('click', () => openChat(state.requests.find((r) => r.id === Number(b.dataset.chat)))));
  el.querySelectorAll('[data-ka]').forEach((b) => b.addEventListener('click', () => cardAction(state.requests.find((r) => r.id === Number(b.dataset.id)), b.dataset.ka, () => { state.lastJson = ''; return refresh(); })));
  el.querySelectorAll('[data-photo]').forEach((b) => b.addEventListener('click', () => openPhoto(state.requests.find((r) => r.id === Number(b.dataset.photo)))));
  el.querySelectorAll('.reply input, .reply textarea').forEach((inp) =>
    inp.addEventListener('input', () => {
      const id = inp.closest('.reply').dataset.id;
      state.drafts[id] = { ...state.drafts[id], [inp.name]: inp.value };
    }));
}

function renderCard(r) {
  const isCm = state.user.role === 'cm';
  const needsAction = isCm ? ['new', 'buy'].includes(r.status) : r.status === 'priced';
  const facts = [
    ['Kategoriya', r.category],
    ['Rangi', r.color],
    ['Xotira', r.memory],
    isCm ? ['Sotuvchi', r.seller_name] : ['Menejer', r.manager_name],
    ['Filial', r.branch],
    ['Mijoz', r.customer],
  ].filter(([, v]) => v);

  const offer = r.price != null ? `
    <div class="offer">
      <div><small>Narx</small><span class="price">${money(r.price)}</span></div>
      ${r.partner ? `<div><small>Hamkor</small><b>${esc(r.partner)}</b></div>` : ''}
      ${r.cm_comment ? `<div><small>Menejer izohi</small>${esc(r.cm_comment)}</div>` : ''}
    </div>` : '';

  let actions = '';
  if (!isCm && r.status === 'priced') {
    actions = `<div class="actions">
      <button class="btn green" data-act="buy" data-id="${r.id}">Sotib olish</button>
      <button class="btn red" data-act="reject" data-id="${r.id}">Rad etish</button>
    </div>`;
  }
  if (isCm && r.status === 'new') {
    const d = state.drafts[r.id] || {};
    actions = `
      <div class="reply" data-id="${r.id}">
        <label>Narx (so‘m) *</label><input name="price" inputmode="numeric" placeholder="15 900 000" value="${esc(d.price)}">
        <label>Izoh</label>
        <textarea name="comment" maxlength="1000" placeholder="Yetkazish muddati, kafolat va h.k.">${esc(d.comment)}</textarea>
        <div class="actions"><button class="btn" data-act="price" data-id="${r.id}">Javob yuborish</button></div>
      </div>`;
  }
  if (isCm && r.status === 'buy') {
    actions = `
      <div class="branch-big">Buyurtma qilinadigan filial: ${esc(r.branch)}</div>
      <div class="actions"><button class="btn green" data-ka="purchased" data-id="${r.id}">📦 Mahsulot keldi</button></div>`;
  }
  // «Mahsulot keldi»: sotuvchi — mijozga berdi yoki brak; menejer — brakni almashtirish yoki yopish
  if (!isCm && r.status === 'done' && !r.delivered && !r.defect) {
    actions = `<div class="actions"><button class="btn green" data-ka="delivered" data-id="${r.id}">✅ Mijozga berildi</button><button class="btn red" data-ka="defect" data-id="${r.id}">⚠️ Brak</button></div>`;
  }
  if (isCm && r.status === 'done' && r.defect && !r.defect_closed) {
    actions = `<div class="actions"><button class="btn" data-ka="replace" data-id="${r.id}">🔁 Almashtirish</button><button class="btn light" data-ka="defect_close" data-id="${r.id}">Yopish (qaytarildi)</button></div>`;
  }
  if (r.status === 'done' && (r.delivered || r.defect)) {
    actions = (r.delivered ? '<div class="note">✅ Mijozga berildi — jarayon yakunlandi</div>'
      : `<div class="note">⚠️ Brak${r.defect_closed ? ' — yopildi' : ''}: ${esc(r.defect_note || '')}</div>`) + actions;
  }

  return `
    <article class="req ${needsAction ? 'attention' : ''}">
      <div class="req-head">
        <div>
          <div class="req-title">${esc(r.model)}</div>
          <div class="req-sub">So‘rov №${r.id}</div>
        </div>
        <span class="status ${r.status}">${STATUS[r.status]}</span>
      </div>
      <dl class="facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      <button class="btn light small req-chat" type="button" data-chat="${r.id}">💬 Chat${r.msg_count ? ` (${r.msg_count})` : ''}</button>
      ${r.has_photo ? `<button class="btn light small req-chat" type="button" data-photo="${r.id}">📷 Rasm</button>` : ''}
      ${r.details ? `<div class="note">${esc(r.details)}</div>` : ''}
      ${offer}
      ${actions}
    </article>`;
}

// ---------- Amallar ----------
async function act(action, id, btn) {
  let body;
  if (action === 'price') {
    const box = btn.closest('.reply');
    body = {
      price: box.querySelector('[name=price]').value,
      comment: box.querySelector('[name=comment]').value,
    };
  }
  if (action === 'reject' && !confirm('So‘rovni rad etasizmi? U yopiladi.')) return;
  if (action === 'purchased' && !confirm('Mahsulot sotib olindi deb belgilaysizmi?')) return;

  btn.disabled = true;
  try {
    await call('POST', `/api/requests/${id}/${action}`, body);
    if (action === 'price') delete state.drafts[id];
    toast({
      price: 'Javob sotuvchiga yuborildi',
      buy: 'Menejerga «sotib olinsin» xabari yuborildi',
      reject: 'So‘rov rad etildi va yopildi',
      purchased: 'Sotib olindi deb belgilandi',
    }[action]);
    await refresh();
  } catch (err) {
    toast(err.message, true);
    btn.disabled = false;
  }
}

// ---------- Yangilanish ----------
async function refresh() {
  if (!state.user || state.user.role === 'admin') return;
  try {
    // Bitta so'rovda: ro'yxat + yangi bildirishnomalar
    const poll = await call('GET', `/api/poll${state.lastNotifId != null ? `?after=${state.lastNotifId}` : ''}`);
    const list = poll.requests;
    const json = JSON.stringify(list);
    const alertTabs = TABS[state.user.role].filter((t) => t.alert).flatMap((t) => t.statuses);
    const alerts = list.filter((r) => alertTabs.includes(r.status));

    // Yangi bildirishnomalar: ovoz + ekrandagi xabar (+ ilova orqa fonda bo'lsa tizim xabari)
    if (state.lastNotifId != null) {
      const { last_id, items } = poll.notifications;
      state.lastNotifId = last_id;
      if (items.length) {
        const n = items[items.length - 1];
        toast(items.length > 1 ? `${n.title} (yana ${items.length - 1} ta yangi xabar)` : `${n.title} — ${n.body}`);
        beep();
        items.forEach(showSystemNotification);
      }
    }
    document.title = alerts.length ? `(${alerts.length}) KM · BARAKA` : 'KM · BARAKA';

    if (json !== state.lastJson && !boardBusy()) {
      state.lastJson = json;
      state.requests = list;
      // Foydalanuvchi narx yozayotgan bo'lsa, fokus va kursorni saqlab qolamiz
      const focused = document.activeElement;
      const key = focused?.closest?.('.reply') ? [focused.closest('.reply').dataset.id, focused.name, focused.selectionStart] : null;
      renderList();
      if (key) {
        const el = document.querySelector(`.reply[data-id="${key[0]}"] [name="${key[1]}"]`);
        if (el) { el.focus(); try { el.setSelectionRange(key[2], key[2]); } catch { /* */ } }
      }
    }
  } catch { /* tarmoq xatosi — keyingi safar urinamiz */ }
}

// ---------- Ishga tushirish ----------
(async function init() {
  localStorage.removeItem('km-user'); // eski (parolsiz) kirish usulidan qolgan yozuv
  await initServiceWorker(); // push obunasi uchun avval service worker kerak
  // Ekranda bo'lsa har 12 soniyada, orqa fonda — daqiqada bir marta (u yerda push ishlaydi)
  let lastPoll = 0;
  setInterval(() => {
    if (Date.now() - lastPoll < (document.hidden ? POLL_HIDDEN_MS : POLL_MS) - 500) return;
    lastPoll = Date.now();
    refresh();
  }, 2000);
  // Har 3 soniyada: oxirgi o'zgarish raqami. Bot orqali kelgan so'rov saytda 3 soniyada ko'rinadi.
  let stamp = null;
  setInterval(async () => {
    if (document.hidden || !state.user || state.user.role === 'admin') return;
    try {
      const { v } = await call('GET', '/api/stamp');
      if (stamp != null && v !== stamp) { lastPoll = Date.now(); refresh(); }
      stamp = v;
    } catch { /* */ }
  }, STAMP_MS);
  // Ilova qayta ochilganda: shu qurilmaning bildirishnoma obunasi hozirgi xodimga bog'langanini yangilaymiz
  let lastSync = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    lastPoll = Date.now(); refresh();
    if (state.user && state.user.role !== 'admin' && Date.now() - lastSync > 60000) { lastSync = Date.now(); syncPush().then(renderNotifyControls); }
  });
  if (!session.token) return renderLogin();
  try {
    await startSession(await call('GET', '/api/me'));
  } catch {
    session.token = null;
    renderLogin();
  }
})();
