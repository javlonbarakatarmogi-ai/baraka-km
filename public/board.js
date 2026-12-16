// Doska (kanban): so'rovlar holat bo'yicha ustunlarda. Kartani boshqa ustunga surish —
// Telegram botdagi tugma bilan bir xil amal: kerakli savollar shu yerda so'raladi, javob esa
// server orqali Telegramga ham boradi (kanal posti izohi va botga xabar).
// Admin (vaqtlar bilan), menejer va sotuvchi (vaqtsiz) bir xil moduldan foydalanadi.

import { call, esc, money, toast, duration, dateTime } from './lib.js';
import { etaFor } from './eta.js';

export const COLUMNS = [
  { id: 'new', title: 'Yangi murojaat', hint: 'qabul qilinmagan', color: 'var(--gold)', test: (r) => r.status === 'new' && !accepted(r) },
  { id: 'accepted', title: 'Qabul qilindi', hint: 'narx tayyorlanmoqda', color: '#93b4f7', test: (r) => r.status === 'new' && accepted(r) },
  // Sotuvchi «Sotib olish»ni bosgan, lekin menejer hali «Sotib olishda»ga o'tkazmagan karta — shu ustunda qoladi
  { id: 'priced', title: 'Narx berildi', hint: 'sotuvchi javobi kutilmoqda', color: '#1d4ed8', test: (r) => r.status === 'priced' || (r.status === 'buy' && !confirmed(r)) },
  { id: 'buy', title: 'Sotib olishda', hint: 'menejer tasdiqlagan, xarid', color: '#e5673b', test: (r) => r.status === 'buy' && confirmed(r) },
  { id: 'rejected', title: 'Rad etilgan', hint: 'rad etilgan', color: 'var(--red)', test: (r) => r.status === 'rejected' },
  { id: 'branch', title: 'Boshqa filialda bor', hint: 'sotuvchi menejerdan so‘rab oladi', color: '#7c3aed', test: (r) => r.status === 'branch' },
];
const COLUMN_LIMIT = 30; // har ustunda birinchi 30 ta, qolgani «Yana» tugmasida
const REFUSE_REASONS = ['Narx qimmat', 'Muddati uzoq', 'Boshqa joydan olindi', 'Fikridan qaytdi']; // botdagi bilan bir xil

// Admin yozuvida vaqtlar bor, menejer/sotuvchida — faqat belgilar
const accepted = (r) => !!(r.accepted_at || r.accepted);
const confirmed = (r) => !!(r.buy_confirmed_at || r.confirmed);
const colOf = (r) => COLUMNS.find((c) => c.test(r))?.id;

// Qaysi ustundan qaysi ustunga kim sura oladi (botdagi tugmalar bilan bir xil qoidalar).
// Har biri: [amal, kim bajaradi]
// «Narx berildi» → «Sotib olishda»: sotuvchi «Sotib olish»ni bosgan bo'lsa — menejer tasdig'i (confirm),
// bosmagan bo'lsa — menejerga ogohlantirish (buy_wait). Sotuvchi o'zi sursa — «Sotib olish» (buy).
const MOVES = {
  'new>accepted': [['accept', 'cm']],
  'new>priced': [['price', 'cm']],
  'accepted>priced': [['price', 'cm']],
  'new>rejected': [['decline', 'cm'], ['reject', 'seller']],
  'accepted>rejected': [['decline', 'cm'], ['reject', 'seller']],
  'priced>buy': [['confirm', 'cm'], ['buy', 'seller']],
  'priced>rejected': [['reject', 'seller']],
  'new>branch': [['branch', 'cm']],
  'accepted>branch': [['branch', 'cm']],
};
const sellerChose = (r) => r.status === 'buy'; // sotuvchi «Sotib olish»ni bosgan (tasdiq kutilmoqda)
function movesFor(role, r, to) {
  let list = (MOVES[`${colOf(r)}>${to}`] || []).filter(([, who]) => role === 'admin' || role === who);
  if (colOf(r) === 'priced') {
    // sotuvchi tanlagach: unga boshqa qadam yo'q; tanlamagan bo'lsa: menejer surganda — ogohlantirish
    list = sellerChose(r) ? list.filter(([a]) => a === 'confirm') : list.map(([a, w]) => [a === 'confirm' ? 'buy_wait' : a, w]);
    if (role === 'admin' && !sellerChose(r) && to === 'buy') list = [['buy_wait', 'cm']];
  }
  return list;
}
const targetsFor = (role, r) => COLUMNS.map((c) => c.id).filter((to) => movesFor(role, r, to).length);

