// Bosh admin paneli: Dashbord, So'rovlar (vaqtlar bilan), Xodimlar, Kategoriyalar.
// Vaqt ma'lumotlari faqat shu yerda ko'rinadi.

import { call, esc, money, toast, duration, dateTime, STATUS, ROLE_TEXT } from './lib.js';
import { etaText } from './eta.js';

const REFRESH_MS = 15000;
const SLOW_ANSWER_MIN = 30; // shundan uzoq javob — sariq bilan belgilanadi

const PERIODS = [
  { id: 'today', title: 'Bugun' },
  { id: '7', title: '7 kun' },
  { id: '30', title: '30 kun' },
  { id: 'all', title: 'Hammasi' },
];
const SECTIONS = [
  { id: 'dashboard', title: 'Dashbord' },
  { id: 'board', title: 'Doska' },
  { id: 'requests', title: 'So‘rovlar' },
  { id: 'users', title: 'Xodimlar' },
  { id: 'categories', title: 'Kategoriyalar' },
];

const A = {
  root: null,
  section: 'dashboard',
  period: '30',
  filters: { manager: '', seller: '', status: '' },
  users: [],
  categories: [],
  lastJson: '',
  timer: null,
  editingId: null,
  board: { manager: '', open: new Set(), more: new Set() }, // Doska: tanlangan menejer, ochilgan kartochkalar
  detailed: new Set(), // «Batafsil» ochilgan doiralar (yangilanganda ham ochiq qoladi)
};

export function renderAdmin(root, categories) {
  A.root = root;
  A.categories = categories;
  A.lastJson = '';
  root.innerHTML = `
    <nav class="tabs admin-nav" id="admin-nav"></nav>
    <div id="admin-tools"></div>
    <section id="admin-body"><div class="empty">Yuklanmoqda…</div></section>`;
  stopAdmin();
  A.timer = setInterval(() => { if (['dashboard', 'board', 'requests'].includes(A.section)) load(true); }, REFRESH_MS);
  show(A.section);
}

export function stopAdmin() {
  clearInterval(A.timer);
  A.timer = null;
}

function show(section) {
  A.section = section;
  A.lastJson = '';
  A.editingId = null;
  document.getElementById('admin-nav').innerHTML = SECTIONS.map((s) =>
    `<button class="tab ${s.id === section ? 'active' : ''}" data-sec="${s.id}">${s.title}</button>`).join('');
  document.querySelectorAll('[data-sec]').forEach((b) => b.addEventListener('click', () => show(b.dataset.sec)));
  renderTools();
  load();
}

// Davr tanlash (Bugun / 7 kun / ...) faqat Dashbord va So'rovlarda
function renderTools() {
  const el = document.getElementById('admin-tools');
  if (!['dashboard', 'board', 'requests'].includes(A.section)) { el.innerHTML = ''; return; }
  el.innerHTML = `
    <div class="toolbar">
      <div class="seg">${PERIODS.map((p) => `<button class="${p.id === A.period ? 'on' : ''}" data-period="${p.id}">${p.title}</button>`).join('')}</div>
      <button class="btn small light" id="reload">Yangilash</button>
    </div>`;
  el.querySelectorAll('[data-period]').forEach((b) => b.addEventListener('click', () => { A.period = b.dataset.period; renderTools(); load(); }));
  document.getElementById('reload').addEventListener('click', () => load());
}

async function load(silent = false) {
  try {
    if (A.section === 'dashboard') {
      const data = await call('GET', `/api/admin/stats?period=${A.period}`);
      if (changed(data)) renderDashboard(data);
    } else if (A.section === 'board') {
      if (!A.users.length) A.users = await call('GET', '/api/admin/users');
      const data = await call('GET', `/api/admin/requests?period=${A.period}`);
      if (changed(data)) renderBoard(data);
    } else if (A.section === 'requests') {
      if (!A.users.length) A.users = await call('GET', '/api/admin/users');
      const q = new URLSearchParams({ period: A.period, ...A.filters });
      const data = await call('GET', `/api/admin/requests?${q}`);
      if (changed(data)) renderRequests(data);
    } else if (A.section === 'users') {
      A.users = await call('GET', '/api/admin/users');
      renderUsers();
    } else if (A.section === 'categories') {
      [A.users, A.categories] = await Promise.all([call('GET', '/api/admin/users'), call('GET', '/api/categories')]);
      renderCategories();
    }
  } catch (err) { if (!silent) toast(err.message, true); }
}

function changed(data) {
  const json = JSON.stringify(data);
  if (json === A.lastJson) return false;
  A.lastJson = json;
  return true;
}

const body = () => document.getElementById('admin-body');
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

// ---------- Dashbord ----------
function renderDashboard({ totals: t, managers, sellers, branches = [], categories = [] }) {
  const bought = t.buy + t.done;            // sotuvchi "Sotib olish"ni bosgan
  const open = t.new + t.priced;            // hali yakunlanmagan
  const decided = bought + t.rejected;

  const tile = (label, value, sub = '', cls = '') =>
    `<div class="stat ${cls}"><div class="stat-label">${label}</div><div class="stat-value">${value}</div><div class="stat-sub">${sub}</div></div>`;

  // Natijalar chizig'i: sotib olindi / rad etildi / jarayonda — har biri yonida soni va foizi yozilgan
  const seg = (n, cls, label) => (n ? `<span class="seg-${cls}" style="flex:${n}" title="${label}: ${n} ta (${pct(n, t.total)}%)"></span>` : '');

  body().innerHTML = `
    <div class="stats">
      ${tile('Jami so‘rovlar', t.total, '', 'lead')}
      ${tile('Sotib olindi', bought, `${t.done} tasi yakunlangan · ${t.buy} tasi buyurtma qilinmoqda`, 'good')}
      ${tile('Rad etildi', t.rejected, decided ? `qaror qilinganlarning ${pct(t.rejected, decided)}%` : '', 'bad')}
      ${tile('Jarayonda', open, `${t.new} tasi narx kutmoqda · ${t.priced} tasi sotuvchi javobini`)}
      ${tile('O‘rtacha javob vaqti', duration(t.avg_answer_min), 'so‘rovdan narx berilguncha', 'time')}
      ${tile('O‘rtacha yetkazish', duration(t.avg_deliver_min), '«Sotib olish»dan «Sotib olindi»gacha', 'time')}
    </div>

    <div class="panel">
      <h2>Natijalar</h2>
      ${t.total ? `
        <div class="outcome">${seg(bought, 'good', 'Sotib olindi')}${seg(t.rejected, 'bad', 'Rad etildi')}${seg(open, 'open', 'Jarayonda')}</div>
        <div class="legend">
          <span><i class="seg-good"></i>Sotib olindi — <b>${bought}</b> (${pct(bought, t.total)}%)</span>
          <span><i class="seg-bad"></i>Rad etildi — <b>${t.rejected}</b> (${pct(t.rejected, t.total)}%)</span>
          <span><i class="seg-open"></i>Jarayonda — <b>${open}</b> (${pct(open, t.total)}%)</span>
        </div>` : '<div class="hint">Bu davrda so‘rov yo‘q</div>'}
    </div>

    ${t.total ? breakdowns(t, categories, branches, sellers) : ''}

    <div class="panel">
      <h2>Kategoriya menejerlari</h2>
      <div class="table-wrap"><table class="grid">
        <thead><tr>
          <th>Menejer</th><th class="num">So‘rovlar</th><th class="num">O‘rtacha javob</th><th class="num">Eng tez / eng sekin</th>
          <th class="num">Sotib olindi</th><th class="num">Rad etildi</th><th class="num">O‘rtacha yetkazish</th><th>Hozir kutmoqda</th>
        </tr></thead>
        <tbody>${managers.map((m) => `
          <tr class="clickable" data-manager="${m.id}" title="Shu menejer so‘rovlarini ko‘rish">
            <td><b>${esc(m.name)}</b>${m.active ? '' : ' <span class="muted">(faol emas)</span>'}</td>
            <td class="num">${m.total}</td>
            <td class="num ${m.avg_answer_min > SLOW_ANSWER_MIN ? 'slow' : ''}">${duration(m.avg_answer_min)}</td>
            <td class="num muted">${m.answered ? `${duration(m.min_answer_min)} / ${duration(m.max_answer_min)}` : '—'}</td>
            <td class="num">${m.bought}</td>
            <td class="num">${m.rejected}</td>
            <td class="num">${duration(m.avg_deliver_min)}</td>
            <td>${waiting(m)}</td>
          </tr>`).join('')}
        </tbody>
      </table></div>
    </div>

    <div class="panel">
      <h2>Sotuvchi maslahatchilar</h2>
      <div class="table-wrap"><table class="grid">
        <thead><tr>
          <th>Sotuvchi</th><th>Filial</th><th class="num">So‘rovlar</th><th class="num">Sotib olindi</th>
          <th class="num">Rad etildi</th><th class="num">Ochiq</th><th class="num">Qaror vaqti (o‘rtacha)</th>
        </tr></thead>
        <tbody>${sellers.map((s) => `
          <tr class="clickable" data-seller="${s.id}" title="Shu sotuvchi so‘rovlarini ko‘rish">
            <td><b>${esc(s.name)}</b>${s.active ? '' : ' <span class="muted">(faol emas)</span>'}</td>
            <td>${esc(s.branch)}</td>
            <td class="num">${s.total}</td>
            <td class="num">${s.bought}</td>
            <td class="num">${s.rejected}</td>
            <td class="num">${s.open}</td>
            <td class="num">${duration(s.avg_decide_min)}</td>
          </tr>`).join('')}
        </tbody>
      </table></div>
    </div>`;

  bindDonuts(body());
  body().querySelectorAll('[data-manager]').forEach((tr) => tr.addEventListener('click', () => {
    A.filters = { manager: tr.dataset.manager, seller: '', status: '' };
    show('requests');
  }));
  body().querySelectorAll('[data-seller]').forEach((tr) => tr.addEventListener('click', () => {
    A.filters = { manager: '', seller: tr.dataset.seller, status: '' };
    show('requests');
  }));
}