let B = null; // joriy doska holati
let busy = false; // surish yoki oyna ochiq — avtomatik yangilanish doskani qayta chizmasin
export const boardBusy = () => busy;

// opts: { role, showTimes, ui: { open: Set, more: Set }, reload: async () => {} }
// Mobil ilova uchun qo'shimcha: onOpen(id) — kartani bosganda (ochish o'rniga), onChat(id) — 💬 tugmasi
const svg = (d) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON_DATE = svg('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>'); // kalendar
const ICON_BRANCH = svg('<path d="M3 21h18M5 21V8l7-5 7 5v13"/><path d="M9 21v-6h6v6"/>'); // bino (filial)
const dmy = (d) => d.split('-').reverse().join('.');
const dayOf = (r) => (r.created_day || r.created_at || '').slice(0, 10);

// opts.hint — doska ustidagi izoh (chapda); o'ngda: sana va filial filtrlari, «Yangilash»
export function renderBoard(el, list, opts) {
  B = { el, list, ...opts };
  const date = opts.ui.date || ''; // tanlangan sana (YYYY-MM-DD): shu kuni tushgan buyurtmalar
  const branch = opts.ui.branch || ''; // tanlangan filial (F1, F3…)
  const branches = [...new Set(list.map((r) => r.branch).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'uz', { numeric: true }));
  const showBranch = opts.role !== 'seller'; // sotuvchi faqat o'z filialini ko'radi — unga kerak emas
  const shown = list.filter((r) => (!date || dayOf(r) === date) && (!branch || r.branch === branch));
  const chip = (icon, label, clear) => `<span class="kdate-chip">${icon}<span>${label}</span><button type="button" ${clear} title="Filtrni olib tashlash">✕</button></span>`;
  el.innerHTML = `
  <div class="kbar">
    <div class="hint">${opts.hint || ''}</div>
    <div class="kbar-tools">
      ${date ? chip(ICON_DATE, dmy(date), 'data-kdate-clear') : ''}
      ${branch ? chip(ICON_BRANCH, esc(branch), 'data-kbranch-clear') : ''}
      ${date || branch ? `<span class="kfound">${shown.length} ta</span>` : ''}
      <span class="kfilter-wrap"><button type="button" class="btn small light kfilter ${date ? 'on' : ''}" data-kfilter title="Buyurtma tushgan sana bo‘yicha filtr" aria-label="Sana bo‘yicha filtr">${ICON_DATE}<span>Sana</span></button>
        <input type="date" data-kdate value="${date}" tabindex="-1" aria-label="Buyurtma tushgan sana"></span>
      ${showBranch ? `<span class="kfilter-wrap"><button type="button" class="btn small light kfilter ${branch ? 'on' : ''}" tabindex="-1" aria-hidden="true">${ICON_BRANCH}<span>Filial</span></button>
        <select class="kbranch-select" data-kbranch title="Filial bo‘yicha filtr" aria-label="Filial bo‘yicha filtr">
          <option value="">Barcha filiallar</option>${branches.map((b) => `<option value="${esc(b)}" ${b === branch ? 'selected' : ''}>${esc(b)}</option>`).join('')}
        </select></span>` : ''}
      <button type="button" class="btn small light" data-kreload>↻ Yangilash</button>
    </div>
  </div>
  <div class="kboard">${COLUMNS.map((col) => {
    const items = shown.filter(col.test);
    const limit = opts.ui.more.has(col.id) ? items.length : COLUMN_LIMIT;
    return `
      <section class="kcol" style="--col:${col.color}" data-col="${col.id}">
        <header><span class="kc-name" title="${col.hint}">${col.title}</span><span class="kbadge">${items.length}</span></header>
        <div class="kcol-body">
          ${items.slice(0, limit).map((r) => card(r, col.id)).join('') || '<div class="kempty">—</div>'}
          ${items.length > limit ? `<button class="btn small light kmore" data-more="${col.id}">Yana ${items.length - limit} ta</button>` : ''}
        </div>
      </section>`;
  }).join('')}</div>`;
  bind();
}

function cardTime(r, col) {
  if (!B.showTimes) {
    return {
      new: '<span class="wait">⏳ qabul kutilmoqda</span>', accepted: '✋ menejer ko‘rib chiqyapti', priced: '💵 narx berildi',
      buy: confirmed(r) ? '✅ tasdiqlandi, xarid' : '🛒 tasdiq kutilmoqda', rejected: '🚫 rad etildi', branch: '📍 boshqa filialda bor',
    }[col];
  }
  const since = (at) => (at ? duration((Date.now() - Date.parse(at.replace(' ', 'T') + '+05:00')) / 60000) : '—');
  if (col === 'new') return `<span class="wait">⏳ ${since(r.created_at)} kutmoqda</span>`;
  if (col === 'accepted') return `✋ ${since(r.created_at)} oldin kelgan`;
  if (col === 'priced') return `💵 javob vaqti: ${duration(r.answer_min)}`;
  if (col === 'buy') return confirmed(r) ? '✅ tasdiqlandi, xarid' : '🛒 tasdiq kutilmoqda';
  return `${col === 'branch' ? '📍' : '🚫'} ${dateTime(r.decided_at)}`;
}

function card(r, col) {
  const open = B.ui.open.has(r.id);
  const extra = [r.color, r.memory].filter(Boolean).join(', ');
  const targets = targetsFor(B.role, r);
  const canConfirm = sellerChose(r) && !confirmed(r) && ['cm', 'admin'].includes(B.role);
  const canBuy = r.status === 'priced' && B.role === 'seller';
  const eta = col === 'buy' ? etaFor(r) : null;
  const who = B.role === 'seller' ? `Menejer: ${esc(r.manager_name)}` : `${esc(r.seller_name)} · ${esc(r.branch)}`;
  return `
    <div class="kcard ${open ? 'open' : ''} ${targets.length ? 'movable' : ''}" data-card="${r.id}" ${targets.length ? 'draggable="true"' : ''}>
      <div class="kc-title">№${r.id} · ${esc(r.model)}</div>
      ${r.created_at ? `<div class="kc-date">${dateTime(r.created_at)}</div>` : ''}
      <div class="kc-state">${cardTime(r, col)}</div>
      <div class="kc-who">${who}</div>
      ${r.price != null ? `<div class="kc-price">${money(r.price)}${r.cm_comment && col !== 'buy' ? ` <span>· ${esc(r.cm_comment)}</span>` : ''}</div>` : ''}
      ${eta ? `<div class="kc-eta${eta.late ? ' late' : ''}" title="Menejer yozgan: ${esc(r.cm_comment)}">⏱ ${esc(eta.text)}</div>` : ''}
      ${r.status === 'rejected' ? `<div class="kc-reason">Sabab: ${r.reject_reason ? esc(r.reject_reason) : '<i>menejer Telegram izohida yozmoqda…</i>'}</div>` : ''}
      ${r.status === 'branch' && r.other_branch ? `<div class="kc-branch">📍 Filial: <b>${esc(r.other_branch)}</b>${B.role === 'seller' ? ' — menejerdan so‘rab oling' : ''}</div>` : ''}
      ${sellerChose(r) && !confirmed(r) ? `<div class="kc-chose">🛒 Sotuvchi «Sotib olish»ni bosdi${B.role === 'seller' ? ' — menejer tasdig‘i kutilmoqda' : ' — «Sotib olishda»ga o‘tkazing'}</div>` : ''}
      ${canConfirm || canBuy || targets.length ? `<div class="kc-acts">
        ${canConfirm ? `<button class="btn small green" type="button" data-confirm="${r.id}">✅ Sotib olishga o‘tkazish</button>` : ''}
        ${canBuy ? `<button class="btn small green" type="button" data-buy="${r.id}">✅ Sotib olish</button>` : ''}
        ${targets.length ? `<button class="btn small light" type="button" data-move="${r.id}" title="Yoki kartani sichqoncha bilan boshqa ustunga suring">➜ Ko‘chirish</button>` : ''}
      </div>` : ''}
      <div class="kc-more">
        ${extra ? `<div><b>Rang / xotira:</b> ${esc(extra)}</div>` : ''}
        ${r.details ? `<div><b>Ma’lumot:</b> ${esc(r.details)}</div>` : ''}
        ${r.customer ? `<div><b>Mijoz:</b> ${esc(r.customer)}</div>` : ''}
        ${r.partner ? `<div><b>Hamkor:</b> ${esc(r.partner)}</div>` : ''}
        ${B.role !== 'seller' ? '' : `<div><b>Filial:</b> ${esc(r.branch)}</div>`}
        ${r.reopen_count ? `<div><b>Qayta so‘ralgan:</b> ${r.reopen_count} marta${r.prev_price ? ` (oldingi narx ${money(r.prev_price)})` : ''}</div>` : ''}
        ${B.showTimes ? `<div><b>Bosqichlar:</b> yuborildi ${dateTime(r.created_at)}${r.priced_at ? ` → narx ${dateTime(r.priced_at)}` : ''}${r.decided_at ? ` → qaror ${dateTime(r.decided_at)}` : ''}${r.purchased_at ? ` → sotib olindi ${dateTime(r.purchased_at)}` : ''}</div>` : ''}
      </div>
      <div class="kc-foot"><span title="${esc(r.category)}">${esc(r.category)}</span><button class="kc-chat${r.msg_count ? ' has' : ''}" type="button" data-chat="${r.id}" title="Sotuvchi va menejer yozishmasi (mobil ilova bilan umumiy)">💬${r.msg_count ? ` ${r.msg_count}` : ''}</button><button class="kc-dots" type="button" title="Batafsil">•••</button></div>
    </div>`;
}