// ---------- Diagrammalar: kategoriyalar, filiallar, xodimlar kesimida ----------
// Ranglar sayt uslubida (ko'k, oltin, firuza, marjon, binafsha, yashil, pushti, moviy) — rang-ko'rlik tekshiruvidan o'tgan.
// 9–16-o'rinlar — shu ranglarning och tusi (ota kategoriyalar 16 ta). Rang ota kategoriyaga biriktiriladi
// (jami so'rovlar bo'yicha tartibda) — barcha doiralarda bir guruh bir xil rangda.
const BASE = ['#1d4ed8', '#e8a500', '#0f9f8f', '#e5673b', '#6a4ce2', '#2f9e44', '#d6538f', '#0891b2'];
const PALETTE = [...BASE, '#93b4f7', '#f5d37a', '#7fd6cb', '#f4ab8f', '#b3a5f2', '#93d4a0', '#eda3c4', '#7fcde0'];
const OTHER_COLOR = '#c3c9d6';
const TOP = BASE.length; // filiallar uchun
const NO_PARENT = 'Guruhsiz';

// Kategoriyalarni ota kategoriya bo'yicha guruhlash: [{ name, total, bought, rejected, open, children: [...] }]
function groupByParent(categories) {
  const map = new Map();
  for (const c of categories) {
    const key = c.parent || NO_PARENT;
    if (!map.has(key)) map.set(key, { name: key, total: 0, bought: 0, rejected: 0, open: 0, children: [] });
    const g = map.get(key);
    for (const f of ['total', 'bought', 'rejected', 'open']) g[f] += c[f];
    g.children.push(c);
  }
  return [...map.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

// Ota kategoriyalar doirasi. Birlamchi: bo'lak va ro'yxat — ota kategoriyalar.
// «Batafsil»: bo'laklar — ichki (bola) kategoriyalar (ota kategoriya rangida), ro'yxatda ota ostida bolalari.
function parentDonut(title, groups, field, colorOf, centerLabel, cls) {
  const parents = groups.filter((g) => g[field]).map((g) => ({ name: g.name, value: g[field], color: colorOf(g),
    children: g.children.filter((c) => c[field]).sort((a, b) => b[field] - a[field] || a.name.localeCompare(b.name))
      .map((c) => ({ name: c.name, value: c[field], color: colorOf(g) })) }))
    .sort((a, b) => b.value - a.value);
  const total = parents.reduce((n, x) => n + x.value, 0);
  if (!total) return donut(title, [], centerLabel, cls);
  const open = A.detailed.has(title);
  const row = (x, sub) => `<li class="${sub ? 'sub' : ''}"><i style="background:${x.color}"></i><span class="nm" title="${esc(x.name)}">${esc(x.name)}</span><b>${x.value}</b><span class="pc">${pct(x.value, total)}%</span></li>`;
  return `
    <div class="donut-card ${cls} ${open ? 'detailed' : ''}" data-key="${esc(title)}">
      <div class="dc-head"><h3>${title}</h3>
        <button class="btn small light dc-toggle" type="button">${open ? 'Qisqacha ▴' : 'Batafsil ▾'}</button></div>
      <div class="v-sum">
        ${ring(title, parents, total, centerLabel)}
        <ul class="donut-legend">${parents.map((x) => row(x)).join('')}</ul>
      </div>
      <div class="v-det">
        ${ring(title, parents.flatMap((x) => x.children), total, centerLabel)}
        <ul class="donut-legend">${parents.map((x) => `<li class="grp"><i style="background:${x.color}"></i><span class="nm" title="${esc(x.name)}">${esc(x.name)}</span><b>${x.value}</b><span class="pc">${pct(x.value, total)}%</span></li>${x.children.map((ch) => row(ch, true)).join('')}`).join('')}</ul>
      </div>
    </div>`;
}

// items: [{ key, name, value, color }] → bir doirada; kichiklari «Boshqalar» ga yig'iladi
function foldItems(rows, field, colorOf) {
  const items = [];
  let other = 0, otherN = 0;
  for (const r of rows) {
    if (!r[field]) continue;
    const color = colorOf(r);
    if (color) items.push({ name: r.name, value: r[field], color });
    else { other += r[field]; otherN++; }
  }
  items.sort((a, b) => b.value - a.value);
  if (other) items.push({ name: `Boshqalar (${otherN} ta)`, value: other, color: OTHER_COLOR });
  return items;
}

// SVG halqa: har bo'lak orasida 2px oq tirqish; bo'lak ustiga kelinsa markazda nomi, soni va foizi
function donut(title, items, centerLabel, cls = '') {
  const total = items.reduce((n, x) => n + x.value, 0);
  return `
    <div class="donut-card ${cls}">
      <h3>${title}</h3>
      ${total ? `
      ${ring(title, items, total, centerLabel)}
      <ul class="donut-legend">${items.map((x) => `
        <li><i style="background:${x.color}"></i><span class="nm" title="${esc(x.name)}">${esc(x.name)}</span><b>${x.value}</b><span class="pc">${pct(x.value, total)}%</span></li>`).join('')}
      </ul>` : '<div class="hint donut-empty">Bu davrda yo‘q</div>'}
    </div>`;
}

function ring(title, items, total, centerLabel) {
  const R = 70, W = 24, C = 2 * Math.PI * R, GAP = items.length > 1 ? 2 : 0;
  let off = 0;
  const arcs = items.map((x) => {
    const len = (x.value / total) * C;
    const a = `<circle class="arc" r="${R}" cx="90" cy="90" fill="none" stroke="${x.color}" stroke-width="${W}"
      stroke-dasharray="${Math.max(len - GAP, 0.5)} ${C}" stroke-dashoffset="${-off}"
      data-name="${esc(x.name)}" data-value="${x.value}" data-pct="${pct(x.value, total)}"><title>${esc(x.name)}: ${x.value} ta (${pct(x.value, total)}%)</title></circle>`;
    off += len;
    return a;
  }).join('');
  return `
      <div class="donut" data-total="${total}" data-label="${esc(centerLabel)}">
        <svg viewBox="0 0 180 180" role="img" aria-label="${esc(title)}: ${total} ta">
          <g transform="rotate(-90 90 90)">${arcs}</g>
        </svg>
        <div class="donut-center"><b>${total}</b><span>${esc(centerLabel)}</span></div>
      </div>`;
}

function bindDonuts(root) {
  root.querySelectorAll('.dc-toggle').forEach((b) => b.addEventListener('click', () => {
    const card = b.closest('.donut-card');
    const open = card.classList.toggle('detailed');
    if (open) A.detailed.add(card.dataset.key); else A.detailed.delete(card.dataset.key);
    b.textContent = open ? 'Qisqacha ▴' : 'Batafsil ▾';
  }));
  root.querySelectorAll('.donut').forEach((d) => {
    const center = d.querySelector('.donut-center');
    const reset = () => { center.innerHTML = `<b>${d.dataset.total}</b><span>${esc(d.dataset.label)}</span>`; d.classList.remove('hover'); };
    d.querySelectorAll('.arc').forEach((a) => {
      a.addEventListener('mouseenter', () => {
        d.classList.add('hover');
        d.querySelectorAll('.arc').forEach((x) => x.classList.toggle('on', x === a));
        center.innerHTML = `<b>${a.dataset.value}</b><span>${esc(a.dataset.name)} · ${a.dataset.pct}%</span>`;
      });
      a.addEventListener('mouseleave', () => { d.querySelectorAll('.arc').forEach((x) => x.classList.remove('on')); reset(); });
    });
  });
}

// Gorizontal chiziqlar ro'yxati: nom — chiziq — qiymat
function barList(rows, valueOf, labelOf, subOf = () => '') {
  const max = Math.max(...rows.map(valueOf), 0) || 1;
  return `<ul class="bars">${rows.map((r) => `
    <li><span class="nm" title="${esc(r.name)}">${esc(r.name)}${subOf(r) ? `<small>${subOf(r)}</small>` : ''}</span>
      <span class="track"><span class="fill" style="width:${Math.max((valueOf(r) / max) * 100, 1.5)}%"></span></span>
      <b>${labelOf(r)}</b></li>`).join('')}</ul>`;
}

function breakdowns(t, categories, branches, sellers) {
  const groups = groupByParent(categories);
  const groupColors = new Map(groups.map((g, i) => [g.name, PALETTE[i] || OTHER_COLOR]));
  const groupColor = (g) => groupColors.get(g.name);
  const catColor = (c) => groupColors.get(c.parent || NO_PARENT);
  const bought = t.buy + t.done, open = t.new + t.priced;
  const timed = categories.filter((c) => c.avg_answer_min != null).sort((a, b) => b.avg_answer_min - a.avg_answer_min);
  const branchColors = new Map(branches.slice(0, TOP).map((b, i) => [b.branch, PALETTE[i]]));
  const activeSellers = sellers.filter((s) => s.total);
  return `
    <div class="panel">
      <h2>Kategoriyalar kesimida</h2>
      <div class="hint">Ota kategoriyalar bo‘yicha. «Batafsil» bosilsa — ichki (bola) kategoriyalar.</div>
      <div class="donut-grid">
        ${parentDonut('Jami so‘rovlar', groups, 'total', groupColor, 'jami so‘rov', 'lead')}
        ${parentDonut('Sotib olindi', groups, 'bought', groupColor, 'sotib olindi', 'good')}
        ${parentDonut('Rad etildi', groups, 'rejected', groupColor, 'rad etildi', 'bad')}
        ${parentDonut('Jarayonda', groups, 'open', groupColor, 'jarayonda', '')}
      </div>
      <details class="all-cats">
        <summary>Barcha kategoriyalar — ${categories.length} ta (son va foiz)</summary>
        <div class="table-wrap"><table class="grid">
          <thead><tr><th>Kategoriya</th><th>Ota kategoriya</th><th class="num">Jami</th><th class="num">Sotib olindi</th><th class="num">Rad etildi</th>
            <th class="num">Jarayonda</th><th class="num">O‘rtacha javob</th><th class="num">O‘rtacha yetkazish</th></tr></thead>
          <tbody>${groups.flatMap((g) => g.children).map((c) => `<tr>
            <td><i class="dot" style="background:${catColor(c) || OTHER_COLOR}"></i>${esc(c.name)}</td>
            <td class="muted">${esc(c.parent || NO_PARENT)}</td>
            <td class="num"><b>${c.total}</b> <span class="muted">${pct(c.total, t.total)}%</span></td>
            <td class="num">${c.bought} <span class="muted">${pct(c.bought, bought)}%</span></td>
            <td class="num">${c.rejected} <span class="muted">${pct(c.rejected, t.rejected)}%</span></td>
            <td class="num">${c.open} <span class="muted">${pct(c.open, open)}%</span></td>
            <td class="num">${duration(c.avg_answer_min)}</td>
            <td class="num">${duration(c.avg_deliver_min)}</td></tr>`).join('')}
          </tbody>
        </table></div>
      </details>
    </div>

    <div class="panel">
      <h2>O‘rtacha javob vaqti — kategoriyalar kesimida</h2>
      <div class="hint">So‘rov yuborilgandan narx berilguncha. Eng sekinlari yuqorida.</div>
      ${timed.length ? barList(timed, (c) => c.avg_answer_min, (c) => duration(c.avg_answer_min),
        (c) => (c.avg_deliver_min != null ? `yetkazish: ${duration(c.avg_deliver_min)}` : '')) : '<div class="hint">Bu davrda narx berilmagan</div>'}
    </div>

    <div class="split">
      <div class="panel">
        <h2>Filiallar kesimida</h2>
        <div class="donut-grid one">
          ${donut('Murojaatlar soni', foldItems(branches.map((b) => ({ ...b, name: b.branch })), 'total', (b) => branchColors.get(b.branch)), 'murojaat')}
        </div>
      </div>
      <div class="panel">
        <h2>Xodimlar kesimida</h2>
        <div class="hint">Sotuvchi maslahatchilar — murojaatlar soni</div>
        ${activeSellers.length ? barList(activeSellers, (s) => s.total, (s) => s.total,
          (s) => `${esc(s.branch)} · sotib olindi ${s.bought} · rad ${s.rejected}`) : '<div class="hint">Bu davrda murojaat yo‘q</div>'}
      </div>
    </div>`;
}

function waiting(m) {
  const parts = [];
  if (m.waiting_price) parts.push(`<span class="pill warn">${m.waiting_price} ta narx · eng uzog‘i ${duration(m.oldest_waiting_min)}</span>`);
  if (m.waiting_purchase) parts.push(`<span class="pill">${m.waiting_purchase} ta sotib olish</span>`);
  return parts.join(' ') || '<span class="muted">—</span>';
}

// ---------- Doska: har menejer uchun buyurtmalar ustunlarda (holat bo'yicha) ----------
const COLUMNS = [
  { id: 'new', title: 'Yangi murojaat', hint: 'qabul qilinmagan', color: 'var(--gold)', test: (r) => r.status === 'new' && !r.accepted_at },
  { id: 'accepted', title: 'Qabul qilindi', hint: 'narx tayyorlanmoqda', color: '#93b4f7', test: (r) => r.status === 'new' && !!r.accepted_at },
  { id: 'priced', title: 'Narx berildi', hint: 'sotuvchi javobi kutilmoqda', color: '#1d4ed8', test: (r) => r.status === 'priced' },
  { id: 'buy', title: 'Sotib olishda', hint: 'tasdiq va xarid', color: '#e5673b', test: (r) => r.status === 'buy' },
  { id: 'rejected', title: 'Bekor bo‘lgan', hint: 'rad etilgan', color: 'var(--red)', test: (r) => r.status === 'rejected' },
];
const COLUMN_LIMIT = 30; // yakunlangan ustunlarda birinchi 30 ta, qolgani «Yana» tugmasida

// Kartochkadagi vaqt: ustunga qarab — qancha kutyapti yoki qachon yopildi
function cardTime(r, col) {
  const since = (at) => (at ? duration((Date.now() - Date.parse(at.replace(' ', 'T') + '+05:00')) / 60000) : '—');
  if (col === 'new') return `<span class="wait">⏳ ${since(r.created_at)} kutmoqda</span>`;
  if (col === 'accepted') return `✋ ${since(r.created_at)} oldin kelgan`;
  if (col === 'priced') return `💵 javob vaqti: ${duration(r.answer_min)}`;
  if (col === 'buy') return r.buy_confirmed_at ? '✅ tasdiqlandi, xarid' : '🛒 tasdiq kutilmoqda';
  if (col === 'done') return `📦 ${dateTime(r.purchased_at)}`;
  return `🚫 ${dateTime(r.decided_at)}`;
}

function boardCard(r, col) {
  const open = A.board.open.has(r.id);
  const extra = [r.color, r.memory].filter(Boolean).join(', ');
  return `
    <div class="kcard ${open ? 'open' : ''}" data-card="${r.id}">
      <div class="kc-title">№${r.id} · ${esc(r.model)}</div>
      <div class="kc-date">${dateTime(r.created_at)}</div>
      <div class="kc-state">${cardTime(r, col)}</div>
      <div class="kc-who">${esc(r.seller_name)} · ${esc(r.branch)}</div>
      ${r.price != null ? `<div class="kc-price">${money(r.price)}${r.cm_comment && col !== 'buy' ? ` <span>· ${esc(r.cm_comment)}</span>` : ''}</div>` : ''}
      ${col === 'buy' && r.cm_comment ? (() => { const e = etaText(r.cm_comment, r.priced_at); return `<div class="kc-eta${e.late ? ' late' : ''}" title="Menejer yozgan: ${esc(r.cm_comment)}">⏱ ${esc(e.text)}</div>`; })() : ''}
      ${r.status === 'rejected' && r.reject_reason ? `<div class="kc-reason">Sabab: ${esc(r.reject_reason)}</div>` : ''}
      <div class="kc-more">
        ${extra ? `<div><b>Rang / xotira:</b> ${esc(extra)}</div>` : ''}
        ${r.details ? `<div><b>Ma’lumot:</b> ${esc(r.details)}</div>` : ''}
        ${r.customer ? `<div><b>Mijoz:</b> ${esc(r.customer)}</div>` : ''}
        ${r.partner ? `<div><b>Hamkor:</b> ${esc(r.partner)}</div>` : ''}
        ${r.reopen_count ? `<div><b>Qayta so‘ralgan:</b> ${r.reopen_count} marta${r.prev_price ? ` (oldingi narx ${money(r.prev_price)})` : ''}</div>` : ''}
        <div><b>Bosqichlar:</b> yuborildi ${dateTime(r.created_at)}${r.priced_at ? ` → narx ${dateTime(r.priced_at)}` : ''}${r.decided_at ? ` → qaror ${dateTime(r.decided_at)}` : ''}${r.purchased_at ? ` → sotib olindi ${dateTime(r.purchased_at)}` : ''}</div>
      </div>
      <div class="kc-foot"><span title="${esc(r.category)}">${esc(r.category)}</span><button class="kc-dots" type="button" title="Batafsil">•••</button></div>
    </div>`;
}

function renderBoard(list) {
  const openCount = (id) => list.filter((r) => r.manager_id === id && ['new', 'priced', 'buy'].includes(r.status)).length;
  // Menejerlar: ochiq buyurtmasi ko'pi oldinda
  const cms = A.users.filter((u) => u.role === 'cm' && u.active).sort((a, b) => openCount(b.id) - openCount(a.id) || a.name.localeCompare(b.name));
  if (!cms.some((m) => String(m.id) === String(A.board.manager))) A.board.manager = cms[0] ? String(cms[0].id) : '';
  const mine = list.filter((r) => String(r.manager_id) === A.board.manager);
  body().innerHTML = `
    <div class="kmgr">${cms.map((m) => `
      <button class="kmgr-btn ${String(m.id) === A.board.manager ? 'on' : ''}" data-mgr="${m.id}">${esc(m.name)}
        <span class="kbadge">${openCount(m.id)}</span></button>`).join('')}
    </div>
    <div class="kboard">${COLUMNS.map((col) => {
      const items = mine.filter(col.test);
      const limit = A.board.more.has(col.id) ? items.length : COLUMN_LIMIT;
      return `
      <section class="kcol" style="--col:${col.color}">
        <header><span class="kc-name" title="${col.hint}">${col.title}</span><span class="kbadge">${items.length}</span></header>
        <div class="kcol-body">
          ${items.slice(0, limit).map((r) => boardCard(r, col.id)).join('') || '<div class="kempty">—</div>'}
          ${items.length > limit ? `<button class="btn small light kmore" data-more="${col.id}">Yana ${items.length - limit} ta</button>` : ''}
        </div>
      </section>`;
    }).join('')}
    </div>`;
  body().querySelectorAll('[data-mgr]').forEach((b) => b.addEventListener('click', () => {
    A.board.manager = b.dataset.mgr; A.lastJson = ''; renderBoard(list);
  }));
  body().querySelectorAll('[data-card]').forEach((c) => c.addEventListener('click', () => {
    const id = Number(c.dataset.card);
    if (c.classList.toggle('open')) A.board.open.add(id); else A.board.open.delete(id);
  }));
  body().querySelectorAll('[data-more]').forEach((b) => b.addEventListener('click', () => {
    A.board.more.add(b.dataset.more); renderBoard(list);
  }));
}

// ---------- So'rovlar (vaqtlar bilan) ----------
function renderRequests(list) {
  const opt = (arr, cur, label) => `<option value="">${label}</option>` +
    arr.map(([v, t]) => `<option value="${v}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(t)}</option>`).join('');
  const cms = A.users.filter((u) => u.role === 'cm').map((u) => [u.id, u.name]);
  const sellers = A.users.filter((u) => u.role === 'seller').map((u) => [u.id, `${u.name} (${u.branch})`]);

  // Har bir bosqich: vaqt va undan oldingi bosqichdan qancha o'tgani
  const step = (at, min, slow) => (at
    ? `${dateTime(at)}<br><span class="dur ${slow ? 'slow' : ''}">${duration(min)} o‘tib</span>`
    : '<span class="muted">—</span>');

  body().innerHTML = `
    <div class="filters">
      <select data-f="manager">${opt(cms, A.filters.manager, 'Barcha menejerlar')}</select>
      <select data-f="seller">${opt(sellers, A.filters.seller, 'Barcha sotuvchilar')}</select>
      <select data-f="status">${opt(Object.entries(STATUS), A.filters.status, 'Barcha holatlar')}</select>
      <span class="muted">${list.length} ta so‘rov</span>
    </div>
    <div class="panel flush"><div class="table-wrap"><table class="grid">
      <thead><tr>
        <th>№</th><th>Sotuvchi → Menejer</th><th>Mahsulot</th><th>Holat</th>
        <th>Yuborildi</th><th>Narx berildi</th><th>Sotuvchi qarori</th><th>Sotib olindi</th><th>Narx · hamkor</th>
      </tr></thead>
      <tbody>${list.length ? list.map((r) => `
        <tr>
          <td class="muted">${r.id}</td>
          <td><b>${esc(r.seller_name)}</b> <span class="muted">· ${esc(r.branch)}</span><br>→ ${esc(r.manager_name)}</td>
          <td><b>${esc(r.model)}</b>${[r.color, r.memory].filter(Boolean).length ? ` <span class="muted">${esc([r.color, r.memory].filter(Boolean).join(', '))}</span>` : ''}
            <br><span class="muted">${esc(r.category)}${r.details ? ' · ' + esc(r.details) : ''}</span></td>
          <td><span class="status ${r.status}">${STATUS[r.status]}</span></td>
          <td>${dateTime(r.created_at)}</td>
          <td>${step(r.priced_at, r.answer_min, r.answer_min > SLOW_ANSWER_MIN)}</td>
          <td>${r.decided_at ? `${r.status === 'rejected' ? 'Rad etdi' : 'Sotib olishni so‘radi'}<br>${step(r.decided_at, r.decide_min)}` : '<span class="muted">—</span>'}</td>
          <td>${step(r.purchased_at, r.deliver_min)}</td>
          <td>${r.price != null ? `${money(r.price)}<br><span class="muted">${esc(r.partner)}</span>` : '<span class="muted">—</span>'}</td>
        </tr>`).join('') : `<tr><td colspan="9" class="empty-cell">Bu davrda so‘rov yo‘q</td></tr>`}
      </tbody>
    </table></div></div>`;

  body().querySelectorAll('[data-f]').forEach((s) => s.addEventListener('change', () => {
    A.filters[s.dataset.f] = s.value;
    load();
  }));
}

// ---------- Xodimlar ----------
function userForm(u = {}) {
  const role = u.role || 'seller';
  return `
    <div class="row3">
      <div><label>Ism-familiya *</label><input name="name" required maxlength="200" value="${esc(u.name)}"></div>
      <div><label>Roli *</label><select name="role">${Object.entries(ROLE_TEXT).map(([v, t]) => `<option value="${v}" ${v === role ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <div class="branch-field" ${role === 'seller' ? '' : 'hidden'}><label>Filial *</label><input name="branch" maxlength="100" value="${esc(u.branch)}" placeholder="F1" list="branches"></div>
      <div><label>Login${u.id ? ' *' : ''}</label><input name="login" maxlength="40" value="${esc(u.login)}" placeholder="${u.id ? '' : 'bo‘sh qolsa familiyadan yasaladi'}" autocapitalize="none" spellcheck="false"></div>
      ${u.id ? '' : '<div><label>Parol</label><input name="password" maxlength="100" placeholder="bo‘sh qolsa avtomatik beriladi" autocomplete="new-password"></div>'}
    </div>`;
}

function renderUsers() {
  const branches = [...new Set(A.users.map((u) => u.branch).filter(Boolean))].sort();
  const row = (u) => {
    if (A.editingId === u.id) {
      return `<tr class="editing"><td colspan="7"><form class="edit-user" data-id="${u.id}">${userForm(u)}
        <div class="actions"><button class="btn small" type="submit">Saqlash</button><button class="btn small light" type="button" data-cancel>Bekor qilish</button></div></form></td></tr>`;
    }
    return `
      <tr class="${u.active ? '' : 'inactive'}">
        <td><b>${esc(u.name)}</b></td>
        <td>${ROLE_TEXT[u.role]}${u.role === 'cm' ? ` <span class="muted">· ${u.categories} ta kategoriya</span>` : ''}</td>
        <td>${esc(u.branch || '—')}</td>
        <td><code>${esc(u.login)}</code></td>
        <td>${u.has_password ? '<span class="pill ok">bor</span>' : '<span class="pill warn">berilmagan</span>'}</td>
        <td>${u.active ? 'Faol' : '<span class="muted">Faol emas</span>'}</td>
        <td class="row-actions">
          <button class="btn small light" data-edit="${u.id}">Tahrirlash</button>
          <button class="btn small light" data-pass="${u.id}">${u.has_password ? 'Yangi parol' : 'Parol berish'}</button>
          ${u.role === 'admin' ? '' : `<button class="btn small light" data-toggle="${u.id}">${u.active ? 'Faolsizlantirish' : 'Faollashtirish'}</button>`}
        </td>
      </tr>`;
  };
  const noPass = A.users.filter((u) => u.active && !u.has_password).length;

  body().innerHTML = `
    <datalist id="branches">${branches.map((b) => `<option value="${esc(b)}">`).join('')}</datalist>
    <div id="secret-box"></div>
    <details class="panel" id="add-user" ${A.users.length ? '' : 'open'}>
      <summary><b>+ Yangi xodim qo‘shish</b></summary>
      <form id="new-user">${userForm()}<div class="actions"><button class="btn" type="submit">Qo‘shish</button></div></form>
    </details>
    ${noPass ? `<div class="notice">${noPass} ta xodimga hali parol berilmagan — ular tizimga kira olmaydi. «Parol berish» tugmasini bosing.</div>` : ''}
    <div class="panel flush"><div class="table-wrap"><table class="grid">
      <thead><tr><th>Ism-familiya</th><th>Roli</th><th>Filial</th><th>Login</th><th>Parol</th><th>Holat</th><th></th></tr></thead>
      <tbody>${A.users.map(row).join('')}</tbody>
    </table></div></div>`;

  // Rol "sotuvchi" bo'lsa — filial maydoni ko'rinadi
  body().querySelectorAll('select[name=role]').forEach((s) => s.addEventListener('change', () => {
    s.closest('form').querySelector('.branch-field').hidden = s.value !== 'seller';
  }));

  document.getElementById('new-user').addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target));
    try {
      const { user, password } = await call('POST', '/api/admin/users', data);
      A.users = await call('GET', '/api/admin/users');
      renderUsers();
      showSecret(user, password, 'Yangi xodim qo‘shildi');
    } catch (err) { toast(err.message, true); }
  });

  body().querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => { A.editingId = Number(b.dataset.edit); renderUsers(); }));
  body().querySelector('[data-cancel]')?.addEventListener('click', () => { A.editingId = null; renderUsers(); });
  body().querySelector('.edit-user')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await call('POST', `/api/admin/users/${e.target.dataset.id}`, Object.fromEntries(new FormData(e.target)));
      A.editingId = null;
      A.users = await call('GET', '/api/admin/users');
      renderUsers();
      toast('Saqlandi');
    } catch (err) { toast(err.message, true); }
  });

  body().querySelectorAll('[data-pass]').forEach((b) => b.addEventListener('click', async () => {
    const u = A.users.find((x) => x.id === Number(b.dataset.pass));
    if (u.has_password && !confirm(`${u.name} uchun yangi parol yaratilsinmi? Eski parol ishlamay qoladi.`)) return;
    try {
      const { password } = await call('POST', `/api/admin/users/${u.id}/password`);
      A.users = await call('GET', '/api/admin/users');
      renderUsers();
      showSecret(u, password, 'Yangi parol yaratildi');
    } catch (err) { toast(err.message, true); }
  }));

  body().querySelectorAll('[data-toggle]').forEach((b) => b.addEventListener('click', async () => {
    const u = A.users.find((x) => x.id === Number(b.dataset.toggle));
    if (u.active && !confirm(`${u.name} faolsizlantirilsinmi? U tizimga kira olmaydi.`)) return;
    try {
      await call('POST', `/api/admin/users/${u.id}`, { active: !u.active });
      A.users = await call('GET', '/api/admin/users');
      renderUsers();
    } catch (err) { toast(err.message, true); }
  }));
}

// Parol faqat bir marta ko'rsatiladi (bazada shifrlangan holda saqlanadi, uni qayta ko'rib bo'lmaydi)
function showSecret(user, password, title) {
  const box = document.getElementById('secret-box');
  const textToCopy = `KM tizimi\nLogin: ${user.login}\nParol: ${password}`;
  box.innerHTML = `
    <div class="secret">
      <div><b>${title}: ${esc(user.name)}</b></div>
      <div class="secret-values">Login: <code>${esc(user.login)}</code> &nbsp; Parol: <code>${esc(password)}</code></div>
      <div class="hint">Parolni hozir xodimga bering — keyin uni ko‘rib bo‘lmaydi (faqat yangisini yaratish mumkin).</div>
      <div class="actions"><button class="btn small" id="copy-secret">Nusxa olish</button><button class="btn small light" id="close-secret">Yopish</button></div>
    </div>`;
  box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  document.getElementById('copy-secret').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(textToCopy); toast('Nusxa olindi'); } catch { toast('Nusxa olib bo‘lmadi — qo‘lda yozib oling', true); }
  });
  document.getElementById('close-secret').addEventListener('click', () => { box.innerHTML = ''; });
}

// ---------- Kategoriyalar ----------
function renderCategories() {
  const cms = A.users.filter((u) => u.role === 'cm' && u.active);
  const mgrSelect = (cur, name = 'manager_id') =>
    `<select name="${name}">${cms.map((m) => `<option value="${m.id}" ${m.id === cur ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>`;

  body().innerHTML = `
    <details class="panel">
      <summary><b>+ Yangi kategoriya</b></summary>
      <form id="new-cat" class="row3">
        <div><label>Nomi *</label><input name="name" required maxlength="200"></div>
        <div><label>Mas’ul menejer *</label>${mgrSelect(null)}</div>
        <div class="actions" style="align-self:end"><button class="btn" type="submit">Qo‘shish</button></div>
      </form>
    </details>
    <div class="filters">
      <input type="search" id="cat-filter" placeholder="Kategoriya qidirish…">
      <span class="muted">${A.categories.length} ta kategoriya. Menejerni almashtirsangiz, yangi so‘rovlar yangi menejerga boradi (eski so‘rovlar o‘z menejerida qoladi).</span>
    </div>
    <div class="panel flush"><div class="table-wrap"><table class="grid">
      <thead><tr><th>Kategoriya</th><th>Mas’ul menejer</th></tr></thead>
      <tbody>${A.categories.map((c) => `
        <tr data-name="${esc(c.name.toLowerCase())}"><td>${esc(c.name)}</td><td>${mgrSelect(c.manager_id, `cat-${c.id}`)}</td></tr>`).join('')}
      </tbody>
    </table></div></div>`;

  document.getElementById('cat-filter').addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    body().querySelectorAll('tr[data-name]').forEach((tr) => { tr.hidden = q && !tr.dataset.name.includes(q); });
  });
  body().querySelectorAll('select[name^="cat-"]').forEach((s) => s.addEventListener('change', async () => {
    const id = s.name.slice(4);
    try {
      await call('POST', `/api/admin/categories/${id}`, { manager_id: Number(s.value) });
      toast(`Kategoriya ${s.selectedOptions[0].text}ga o‘tkazildi`);
    } catch (err) { toast(err.message, true); load(); }
  }));
  document.getElementById('new-cat').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await call('POST', '/api/admin/categories', Object.fromEntries(new FormData(e.target)));
      toast('Kategoriya qo‘shildi');
      load();
    } catch (err) { toast(err.message, true); }
  });
}