function bind() {
  const { el } = B;
  const di = el.querySelector('[data-kdate]');
  el.querySelector('[data-kfilter]').addEventListener('click', () => {
    try { di.showPicker(); } catch { di.focus(); di.click(); }
  });
  di.addEventListener('change', () => { B.ui.date = di.value; renderBoard(B.el, B.list, B); });
  el.querySelector('[data-kdate-clear]')?.addEventListener('click', () => { B.ui.date = ''; renderBoard(B.el, B.list, B); });
  el.querySelector('[data-kbranch]')?.addEventListener('change', (e) => { B.ui.branch = e.target.value; renderBoard(B.el, B.list, B); });
  el.querySelector('[data-kbranch-clear]')?.addEventListener('click', () => { B.ui.branch = ''; renderBoard(B.el, B.list, B); });
  el.querySelector('[data-kreload]').addEventListener('click', async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try { await B.reload?.(); } finally { b.disabled = false; }
  });
  const byId = (id) => B.list.find((r) => r.id === Number(id));
  el.querySelectorAll('[data-card]').forEach((c) => c.addEventListener('click', (e) => {
    if (Date.now() < suppressClickUntil) return; // barmoq bilan surib bo'lingandan keyingi «bosish» emas
    if (e.target.closest('button:not(.kc-dots)')) return;
    const id = Number(c.dataset.card);
    if (B.onOpen && !e.target.closest('.kc-dots')) return B.onOpen(id);
    if (c.classList.toggle('open')) B.ui.open.add(id); else B.ui.open.delete(id);
  }));
  el.querySelectorAll('[data-more]').forEach((b) => b.addEventListener('click', () => {
    B.ui.more.add(b.dataset.more); renderBoard(B.el, B.list, B);
  }));
  el.querySelectorAll('[data-confirm]').forEach((b) => b.addEventListener('click', () => confirmBuy(byId(b.dataset.confirm))));
  el.querySelectorAll('[data-buy]').forEach((b) => b.addEventListener('click', () => ask(byId(b.dataset.buy), 'buy')));
  el.querySelectorAll('[data-move]').forEach((b) => b.addEventListener('click', () => pickTarget(byId(b.dataset.move))));
  el.querySelectorAll('[data-chat]').forEach((b) => b.addEventListener('click', () => (B.onChat ? B.onChat(Number(b.dataset.chat)) : openChat(byId(b.dataset.chat)))));
  // Telefon/planshet: kartani barmoq bilan bosib turib boshqa ustunga surish (HTML5 surish sensorli ekranda ishlamaydi)
  el.querySelectorAll('.kcard[draggable]').forEach((c) => c.addEventListener('touchstart', (e) => touchDrag(e, c, byId), { passive: true }));

  // Sichqoncha bilan surish (kompyuter). Telefonda — «Ko‘chirish» tugmasi.
  let dragged = null;
  el.querySelectorAll('.kcard[draggable]').forEach((c) => {
    c.addEventListener('dragstart', (e) => {
      dragged = byId(c.dataset.card);
      busy = true;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(dragged.id));
      const ok = targetsFor(B.role, dragged);
      el.querySelectorAll('[data-col]').forEach((col) => col.classList.add(ok.includes(col.dataset.col) ? 'drop-ok' : 'drop-no'));
      requestAnimationFrame(() => c.classList.add('dragging'));
    });
    c.addEventListener('dragend', () => {
      c.classList.remove('dragging');
      el.querySelectorAll('[data-col]').forEach((col) => col.classList.remove('drop-ok', 'drop-no', 'drop-over'));
      if (!document.querySelector('.kmodal[open]')) busy = false;
      dragged = null;
    });
  });
  el.querySelectorAll('[data-col]').forEach((col) => {
    col.addEventListener('dragover', (e) => {
      if (!dragged || !col.classList.contains('drop-ok')) return;
      e.preventDefault();
      col.classList.add('drop-over');
    });
    col.addEventListener('dragleave', (e) => { if (!col.contains(e.relatedTarget)) col.classList.remove('drop-over'); });
    col.addEventListener('drop', (e) => {
      e.preventDefault();
      if (dragged && col.classList.contains('drop-ok')) startMove(dragged, col.dataset.col);
    });
  });
}

// ---------- Barmoq bilan surish (sensorli ekran) ----------
// Kartani ~0,35 soniya bosib turilsa — surish boshlanadi (undan oldin barmoq siljisa — bu oddiy aylantirish).
// Karta nusxasi barmoq ortidan yuradi, mos ustunlar ajratiladi, ekran chetida doska o'zi suriladi.
let suppressClickUntil = 0;
function touchDrag(e, card, byId) {
  if (e.touches.length !== 1 || e.target.closest('button, a, input, select')) return;
  const t0 = e.touches[0];
  let x = t0.clientX, y = t0.clientY, ghost = null, over = null, scrollTimer = null, active = false;
  const board = B.el.querySelector('.kboard');
  const cols = () => B.el.querySelectorAll('[data-col]');
  const cancelEarly = (ev) => { const t = ev.touches[0]; if (Math.hypot(t.clientX - x, t.clientY - y) > 10) cleanup(); };
  const hold = setTimeout(start, 350);
  card.addEventListener('touchmove', cancelEarly, { passive: true });
  card.addEventListener('touchend', cleanup, { once: true });
  card.addEventListener('touchcancel', cleanup, { once: true });

  function start() {
    card.removeEventListener('touchmove', cancelEarly);
    const r = byId(card.dataset.card);
    if (!r) return cleanup();
    active = true; busy = true;
    const ok = targetsFor(B.role, r);
    cols().forEach((col) => col.classList.add(ok.includes(col.dataset.col) ? 'drop-ok' : 'drop-no'));
    const rect = card.getBoundingClientRect();
    ghost = card.cloneNode(true);
    ghost.className = 'kcard kghost';
    Object.assign(ghost.style, { position: 'fixed', left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, zIndex: 50, pointerEvents: 'none' });
    ghost.dataset.dx = x - rect.left; ghost.dataset.dy = y - rect.top;
    B.el.appendChild(ghost); // doska ichida — uslublari saqlanadi
    card.classList.add('dragging');
    board.style.scrollSnapType = 'none'; // surish paytida ustunlarga «yopishish» xalaqit bermasin
    try { navigator.vibrate?.(30); } catch { /* */ }
    document.addEventListener('touchmove', move, { passive: false });
    document.addEventListener('touchend', drop, { once: true });
    document.addEventListener('touchcancel', cleanup, { once: true });
    // Ekran chetida: doska o'zi chapga/o'ngga suriladi
    scrollTimer = setInterval(() => {
      if (x < 36) board.scrollLeft -= 9; else if (x > innerWidth - 36) board.scrollLeft += 9;
      if (y < 90) scrollBy(0, -12); else if (y > innerHeight - 90) scrollBy(0, 12);
    }, 16);
  }
  function move(ev) {
    ev.preventDefault();
    x = ev.touches[0].clientX; y = ev.touches[0].clientY;
    ghost.style.left = `${x - ghost.dataset.dx}px`; ghost.style.top = `${y - ghost.dataset.dy}px`;
    // Ustun barmoq turgan gorizontal joy bo'yicha topiladi (bo'sh ustunning pasti ham hisob)
    const col = [...cols()].find((c) => { const q = c.getBoundingClientRect(); return x >= q.left && x <= q.right && y >= q.top; });
    if (col !== over) { over?.classList.remove('drop-over'); over = col?.classList.contains('drop-ok') ? col : null; over?.classList.add('drop-over'); }
  }
  function drop() {
    const target = over?.dataset.col;
    const r = byId(card.dataset.card);
    cleanup();
    suppressClickUntil = Date.now() + 400;
    if (target && r) startMove(r, target);
  }
  function cleanup() {
    clearTimeout(hold); clearInterval(scrollTimer);
    card.removeEventListener('touchmove', cancelEarly);
    document.removeEventListener('touchmove', move);
    ghost?.remove(); ghost = null;
    if (board) board.style.scrollSnapType = '';
    card.classList.remove('dragging');
    cols().forEach((col) => col.classList.remove('drop-ok', 'drop-no', 'drop-over'));
    if (active && !document.querySelector('.kmodal[open]')) busy = false;
    active = false;
  }
}

// ---------- Chat: so'rov bo'yicha sotuvchi ↔ menejer yozishmasi (mobil ilova bilan umumiy) ----------
export function openChat(r) {
  busy = true;
  const dlg = document.createElement('dialog');
  dlg.className = 'kmodal kchat';
  dlg.innerHTML = `<form>
      <h3>💬 Chat · №${r.id}</h3>
      <div class="kmodal-sub"><b>${esc(r.model)}</b> · ${esc(r.seller_name || '')} ↔ ${esc(r.manager_name || '')}</div>
      <div class="kchat-list"><div class="hint">Yuklanmoqda…</div></div>
      <div class="kmodal-err" hidden></div>
      <div class="kchat-send"><input name="body" maxlength="1000" placeholder="Xabar yozing…" autocomplete="off"><button class="btn" type="submit">Yuborish</button></div>
      <div class="actions"><button class="btn light" type="button" data-cancel>Yopish</button></div>
    </form>`;
  document.body.appendChild(dlg);
  const list = dlg.querySelector('.kchat-list');
  const err = dlg.querySelector('.kmodal-err');
  let last = '';
  const paint = (msgs) => {
    const json = JSON.stringify(msgs);
    if (json === last) return;
    last = json;
    list.innerHTML = msgs.length
      ? msgs.map((m) => `<div class="kmsg ${m.mine ? 'me' : ''}">${esc(m.body)}<small>${m.mine ? 'Siz' : esc(m.name)}${m.at ? ' · ' + dateTime(m.at) : ''}</small></div>`).join('')
      : '<div class="hint">Hali xabar yo‘q. Birinchi bo‘lib yozing — ikkinchi tomonga bildirishnoma boradi.</div>';
    list.scrollTop = list.scrollHeight;
  };
  const load = () => call('GET', `/api/requests/${r.id}/messages`).then(paint).catch((e) => { err.textContent = e.message; err.hidden = false; });
  load();
  const timer = setInterval(load, 4000);
  const close = () => { clearInterval(timer); dlg.close(); dlg.remove(); busy = false; if (last) B?.reload?.(); };
  dlg.querySelector('[data-cancel]').addEventListener('click', close);
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  dlg.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const inp = dlg.querySelector('[name=body]');
    const text = inp.value.trim();
    if (!text) return;
    const btn = dlg.querySelector('[type=submit]'); btn.disabled = true;
    try { paint(await call('POST', `/api/requests/${r.id}/messages`, { body: text })); inp.value = ''; err.hidden = true; }
    catch (ex) { err.textContent = ex.message; err.hidden = false; }
    finally { btn.disabled = false; inp.focus(); }
  });
  dlg.showModal();
  dlg.querySelector('[name=body]').focus();
}

// ---------- Oyna (savollar) ----------
function modal(title, inner, { submit = 'Yuborish', danger = false } = {}) {
  busy = true;
  const dlg = document.createElement('dialog');
  dlg.className = 'kmodal';
  dlg.innerHTML = `
    <form method="dialog">
      <h3>${title}</h3>
      ${inner}
      <div class="kmodal-err" hidden></div>
      <div class="actions">
        <button class="btn ${danger ? 'red' : ''}" value="ok" type="submit">${submit}</button>
        <button class="btn light" value="cancel" type="button" data-cancel>Bekor qilish</button>
      </div>
    </form>`;
  document.body.appendChild(dlg);
  const close = () => { dlg.close(); dlg.remove(); busy = false; };
  dlg.querySelector('[data-cancel]').addEventListener('click', close);
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  dlg.showModal();
  dlg.querySelector('input:not([type=radio]), textarea')?.focus();
  return { dlg, form: dlg.querySelector('form'), close, error: (msg) => {
    const e = dlg.querySelector('.kmodal-err'); e.textContent = msg; e.hidden = !msg;
  } };
}

// Oynadagi «Yuborish»: serverga amal, xato bo'lsa oynada ko'rsatiladi
function onSubmit(m, run) {
  m.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = m.form.querySelector('[type=submit]');
    btn.disabled = true;
    m.error('');
    try {
      const msg = await run(new FormData(m.form));
      if (msg === false) { btn.disabled = false; return; }
      m.close();
      toast(msg);
      await B.reload();
    } catch (err) { m.error(err.message); btn.disabled = false; }
  });
}

const head = (r) => `<div class="kmodal-sub">№${r.id} · <b>${esc(r.model)}</b>${r.price != null ? ` · ${money(r.price)}` : ''}</div>`;
const doAction = (r, action, body) => call('POST', `/api/requests/${r.id}/${action}`, body);
const TG_NOTE = '<div class="hint">Javob Telegramga ham boradi (kanaldagi post izohi va botga xabar).</div>';

// «Ko‘chirish» tugmasi: qaysi ustunga
function pickTarget(r) {
  const targets = targetsFor(B.role, r);
  if (targets.length === 1) return startMove(r, targets[0]);
  const m = modal('Qaysi bosqichga o‘tkazasiz?', `${head(r)}
    <div class="kmodal-choices">${targets.map((t) => {
      const col = COLUMNS.find((c) => c.id === t);
      return `<button class="btn light" type="button" data-to="${t}" style="border-left:4px solid ${col.color}">${col.title}</button>`;
    }).join('')}</div>`, { submit: '' });
  m.form.querySelector('[type=submit]').remove();
  m.form.querySelectorAll('[data-to]').forEach((b) => b.addEventListener('click', () => { m.close(); startMove(r, b.dataset.to); }));
}

function startMove(r, to) {
  const moves = movesFor(B.role, r, to);
  if (!moves.length) return;
  if (moves.length > 1) return chooseRejectKind(r); // admin: kim rad etdi?
  ask(r, moves[0][0]);
}

// Admin «Rad etilgan»ga sursa: menejer rad etdimi yoki mijoz otkaz qildimi
function chooseRejectKind(r) {
  const m = modal('Kim bekor qildi?', `${head(r)}
    <div class="kmodal-choices">
      <button class="btn light" type="button" data-kind="decline">🚫 Menejer rad etdi</button>
      <button class="btn light" type="button" data-kind="reject">🙅 Mijoz otkaz qildi</button>
    </div>`);
  m.form.querySelector('[type=submit]').remove();
  m.form.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', () => { m.close(); ask(r, b.dataset.kind); }));
}

// Har bir amal uchun botdagi savollar
function ask(r, action) {
  if (action === 'confirm') return confirmBuy(r);
  if (action === 'buy_wait') return sellerNotChosen(r);
  if (action === 'accept') {
    busy = true;
    return doAction(r, 'accept').then(() => { toast(`№${r.id} qabul qilindi`); return B.reload(); })
      .catch((err) => toast(err.message, true)).finally(() => { busy = false; });
  }
  if (action === 'price') {
    const m = modal('💰 Narx berish', `${head(r)}
      <label>Narx (so‘m) *</label>
      <input name="price" inputmode="numeric" required placeholder="15 900 000" autocomplete="off">
      <label>⏱ Mahsulot qancha vaqtda keladi? *</label>
      <input name="comment" required maxlength="1000" placeholder="Masalan: 3 kun, ertaga. Kafolat va boshqa izohni ham yozish mumkin">
      ${TG_NOTE}`);
    const price = m.form.price;
    price.addEventListener('input', () => {
      const digits = price.value.replace(/\D/g, '');
      price.value = digits ? Number(digits).toLocaleString('ru-RU').replace(/[\s,]/g, ' ') : '';
    });
    return onSubmit(m, async (fd) => {
      await doAction(r, 'price', { price: fd.get('price'), comment: fd.get('comment') });
      return `№${r.id}: narx sotuvchiga yuborildi`;
    });
  }
  if (action === 'branch') {
    const m = modal('📍 Boshqa filialda bor', `${head(r)}
      <label>Mahsulot qaysi filialda bor? *</label>
      <input name="branch" required maxlength="100" placeholder="Masalan: F3" autocomplete="off">
      <div class="hint">So‘rov yopiladi, sotuvchiga «menejerdan so‘rab oling» xabari boradi.</div>${TG_NOTE}`, { submit: 'Belgilash' });
    return onSubmit(m, async (fd) => {
      await doAction(r, 'branch', { branch: fd.get('branch') });
      return `№${r.id}: boshqa filialda bor`;
    });
  }
  if (action === 'decline') {
    const m = modal('🚫 Rad etish', `${head(r)}
      <label>Nima sababdan rad etyapsiz? *</label>
      <textarea name="reason" required maxlength="300" placeholder="Qisqacha yozing"></textarea>${TG_NOTE}`, { submit: 'Rad etish', danger: true });
    return onSubmit(m, async (fd) => {
      await doAction(r, 'decline', { reason: fd.get('reason') });
      return `№${r.id} rad etildi`;
    });
  }
  if (action === 'reject') {
    const m = modal('🙅 Mijoz otkaz qildi', `${head(r)}
      <label>Mijoz nima sababdan otkaz qildi? *</label>
      <div class="kmodal-reasons">${REFUSE_REASONS.map((x) => `<label><input type="radio" name="pick" value="${esc(x)}"> ${esc(x)}</label>`).join('')}
        <label><input type="radio" name="pick" value=""> ✍️ Boshqa sabab</label></div>
      <textarea name="other" maxlength="300" placeholder="Boshqa sabab" hidden></textarea>${TG_NOTE}`, { submit: 'Yopish', danger: true });
    const other = m.form.other;
    m.form.querySelectorAll('[name=pick]').forEach((x) => x.addEventListener('change', () => {
      other.hidden = x.value !== ''; if (!other.hidden) other.focus();
    }));
    return onSubmit(m, async (fd) => {
      const reason = (fd.get('pick') || fd.get('other') || '').trim();
      if (!fd.has('pick') || !reason) { m.error('Sababni tanlang yoki yozing'); return false; }
      await doAction(r, 'reject', { reason });
      return `№${r.id} yopildi`;
    });
  }
  if (action === 'buy') {
    const m = modal('✅ Sotib olish', `${head(r)}
      <p>Mijoz mahsulotni oladi. Menejerga xabar boradi — u tasdiqlab, kartani «Sotib olishda»ga o‘tkazadi.</p>${TG_NOTE}`, { submit: 'Sotib olish' });
    return onSubmit(m, async () => { await doAction(r, 'buy'); return `№${r.id}: menejerga yuborildi`; });
  }
}

// Menejer «Sotib olishda»ga sursa, lekin sotuvchi hali «Sotib olish»ni bosmagan — ogohlantirish
function sellerNotChosen(r) {
  const isAdmin = B.role === 'admin';
  const m = modal('⚠️ Sotuvchi «Sotib olish» tugmasini bosmadi', `${head(r)}
    <p>Narx va kelish muddati sotuvchiga yuborilgan, lekin <b>${esc(r.seller_name || 'sotuvchi')}</b> hali «✅ Sotib olish» tugmasini bosmadi.
    Sotuvchi tasdiqlagandan keyin kartani «Sotib olishda»ga o‘tkazishingiz mumkin.</p>
    ${isAdmin ? '<div class="hint">Admin: mijoz olishini aniq bilsangiz, sotuvchi nomidan «Sotib olish»ni bosib, darhol tasdiqlashingiz mumkin.</div>' : ''}`,
  { submit: isAdmin ? 'Sotuvchi nomidan sotib olish va tasdiqlash' : 'Tushunarli' });
  if (!isAdmin) {
    m.form.querySelector('[data-cancel]').remove();
    m.form.addEventListener('submit', (e) => { e.preventDefault(); m.close(); });
    return;
  }
  onSubmit(m, async () => { await doAction(r, 'buy', { autoConfirm: true }); return `№${r.id}: sotib olishda, tasdiqlandi`; });
}

function confirmBuy(r) {
  const m = modal('✅ Sotib olishga o‘tkazish', `${head(r)}
    <p>Sotuvchi «Sotib olish»ni bosgan. Tasdiqlaysizmi? Karta «Sotib olishda»ga o‘tadi, sotuvchiga «sotib olish jarayonida» xabari boradi.</p>
    <div class="branch-big">Filial: ${esc(r.branch)}</div>${TG_NOTE}`, { submit: 'Tasdiqlash' });
  onSubmit(m, async () => { await doAction(r, 'confirm'); return `№${r.id} tasdiqlandi`; });
}
