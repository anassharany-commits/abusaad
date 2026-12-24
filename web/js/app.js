// SAAD — الواجهة والتنقل.
import * as db from './db.js';
import * as sync from './sync.js';
import * as rep from './reports.js';
import { auth } from './drive.js';
import * as acct from './account.js';
import * as pin from './pin.js';
import * as cloud from './cloud.js';
import { icon } from './icons.js';
import { mockData } from './mock.js';
import { makeXlsx } from './xlsx.js';
import { esc, money, num, parseNumber, toMinor, settings, today, ymd, fmtDate, fmtDateTime, relTime, parseYmd, addDays, startOfMonth, addMonths } from './util.js';

const APP_NAME = 'SAAD';
const $ = (s, r = document) => r.querySelector(s);
const view = $('#view');
const ui = { search: '', allSearch: '', mkind: 'all', mper: 'month', period: 'month', offset: 0, source: 'real',
  from: rep.currentRange('month').from, to: today(), day: today() };
let data = { entries: [], deleted: [], cats: [], catsById: new Map(), people: [], peopleById: new Map(), meta: { opening: 0, org: '' } };
let lastRoute = '';

// ---------------------------------------------------------------- التنقل
function route() {
  const [, name = '', id = ''] = (location.hash || '#/').split('/');
  return { name: name || 'home', id: decodeURIComponent(id) };
}
const isDemo = () => ui.source === 'demo';
const go = (hash) => { location.hash = hash; };
const can = acct.can;
const shared = () => acct.ledger();   // صندوق شاركه معي غيري (null = صندوقي)
const nextDay = (s) => ymd(addDays(parseYmd(s), 1));

async function load() {
  const [entries, deleted, cats, meta, people] = await Promise.all([db.allEntries(), db.allDeleted(), db.allCats(), db.getMeta(), db.allPeople()]);
  data = { entries, deleted, cats, catsById: new Map(cats.map((c) => [c.id, c])), meta, people, peopleById: new Map(people.map((p) => [p.id, p])) };
}

async function render() {
  await load();
  const r = route();
  // المعاينة التجريبية: تبدّل البيانات في الذاكرة داخل صفحة التقارير فقط، وتُلغى عند مغادرتها.
  if (r.name !== 'reports') ui.source = 'real';
  if (isDemo()) data = mockData(data.cats);
  // الصلاحيات: الصفحات غير المسموحة تعود للرئيسية.
  if ((['moves', 'all'].includes(r.name) && !can.moves) || (r.name === 'reports' && !can.reports) || (r.name === 'people' && !can.viewEntries)
    || (['restore', 'users', 'cats'].includes(r.name) && !can.manage)) { go('#/'); return; }
  document.body.classList.toggle('no-moves', !can.moves);
  document.body.classList.toggle('no-reports', !can.reports);
  const key = r.name + '/' + r.id;
  if (key !== lastRoute) ui.allSearch = '';
  const typing = document.activeElement?.matches('#search, #allSearch') ? document.activeElement : null;   // مزامنة أثناء الكتابة لا تقطعها
  const views = { home: vHome, moves: vMoves, all: vAll, reports: vReports, settings: vSettings, restore: vRestore, users: vUsers, cats: vCats, people: vPeople };
  view.innerHTML = (views[r.name] || vHome)(r.id);
  const tab = { restore: 'settings', users: 'settings', cats: 'settings', people: 'home', all: 'moves' }[r.name] || r.name;
  document.querySelectorAll('.tabbar a').forEach((a) => a.classList.toggle('on', a.dataset.tab === tab));
  if (key !== lastRoute) { window.scrollTo(0, 0); lastRoute = key; }
  if (r.name === 'moves') renderMoveList();
  if (r.name === 'all') renderAllList();
  const field = typing && $(`#${typing.id}`);
  if (field) { field.focus({ preventScroll: true }); field.setSelectionRange(typing.selectionStart, typing.selectionEnd); }
  const ps = $('#psearch');
  if (ps) ps.oninput = () => { ui.psearch = ps.value; const l = ledgerOf(); $('#peopleList').innerHTML = peopleListHtml(l.filter((r) => r.outstanding > 0).sort((a, b) => b.outstanding - a.outstanding), l.filter((r) => r.outstanding <= 0), ps.value); };
  if (r.name === 'restore') loadCloudList();
  if (r.name === 'users') loadUsers();
  updateSyncBadges();
}

// ---------------------------------------------------------------- مكوّنات
/** below: ما يثبت تحت العنوان عند النزول (البحث، الفلاتر، المجاميع). */
const navBar = ({ back, title, actions = '', below = '' }) => `
  <div class="page-head">
  <header class="nav">
    <div class="nav-side">${back ? `<a class="nav-btn" href="${back[0]}">${icon('back', 22)}<span>${esc(back[1])}</span></a>` : syncBadge()}</div>
    <div class="nav-side end">${actions}</div>
  </header>
  <h1 class="large-title">${esc(title)}</h1>
  ${below ? `<div class="pin-more">${below}</div>` : ''}
  </div>`;

const syncBadge = () => `<button class="sync-badge" data-act="syncTap" aria-label="حالة النسخ الاحتياطي"></button>`;

/** الشارة: في الصندوق المشترك تعرض حالة المزامنة، وفي صندوقي حالة النسخ الاحتياطي (أو المزامنة إن تعثّرت). */
function badgeState() {
  const cloudBad = ['needsAuth', 'denied', 'error', 'offline', 'syncing'].includes(cloud.state.status);
  if (shared() || (cloud.configured() && cloudBad && cloud.state.status !== 'syncing')) return [cloud.STATUS[cloud.state.status] || cloud.STATUS.idle, cloud.state.status === 'syncing'];
  return [sync.STATUS[sync.state.status] || sync.STATUS.idle, ['saving', 'uploading'].includes(sync.state.status)];
}
function updateSyncBadges() {
  const [[label, ic, tone, short], busy] = badgeState();
  document.querySelectorAll('.sync-badge').forEach((b) => {
    b.className = `sync-badge tone-${tone}` + (busy ? ' pulse' : '');
    b.setAttribute('aria-label', label);
    b.innerHTML = `${icon(ic, 20)}${short ? `<span>${esc(short)}</span>` : ''}`;
  });
  const box = $('#syncBox');
  if (box) box.innerHTML = syncBoxHtml();
  const cb = $('#cloudBox');
  if (cb) cb.innerHTML = cloudBoxHtml();
}

const stat = (title, amount, sub = '', tone = '') => `
  <div class="stat"><span class="muted sm">${title}</span><b class="mono ${tone}">${money(amount)}</b>${sub ? `<span class="muted xs">${sub}</span>` : ''}</div>`;

const empty = (ic, title, body, action = '') => `
  <div class="empty">${icon(ic, 44)}<h3>${title}</h3><p class="muted">${body}</p>${action}</div>`;

const KIND_UI = {
  receipt: { title: 'سند استلام', save: 'حفظ السند', saved: 'حُفظ سند الاستلام', unit: 'السند', party: 'استلمنا من', partyPh: 'اسم الشخص أو الجهة',
    ic: 'in', tone: 'tone-success', btn: 'success', many: 'سندات', two: 'سندين' },
  expense: { title: 'قيد صرف', save: 'حفظ القيد', saved: 'حُفظ قيد الصرف', unit: 'القيد', party: 'صُرف إلى', partyPh: 'اختياري',
    ic: 'out', tone: 'tone-danger', btn: 'danger', many: 'قيود صرف', two: 'قيدين' },
};
const countOf = (n, kind) => (n === 2 ? KIND_UI[kind].two : `${num(n)} ${KIND_UI[kind].many}`);

/** شريط الإدخال السفلي: سند استلام وقيد صرف (حسب الصلاحية). */
const entryBar = () => {
  const btns = Object.keys(KIND_UI).filter((k) => can.addKind(k)).map((k) =>
    `<button class="btn ${KIND_UI[k].btn}" data-act="newEntry" data-kind="${k}">${icon(KIND_UI[k].ic, 20)} ${KIND_UI[k].title}</button>`);
  return `<div class="bottom-bar">${btns.length ? `<div class="bar-btns">${btns.join('')}</div>` : ''}
    <nav class="bar-links" aria-label="الكشف الكامل">${Object.keys(ALL_OF).map((k) =>
    `<a href="#/all/${k}">${icon('list', 16)} ${ALL_OF[k]}</a>`).join('')}</nav></div>`;
};
/** صفحات الكشف الكامل لكل نوع (بلا فترة). */
const ALL_OF = { receipt: 'كل سندات الاستلام', expense: 'كل المصروفات' };
const hasEntryBar = () => can.addKind('receipt') || can.addKind('expense');

const catName = (e) => data.catsById.get(e.catId)?.name || e.catName || '—';
const methodName = (e) => db.METHODS[e.method] || db.METHODS.cash;
/** نوع الصرف (سلفة / مقابل عمل / سداد مستحقات) أو نوع الاستلام (سداد سلفة). */
const purposeName = (e) => (!e.personId ? '' : e.kind === 'expense' ? db.PURPOSES[e.purpose] || '' : e.purpose === 'repay' ? db.RECEIPT_PURPOSES.repay : '');
const ledgerOf = () => rep.peopleLedger(data.entries, data.people);
const noTag = (e) => (e.no ? ` <span class="entry-no">#${num(e.no)}</span>` : '');
const balanceNow = () => rep.balance(data.entries, data.meta.opening);

// ---------------------------------------------------------------- الصفحة الرئيسية
function vHome() {
  const now = new Date(), t = today(), m = rep.currentRange('month');
  const day = rep.summarize(data.entries, t, nextDay(t));
  const month = rep.summarize(data.entries, m.from, m.to);
  const bal = balanceNow();
  const signed = (v, sign) => `<bdi dir="ltr">${v ? sign + ' ' : ''}</bdi>${money(v)}`;
  return `
  <div class="home">
    <div class="home-pin">
    <header class="home-top">
      <span class="brand"><img src="icons/icon-192.png" alt="" width="28" height="28">${APP_NAME}</span>
      <span class="home-top-end">${syncBadge()}</span>
    </header>
    <section class="home-hero">
      <h1 class="home-title">${esc(data.meta.org || 'الصندوق')}</h1>
      <p class="home-date">${esc(now.toLocaleDateString(`ar-u-ca-gregory-nu-${settings.digits}`, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))}</p>
    </section>
    ${can.viewEntries || can.reports ? `<section class="slip" aria-label="رصيد الصندوق">
      <div class="slip-head"><span>رصيد الصندوق الآن</span><span class="slip-no">${num(day.count)} حركة اليوم</span></div>
      ${can.viewEntries ? `<b class="slip-amount ${bal < 0 ? 'neg' : ''}">${money(bal)}</b>` : ''}
      ${can.reports ? `<div class="slip-cut"></div>
      <div class="slip-stub">
        <div><span>مقبوض اليوم</span><b class="tone-success">${signed(day.inc, '+')}</b></div>
        <div><span>مصروف اليوم</span><b class="tone-danger">${signed(day.exp, '−')}</b></div>
        <div><span>صافي ${esc(rep.label(m, 'month'))}</span><b class="${month.net < 0 ? 'tone-danger' : ''}">${money(month.net)}</b></div>
      </div>` : ''}
    </section>` : ''}
    </div>
    ${ledgerBanner()}

    ${hasEntryBar() ? `<div class="home-actions">${Object.keys(KIND_UI).filter((k) => can.addKind(k)).map((k) =>
      `<button class="home-action ${k}" data-act="newEntry" data-kind="${k}"><span class="act-ic">${icon(KIND_UI[k].ic, 22)}</span>
        <span class="grow"><b>${KIND_UI[k].title}</b><span class="xs">${k === 'receipt' ? 'مبلغ يدخل الصندوق' : 'مبلغ يخرج من الصندوق'}</span></span></button>`).join('')}</div>` : ''}

    <nav class="home-tiles" aria-label="وصول سريع">
      ${can.viewEntries ? `<a class="home-tile" href="#/people">
        <span class="home-tile-ic">${icon('users', 30)}</span>
        <span class="grow"><b>المديونيات</b><span class="muted sm">${(() => { const owe = ledgerOf().filter((x) => x.outstanding > 0);
          return owe.length ? `${num(owe.length)} عليهم سلف · المتبقي ${money(owe.reduce((t, x) => t + x.outstanding, 0))}` : `${num(data.people.length)} شخص · لا توجد سلف قائمة`; })()}</span></span>
        ${icon('forward', 18, 'chev')}
      </a>` : ''}
    </nav>
    ${can.moves ? recentMoves() : ''}
  </div>`;
}

/** آخر 5 حركات بحسب وقت التسجيل (ضمن ما تسمح به صلاحية المستخدم). */
function recentMoves() {
  const since = acct.viewSince() || '0000';
  const list = data.entries.filter((e) => e.date >= since).sort((a, b) => b.createdAt - a.createdAt).slice(0, 5);
  return `<div class="sec-head"><span>أحدث الحركات</span>${list.length ? '<a class="sec-link" href="#/moves">عرض الكل</a>' : ''}</div>
    <div class="group">${list.map((e) => moveRow(e, true)).join('')
      || `<div class="row muted">لا توجد حركات بعد.${hasEntryBar() ? ' سجّل أول حركة من الأزرار أعلاه.' : ''}</div>`}</div>`;
}

// ---------------------------------------------------------------- الحركات
const seg = (key, opts) => `<div class="seg" role="tablist">${opts.map(([v, l]) =>
  `<button role="tab" aria-selected="${ui[key] === v}" class="${ui[key] === v ? 'on' : ''}" data-act="seg" data-key="${key}" data-val="${v}">${l}</button>`).join('')}</div>`;

function vMoves() {
  const since = acct.viewSince();
  return navBar({ title: 'الحركات', below: `
    <label class="search">${icon('search', 18)}<input id="search" type="search" placeholder="بحث: اسم، بند، ملاحظة، رقم، مبلغ" value="${esc(ui.search)}" autocomplete="off"></label>
    ${seg('mkind', [['all', 'الكل'], ['receipt', 'الاستلام'], ['expense', 'الصرف']])}
    ${since ? '' : seg('mper', [['today', 'اليوم'], ['week', 'الأسبوع'], ['month', 'الشهر'], ['all', 'الكل']])}
    <div class="stats3" id="moveStats"></div>` }) + `
  <div class="page with-bottom ${hasEntryBar() ? 'with-links' : 'links-only'}">
    ${since ? `<div class="note">${icon('lock', 20)}<div class="sm">تظهر لك حركات آخر ${num(acct.RECENT_DAYS)} يوماً فقط حسب صلاحيتك.</div></div>` : ''}
    <div id="moveList"></div>
  </div>
  ${entryBar()}`;
}

/** مطابقة البحث: الاسم والبند والملاحظة، أو رقم السند أو المبلغ. */
function matcher(text) {
  const q = text.trim(), qn = parseNumber(q), k = db.searchKey(q);
  return (e) => !k || [e.party, e.note, catName(e)].some((x) => db.searchKey(x).includes(k))
    || (qn && (Number(e.no) === qn || e.amount === toMinor(qn)));
}

const ALL_SORTS = { newest: 'الأحدث', oldest: 'الأقدم', high: 'الأعلى مبلغاً', low: 'الأقل مبلغاً', cat: 'البند', party: 'الاسم' };
const allSort = () => (Object.hasOwn(ALL_SORTS, settings.allSort) ? settings.allSort : 'newest');

/** كل سندات الاستلام أو كل المصروفات من أول يوم، مع بحث وترتيب. */
function vAll(kind) {
  if (!Object.hasOwn(ALL_OF, kind)) kind = 'receipt';
  const since = acct.viewSince();
  return navBar({ back: ['#/moves', 'الحركات'], title: ALL_OF[kind], below: `
    <div class="search-row">
      <label class="search">${icon('search', 18)}<input id="allSearch" type="search" placeholder="اسم، بند، رقم، مبلغ" value="${esc(ui.allSearch)}" autocomplete="off"></label>
      <button class="sort-btn" data-act="allSort" aria-label="الترتيب حسب: ${ALL_SORTS[allSort()]}">${icon('sort', 16)}${ALL_SORTS[allSort()]}</button>
    </div>
    <div class="kpis" id="allStats"></div>` }) + `
  <div class="page">
    ${since ? `<div class="note">${icon('lock', 20)}<div class="sm">تظهر لك حركات آخر ${num(acct.RECENT_DAYS)} يوماً فقط حسب صلاحيتك.</div></div>` : ''}
    <div id="allList" data-kind="${kind}"></div>
  </div>`;
}

/** التواريخ مجمّعة بالشهر، والبند والاسم كل منهما مجموعة (الأعلى مجموعاً أولاً)، والمبلغ قائمة واحدة. */
function renderAllList() {
  const box = $('#allList');
  if (!box) return;
  const { kind } = box.dataset, isIn = kind === 'receipt', since = acct.viewSince(), by = allSort(), q = ui.allSearch.trim();
  const match = matcher(q);
  const newest = (a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt;
  const order = { oldest: (a, b) => newest(b, a), high: (a, b) => b.amount - a.amount || newest(a, b), low: (a, b) => a.amount - b.amount || newest(a, b) }[by] || newest;
  const es = data.entries.filter((e) => e.kind === kind && (!since || e.date >= since) && match(e)).sort(order);
  const sum = (list) => list.reduce((t, e) => t + e.amount, 0);
  const groupOf = {
    high: () => ['', ''], low: () => ['', ''],
    cat: (e) => [e.catId || catName(e), catName(e)],
    party: (e) => { const k = db.searchKey(e.party); return [k, k ? e.party : 'بدون اسم']; },
  }[by] || ((e) => [e.date.slice(0, 7), fmtDate(`${e.date.slice(0, 7)}-01`, { month: 'long', year: 'numeric' })]);
  const groups = new Map();
  for (const e of es) { const [k, title] = groupOf(e); if (!groups.has(k)) groups.set(k, { k, title, items: [] }); groups.get(k).items.push(e); }
  const list = [...groups.values()];
  if (by === 'cat' || by === 'party') list.sort((a, b) => (by === 'party' && !a.k - !b.k) || sum(b.items) - sum(a.items));

  $('#allStats').innerHTML = `
      <div class="stat"><span class="muted sm">${q ? 'مجموع النتائج' : isIn ? 'إجمالي المقبوضات' : 'إجمالي المصروفات'}</span><b class="mono big ${KIND_UI[kind].tone}">${money(sum(es))}</b></div>
      <div class="stat"><span class="muted sm">العدد</span><b class="mono big">${num(es.length)} ${isIn ? 'سند' : 'قيد'}</b></div>`;
  box.innerHTML = list.map(({ title, items }) => `
    ${title ? `<div class="sec-head"><span>${esc(title)} · ${num(items.length)}</span><b class="mono">${money(sum(items))}</b></div>` : ''}
    <div class="group">${items.map((e) => moveRow(e, true)).join('')}</div>`).join('')
    || (q ? empty('search', 'لا نتائج', `لا يوجد ما يطابق «${esc(q)}».`) : empty('list', isIn ? 'لا توجد سندات استلام' : 'لا توجد مصروفات', ''));
}

function renderMoveList() {
  const box = $('#moveList');
  if (!box) return;
  const since = acct.viewSince();
  const t = today();
  const from = since || { today: t, week: rep.currentRange('week').from, month: rep.currentRange('month').from, all: '0000' }[ui.mper];
  const q = ui.search.trim();
  const match = matcher(q);
  const es = data.entries.filter((e) => e.date >= from && (ui.mkind === 'all' || e.kind === ui.mkind) && match(e))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  const s = rep.summarize(es, '0000', null);
  const days = new Map();
  for (const e of es) { if (!days.has(e.date)) days.set(e.date, []); days.get(e.date).push(e); }
  const dayNet = (items) => { const r = rep.summarize(items, '0000', null); return `<b class="mono ${r.net < 0 ? 'tone-danger' : ''}">${money(r.net)}</b>`; };

  $('#moveStats').innerHTML = `${stat('المقبوضات', s.inc, `${num(s.nIn)} سند`, 'tone-success')}
      ${stat('المصروفات', s.exp, `${num(s.nOut)} قيد`, 'tone-danger')}
      ${stat('الصافي', s.net, '', s.net < 0 ? 'tone-danger' : '')}`;
  box.innerHTML = `${es.length ? [...days].map(([day, items]) => `
    <div class="sec-head"><span>${fmtDate(day)}</span>${dayNet(items)}</div>
    <div class="group">${items.map((e) => moveRow(e)).join('')}</div>`).join('')
    : q ? empty('search', 'لا نتائج', `لا توجد حركة تطابق «${esc(q)}».`)
      : empty('list', 'لا توجد حركات في هذه الفترة', hasEntryBar() ? 'سجّل سند استلام أو قيد صرف من الأزرار بالأسفل.' : '')}`;
}

/** حركة مستخدم مضاف تاريخها غير يوم إدخالها الفعلي (لا يحدث من التطبيق نفسه). */
const dateMismatch = (e) => !!e.by && !!e.createdAt && e.date !== ymd(new Date(e.createdAt));

function moveRow(e, withDate = false) {
  const K = KIND_UI[e.kind] || KIND_UI.receipt;
  const sub = [dateMismatch(e) && 'تاريخ مختلف عن وقت الإدخال', withDate && (e.date === today() ? 'اليوم' : fmtDate(e.date, { day: 'numeric', month: 'short' })), e.party, purposeName(e), methodName(e), e.edits?.length && 'معدّل', e.note].filter(Boolean).map(esc).join(' · ');
  return `<button class="row" data-act="viewEntry" data-id="${e.id}">
    <span class="${K.tone}">${icon(K.ic, 26)}</span>
    <span class="grow"><span class="title">${esc(catName(e))}${noTag(e)}</span>${sub ? `<span class="muted xs">${sub}</span>` : ''}</span>
    <b class="mono ${K.tone}">${money(e.amount)}</b></button>`;
}

// ---------------------------------------------------------------- المديونيات
/** صف شخص: المتبقي عليه من السلف، وملخص ما صُرف له. */
function personRow(r) {
  const parts = [r.advance && `سلف ${money(r.advance)}`, r.repaid && `سدّد ${money(r.repaid)}`, r.work && `مقابل عمل ${money(r.work)}`, r.dues && `مستحقات ${money(r.dues)}`].filter(Boolean);
  return `<button class="row" data-act="viewPerson" data-id="${esc(r.person.id)}">
    <span class="home-tile-ic sm">${icon('users', 20)}</span>
    <span class="grow"><span class="title">${esc(r.person.name)}</span><span class="muted xs">${parts.length ? parts.join(' · ') : 'لا توجد حركات بعد'}</span></span>
    ${r.outstanding > 0 ? `<span class="end"><span class="muted xs">المتبقي عليه</span><b class="mono tone-danger">${money(r.outstanding)}</b></span>`
      : r.advance ? '<span class="muted xs">سدّد كامل السلف</span>' : ''}</button>`;
}

function vPeople() {
  const list = ledgerOf().sort((a, b) => b.outstanding - a.outstanding || a.person.name.localeCompare(b.person.name, 'ar'));
  const owe = list.filter((r) => r.outstanding > 0), rest = list.filter((r) => r.outstanding <= 0);
  const total = owe.reduce((t, r) => t + r.outstanding, 0);
  const q = ui.psearch || '';
  return navBar({ title: 'المديونيات', back: ['#/', 'الرئيسية'],
    actions: can.manage ? `<button class="nav-btn" data-act="newPerson" aria-label="إضافة شخص">${icon('plus', 24)}</button>` : '' }) + `
  <div class="page">
    <div class="kpis">
      ${kpi('السلف القائمة', money(total), `${num(owe.length)} شخص عليهم سلف`, total ? 'tone-danger' : '')}
      ${kpi('إجمالي السلف المصروفة', money(list.reduce((t, r) => t + r.advance, 0)), `المسدد ${money(list.reduce((t, r) => t + r.repaid, 0))}`)}
    </div>
    ${list.length > 8 ? `<label class="search">${icon('search', 18)}<input id="psearch" type="search" placeholder="بحث بالاسم" value="${esc(q)}" autocomplete="off"></label>` : ''}
    <div id="peopleList">${peopleListHtml(owe, rest, q)}</div>
    <p class="foot">السلفة تُسجَّل من «قيد صرف» باختيار الشخص ونوع الصرف «سلفة»، وسدادها من «سند استلام» باسم الشخص مع تحديد «سداد سلفة».</p>
  </div>`;
}
function peopleListHtml(owe, rest, q = '') {
  const k = db.searchKey(q), f = (rs) => (k ? rs.filter((r) => db.searchKey(r.person.name).includes(k)) : rs);
  const a = f(owe), b = f(rest);
  if (!a.length && !b.length) return q ? empty('search', 'لا نتائج', `لا يوجد شخص باسم «${esc(q)}».`)
    : empty('users', 'لا يوجد أشخاص بعد', can.manage ? 'أضف شخصاً من زر ＋ بالأعلى، أو من «قيد صرف» ← صُرف إلى ← شخص جديد.' : '');
  return (a.length ? `<div class="sec-head"><span>عليهم سلف (${num(a.length)})</span></div><div class="group">${a.map(personRow).join('')}</div>` : '')
    + (b.length ? `<div class="sec-head"><span>${a.length ? 'بقية الأشخاص' : 'الأشخاص'} (${num(b.length)})</span></div><div class="group">${b.map(personRow).join('')}</div>` : '');
}

/** كشف حساب شخص: كل ما صُرف له واستُلم منه، مع رصيد السلفة بعد كل حركة. */
function personSheet(id) {
  const r = ledgerOf().find((x) => x.person.id === id);
  if (!r) return;
  const p = r.person;
  const moves = data.entries.filter((e) => e.personId === id).sort((a, b) => a.createdAt - b.createdAt);
  let bal = 0;
  const rows = moves.map((e) => {
    if (e.kind === 'expense' && e.purpose === 'advance') bal += e.amount;
    if (e.kind === 'receipt' && e.purpose === 'repay') bal -= e.amount;
    const K = KIND_UI[e.kind];
    const affects = (e.kind === 'expense' && e.purpose === 'advance') || (e.kind === 'receipt' && e.purpose === 'repay');
    return `<button class="row" data-entry="${e.id}"><span class="${K.tone}">${icon(K.ic, 22)}</span>
      <span class="grow"><span class="title">${esc(purposeName(e) || catName(e))}${noTag(e)}</span>
      <span class="muted xs">${fmtDateTime(e.createdAt)}${affects ? ` · متبقي السلفة ${money(bal)}` : ''}${e.note ? ` · ${esc(e.note)}` : ''}</span></span>
      <b class="mono ${K.tone}">${money(e.amount)}</b></button>`;
  }).reverse();
  sheet(`<div class="form">
    <div class="sheet-nav"><span></span><b>${esc(p.name)}</b><button type="button" class="nav-btn strong" data-close>تم</button></div>
    <div class="voucher ${r.outstanding > 0 ? 'expense' : 'receipt'}">
      <span class="muted sm">المتبقي عليه من السلف</span>
      <b class="mono ${r.outstanding > 0 ? 'tone-danger' : 'tone-success'}">${money(r.outstanding)}</b>
      ${p.phone ? `<span class="muted sm" dir="ltr">${esc(p.phone)}</span>` : ''}
    </div>
    <div class="group">
      <div class="row"><span class="grow">إجمالي السلف</span><b class="mono">${money(r.advance)}</b></div>
      <div class="row"><span class="grow">المسدد من السلف</span><b class="mono tone-success">${money(r.repaid)}</b></div>
      <div class="row"><span class="grow">مقابل عمل</span><b class="mono">${money(r.work)}</b></div>
      <div class="row"><span class="grow">سداد مستحقات</span><b class="mono">${money(r.dues)}</b></div>
      ${r.received ? `<div class="row"><span class="grow">استلامات أخرى منه</span><b class="mono">${money(r.received)}</b></div>` : ''}
      ${p.note ? `<div class="row"><span class="grow">ملاحظات<span class="muted xs">${esc(p.note)}</span></span></div>` : ''}
    </div>
    <div class="sec-head"><span>كشف الحركات (${num(moves.length)})</span></div>
    <div class="group">${rows.join('') || '<div class="row muted">لا توجد حركات لهذا الشخص.</div>'}</div>
    ${can.manage && p.createdAt ? `<div class="group">
      <button type="button" class="row link" data-edit>${icon('edit', 18)}<span class="grow">تعديل بيانات الشخص</span></button>
      ${moves.length || data.deleted.some((d) => d.personId === id) ? '' : `<button type="button" class="row danger" data-del>${icon('trash', 18)}<span class="grow">حذف الشخص</span></button>`}
    </div>` : ''}
  </div>`, (w, close) => {
    $('[data-close]', w).onclick = close;
    w.querySelectorAll('[data-entry]').forEach((b) => { b.onclick = () => { const e = data.entries.find((x) => x.id === b.dataset.entry); if (e) entryView(e); }; });
    const ed = $('[data-edit]', w);
    if (ed) ed.onclick = () => { close(); personForm(p); };
    const del = $('[data-del]', w);
    if (del) del.onclick = async () => {
      if (!(await confirmBox('حذف الشخص؟', p.name, 'حذف', true))) return;
      try { await db.deletePerson(id); close(); toast('حُذف الشخص'); } catch (e) { toast(e.message, 'bad'); }
    };
  });
}

/** إضافة شخص أو تعديل بياناته. */
function personForm(p = null) {
  sheet(`<form class="form" novalidate>
    <div class="sheet-nav center-title"><b>${p ? 'تعديل بيانات الشخص' : 'إضافة شخص'}</b></div>
    <div class="group">
      <label class="field"><span>الاسم <b class="tone-danger">*</b></span><input name="name" value="${esc(p?.name || '')}" placeholder="الاسم الكامل" autocomplete="off" dir="rtl"></label>
      <label class="field"><span>الجوال</span><input name="phone" value="${esc(p?.phone || '')}" inputmode="tel" placeholder="اختياري" dir="ltr" autocomplete="off"></label>
    </div>
    <div class="group"><label class="field col"><textarea name="note" rows="2" placeholder="ملاحظات (اختياري)">${esc(p?.note || '')}</textarea></label></div>
    <p class="err" hidden></p>
    <div class="form-actions">
      <button type="submit" class="btn primary" data-save>حفظ</button>
      <button type="button" class="btn" data-close>إلغاء</button>
    </div></form>`, (w, close) => {
    const f = $('form', w), err = $('.err', w);
    $('[data-close]', w).onclick = close;
    setTimeout(() => f.name.focus(), 300);
    f.oninput = () => { err.hidden = true; };
    f.onsubmit = async (e) => {
      e.preventDefault();
      try { await db.savePerson({ id: p?.id, name: f.name.value, phone: f.phone.value, note: f.note.value }); close(); toast(p ? 'حُفظت التعديلات' : 'أُضيف الشخص', 'ok'); }
      catch (ex) { err.textContent = ex.message; err.hidden = false; }
    };
  });
}

/** في التقارير: السلف القائمة على الأشخاص (حتى اليوم، بغض النظر عن الفترة). */
function advancesSection() {
  const owe = ledgerOf().filter((r) => r.outstanding > 0).sort((a, b) => b.outstanding - a.outstanding);
  if (!owe.length) return '';
  const total = owe.reduce((t, r) => t + r.outstanding, 0);
  return `<div class="sec-head"><span>السلف القائمة على الأشخاص</span><b class="mono tone-danger">${money(total)}</b></div>
    <div class="group">${owe.map(personRow).join('')}</div>
    <p class="foot">المتبقي حتى اليوم (سلف مصروفة ناقص ما سُدّد منها). اضغط على الاسم لكشف حسابه.</p>`;
}

// ---------------------------------------------------------------- التقارير
/** نطاق التقرير [from, to) وعنوانه. */
function reportRange() {
  const short = { day: 'numeric', month: 'short', year: 'numeric' };
  if (ui.period === 'day') return { from: ui.day, to: nextDay(ui.day), title: rep.label({ from: ui.day }, 'day'), kind: 'تقرير يومي' };
  if (ui.period === 'custom') {
    const days = Math.round((parseYmd(nextDay(ui.to)) - parseYmd(ui.from)) / 864e5);
    return { from: ui.from, to: nextDay(ui.to), title: `${fmtDate(ui.from, short)} – ${fmtDate(ui.to, short)} (${num(days)} ${days === 1 ? 'يوم' : 'يوماً'})`, kind: 'تقرير فترة محددة' };
  }
  let s = rep.periodStart(ui.period);
  s = ui.period === 'week' ? addDays(s, 7 * ui.offset) : addMonths(startOfMonth(s), ui.offset);
  const r = { from: ymd(s), to: ymd(rep.periodEnd(ui.period, s)) };
  return { ...r, title: rep.label(r, ui.period), kind: ui.period === 'week' ? 'تقرير أسبوعي' : 'تقرير شهري' };
}

/** الحركات المحذوفة التي يقع تاريخها أو وقت حذفها داخل الفترة [from, to). */
function deletedIn(from, to) {
  return (data.deleted || [])
    .filter((d) => { const at = ymd(new Date(d.deletedAt)); return (d.date >= from && d.date < to) || (at >= from && at < to); })
    .sort((a, b) => b.deletedAt - a.deletedAt);
}

// ---- نوع التقرير: كل الحركات، أو نوع واحد، أو المديونيات، أو بند واحد ----
/** حركة مديونية: سلفة صُرفت لشخص، أو سداد سلفة منه. */
const isDebt = (e) => !!e.personId && ((e.kind === 'expense' && e.purpose === 'advance') || (e.kind === 'receipt' && e.purpose === 'repay'));
function reportScope() {
  const t = ui.rtype || 'all';
  if (t === 'receipt' || t === 'expense') return { key: t, label: t === 'receipt' ? 'سندات الاستلام' : 'قيود الصرف', kind: t, test: (e) => e.kind === t };
  if (t === 'debts') return { key: t, label: 'المديونيات', test: isDebt };
  if (t.startsWith('cat:')) {
    const c = data.catsById.get(t.slice(4));
    if (c) return { key: t, label: c.name, kind: c.type, cat: c, test: (e) => e.catId === c.id };
  }
  ui.rtype = 'all';
  return { key: 'all', label: '', test: () => true };
}
function scopeSelect() {
  const used = new Set(data.entries.map((e) => e.catId));
  const opts = (type) => data.cats.filter((c) => c.type === type && (!c.hidden || used.has(c.id)))
    .map((c) => `<option value="cat:${esc(c.id)}" ${ui.rtype === `cat:${c.id}` ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  const o = (v, l) => `<option value="${v}" ${(ui.rtype || 'all') === v ? 'selected' : ''}>${l}</option>`;
  return `<div class="group"><label class="field"><span>نوع التقرير</span><select data-act="setRtype">
    ${o('all', 'كل الحركات')}${o('receipt', 'سندات الاستلام')}${o('expense', 'قيود الصرف')}${o('debts', 'المديونيات')}
    <optgroup label="بنود الاستلام">${opts('receipt')}</optgroup>
    <optgroup label="بنود الصرف">${opts('expense')}</optgroup></select></label></div>`;
}
/** مديونيات الفترة لكل شخص: ما صُرف له سلفاً وما سدّده، والمتبقي عليه حتى اليوم. */
function debtsByPerson(moves) {
  const now = new Map(ledgerOf().map((x) => [x.person.id, x.outstanding]));
  const map = new Map();
  for (const e of moves) {
    if (!map.has(e.personId)) map.set(e.personId, { id: e.personId, name: data.peopleById.get(e.personId)?.name || e.party || '—', adv: 0, rep: 0 });
    const x = map.get(e.personId);
    if (e.kind === 'expense') x.adv += e.amount; else x.rep += e.amount;
  }
  return [...map.values()].map((x) => ({ ...x, now: now.get(x.id) || 0 })).sort((a, b) => b.adv - a.adv);
}
/** أرقام التقرير المحدد (غير «كل الحركات»). */
function scopeKpis(r) {
  const s = r.scope, fs = r.fsum;
  if (s.key === 'debts') {
    const owe = ledgerOf().filter((x) => x.outstanding > 0);
    return [
      ['سلف صُرفت', money(fs.exp), `${num(fs.nOut)} قيد صرف`, 'tone-danger'],
      ['سُدّد من السلف', money(fs.inc), `${num(fs.nIn)} سند استلام`, 'tone-success'],
      ['صافي مديونية الفترة', money(fs.exp - fs.inc), fs.exp - fs.inc > 0 ? 'زادت المديونيات' : 'نقصت المديونيات', ''],
      ['المديونيات القائمة اليوم', money(owe.reduce((t, x) => t + x.outstanding, 0)), `${num(owe.length)} شخص`, 'tone-danger'],
    ];
  }
  const isIn = s.kind === 'receipt', total = isIn ? fs.inc : fs.exp, tone = isIn ? 'tone-success' : 'tone-danger';
  const kindTotal = isIn ? r.sum.inc : r.sum.exp;
  return [
    [s.cat ? `إجمالي ${s.label}` : isIn ? 'إجمالي المقبوضات' : 'إجمالي المصروفات', money(total), `${num(fs.count)} ${isIn ? 'سند استلام' : 'قيد صرف'}`, tone],
    ['متوسط الحركة', money(fs.count ? Math.round(total / fs.count) : 0), fs.count ? `أكبر حركة ${money(Math.max(...r.fmoves.map((e) => e.amount)))}` : '', ''],
    ...(s.cat ? [['النسبة', `${num(kindTotal ? (total / kindTotal) * 100 : 0, 1)}٪`, `من ${isIn ? 'كل المقبوضات' : 'كل المصروفات'} (${money(kindTotal)})`, '']] : []),
  ];
}
/** محتوى التقرير المحدد: الأرقام، والتوزيع، وكشف الحركات مع المجموع التراكمي. */
function scopedBody(r) {
  const s = r.scope;
  let run = 0;
  const stmt = r.fmoves.map((e) => {
    run += s.key === 'debts' ? (e.kind === 'expense' ? e.amount : -e.amount) : e.amount;
    const K = KIND_UI[e.kind];
    return `<button class="row" data-act="viewEntry" data-id="${e.id}"><span class="${K.tone}">${icon(K.ic, 22)}</span>
      <span class="grow"><span class="title">${esc(s.key === 'debts' ? `${e.party} · ${purposeName(e)}` : catName(e))}${noTag(e)}</span>
      <span class="muted xs">${fmtDate(e.date, { day: 'numeric', month: 'short' })}${s.key !== 'debts' && e.party ? ` · ${esc(e.party)}` : ''}${purposeName(e) && s.key !== 'debts' ? ` · ${esc(purposeName(e))}` : ''} · ${s.key === 'debts' ? 'صافي المديونية' : 'المجموع'} ${money(run)}</span></span>
      <b class="mono ${K.tone}">${money(e.amount)}</b></button>`;
  }).join('');
  const people = s.key === 'debts' ? debtsByPerson(r.fmoves) : [];
  return `<div class="kpis">${scopeKpis(r).map(([a, b, c, d]) => kpi(a, b, c, d)).join('')}</div>
    ${s.key === 'receipt' ? catBars('حسب البند', r.inCats, r.sum.inc, 'tone-success') : ''}
    ${s.key === 'expense' ? catBars('حسب البند', r.outCats, r.sum.exp, 'tone-danger') : ''}
    ${people.length ? `<div class="sec-head"><span>حسب الشخص</span></div><div class="group">${people.map((x) => `<button class="row" data-act="viewPerson" data-id="${esc(x.id)}">
      <span class="grow"><span class="title">${esc(x.name)}</span><span class="muted xs">سلف ${money(x.adv)} · سدّد ${money(x.rep)} في الفترة</span></span>
      <span class="end"><span class="muted xs">المتبقي اليوم</span><b class="mono ${x.now > 0 ? 'tone-danger' : 'tone-success'}">${money(x.now)}</b></span></button>`).join('')}</div>` : ''}
    <div class="sec-head"><span>كشف الحركات (${num(r.fmoves.length)})</span></div>
    <div class="group">${stmt || '<div class="row muted">لا توجد حركات في هذه الفترة.</div>'}</div>`;
}

function reportData() {
  const r = reportRange();
  const sum = rep.summarize(data.entries, r.from, r.to);
  const opening = rep.balance(data.entries, data.meta.opening, r.from);
  const closing = opening + sum.net;
  const moves = data.entries.filter((e) => e.date >= r.from && e.date < r.to)
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
  const scope = reportScope();
  const fmoves = moves.filter(scope.test);
  const dels = deletedIn(r.from, r.to);
  return { ...r, kind: [r.kind, scope.label, isDemo() && 'بيانات تجريبية'].filter(Boolean).join(' — '), sum, opening, closing, moves, scope, fmoves,
    fsum: rep.summarize(fmoves, '0000', null), fdels: dels.filter(scope.test),
    inCats: rep.byCategory(data.entries, 'receipt', data.catsById, r.from, r.to),
    outCats: rep.byCategory(data.entries, 'expense', data.catsById, r.from, r.to),
    dels };
}

function catBars(title, list, total, tone) {
  if (!list.length) return '';
  return `<div class="sec-head"><span>${title}</span><b class="mono ${tone}">${money(total)}</b></div>
    <div class="group">${list.map((c) => {
      const p = total ? c.amount / total : 0;
      return `<div class="row cat-row"><span class="grow"><span class="title">${esc(c.name)}</span>
        <span class="catbar"><span class="${tone}" style="width:${Math.max(2, p * 100).toFixed(1)}%"></span></span>
        <span class="muted xs">${num(c.count)} حركة · ${num(p * 100, 1)}٪</span></span>
        <b class="mono">${money(c.amount)}</b></div>`;
    }).join('')}</div>`;
}

function deletedSection(dels) {
  if (!dels.length) return '';
  return `<div class="sec-head"><span>${icon('trash', 14)} حركات محذوفة (${num(dels.length)})</span></div>
    <div class="group">${dels.map((d) => `<div class="row deleted">
      <span class="grow"><span class="title">${d.kind === 'expense' ? 'قيد صرف' : 'سند استلام'}${d.no ? ` #${num(d.no)}` : ''} · ${esc(catName(d))} · ${fmtDate(d.date, { day: 'numeric', month: 'short', year: 'numeric' })}</span>
        <span class="muted xs">حُذف ${fmtDateTime(d.deletedAt)}${d.party ? ` · ${esc(d.party)}` : ''}${d.note ? ` · ${esc(d.note)}` : ''}</span></span>
      <b class="mono">${money(d.amount)}</b></div>`).join('')}</div>
    <p class="foot">الحركات المحذوفة لا تدخل في الإجماليات أعلاه، وتظهر هنا للمراجعة فقط.</p>`;
}

/** محتوى تقرير «كل الحركات». */
function allBody(r) {
  const { sum } = r;
  let bal = r.opening;
  return `    <div class="kpis">
      ${kpi('المقبوضات', money(sum.inc), `${num(sum.nIn)} سند استلام`, 'tone-success')}
      ${kpi('المصروفات', money(sum.exp), `${num(sum.nOut)} قيد صرف`, 'tone-danger')}
      ${kpi('صافي الفترة', money(sum.net), sum.net < 0 ? 'المصروفات أكثر' : 'المقبوضات أكثر', sum.net < 0 ? 'tone-danger' : '')}
      ${kpi('رصيد آخر الفترة', money(r.closing), `رصيد أول الفترة ${money(r.opening)}`, r.closing < 0 ? 'tone-danger' : '')}
    </div>
    ${advancesSection()}
    ${catBars('المصروفات حسب البند', r.outCats, sum.exp, 'tone-danger')}
    ${catBars('المقبوضات حسب البند', r.inCats, sum.inc, 'tone-success')}
    <div class="sec-head"><span>كشف الحركات (${num(r.moves.length)})</span></div>
    <div class="group">${r.moves.length ? `<div class="row"><span class="grow"><span class="title">رصيد أول الفترة</span></span><b class="mono">${money(r.opening)}</b></div>`
      + r.moves.map((e) => {
        bal += e.kind === 'expense' ? -e.amount : e.amount;
        const K = KIND_UI[e.kind];
        return `<button class="row" data-act="viewEntry" data-id="${e.id}"><span class="${K.tone}">${icon(K.ic, 22)}</span>
          <span class="grow"><span class="title">${esc(catName(e))}${noTag(e)}</span>
          <span class="muted xs">${fmtDate(e.date, { day: 'numeric', month: 'short' })}${e.party ? ` · ${esc(e.party)}` : ''} · الرصيد ${money(bal)}</span></span>
          <b class="mono ${K.tone}">${money(e.amount)}</b></button>`;
      }).join('')
      + `<div class="row"><span class="grow"><b>رصيد آخر الفترة</b></span><b class="mono">${money(r.closing)}</b></div>`
      : '<div class="row muted">لا توجد حركات في هذه الفترة.</div>'}</div>`;
}

/** بيانات الرسم: أعمدة المقبوضات والمصروفات على أجزاء الفترة. null إن لم توجد حركات. */
function chartOf(r) {
  if (!r.fmoves.length) return null;
  const { unit, list } = rep.buckets(r.fmoves, r.from, r.to);
  const s = r.scope, inc = { key: 'inc', tone: 'tone-success' }, exp = { key: 'exp', tone: 'tone-danger' };
  const series = s.key === 'debts' ? [{ ...exp, label: 'سلف صُرفت' }, { ...inc, label: 'سُدّد من السلف' }]
    : s.kind ? [{ ...(s.kind === 'receipt' ? inc : exp), label: s.label }]
      : [{ ...inc, label: 'المقبوضات' }, { ...exp, label: 'المصروفات' }];
  const title = `${s.key === 'debts' ? 'السلف والسداد' : series.map((x) => x.label).join(' و')}${{ day: ' حسب اليوم', week: ' حسب الأسبوع', month: ' حسب الشهر', year: ' حسب السنة' }[list.length > 1 ? unit : ''] || ''}`;
  return { title, series, groups: list, max: Math.max(...list.flatMap((g) => series.map((x) => g[x.key]))) };
}
function chartHtml(r) {
  const c = chartOf(r);
  if (!c) return '';
  const step = Math.ceil(c.groups.length / 7);
  const desc = c.groups.map((g) => `${g.label}: ${c.series.map((x) => `${x.label} ${money(g[x.key])}`).join('، ')}`).join(' — ');
  return `<figure class="chart">
    <figcaption><b>${esc(c.title)}</b><span class="legend">${c.series.map((x) => `<span class="${x.tone}"><i></i><span>${esc(x.label)}</span></span>`).join('')}</span></figcaption>
    <span class="chart-max">${money(c.max)}</span>
    <div class="plot" role="img" aria-label="${esc(desc)}">${c.groups.map((g, i) => `<div class="slot">
      <div class="pair">${c.series.map((x) => `<span class="${x.tone}" style="height:${g[x.key] ? Math.max(2, (g[x.key] / c.max) * 100).toFixed(1) : 0}%"></span>`).join('')}</div>
      <span class="tick">${i % step ? '' : esc(g.label)}</span></div>`).join('')}</div>
  </figure>`;
}
/** اسم ملف التصدير. */
const reportFile = (r, ext) => `SAAD-${isDemo() ? 'demo-' : ''}${r.from}_${ymd(addDays(parseYmd(r.to), -1))}.${ext}`;

function vReports() {
  const r = reportData();
  const shifter = ['week', 'month'].includes(ui.period) ? `<div class="period-nav">
      <button class="nav-btn" data-act="shift" data-val="-1" aria-label="السابق">${icon('back', 20)}<span>السابق</span></button>
      <b>${esc(r.title)}</b>
      <button class="nav-btn" data-act="shift" data-val="1" ${ui.offset >= 0 ? 'disabled' : ''} aria-label="التالي"><span>التالي</span>${icon('forward', 20)}</button></div>` : '';
  return navBar({
    title: 'التقارير',
    actions: `<button class="nav-btn" data-act="shareMenu" aria-label="مشاركة">${icon('share', 22)}</button>`,
    below: `
    ${seg('source', [['real', 'البيانات الحقيقية'], ['demo', 'معاينة بيانات تجريبية']])}
    ${seg('period', [['day', 'يومي'], ['week', 'أسبوعي'], ['month', 'شهري'], ['custom', 'فترة محددة']])}
    ${scopeSelect()}
    ${ui.period === 'day' ? `<div class="group"><label class="field"><span>اليوم</span><input type="date" data-act="setDay" value="${ui.day}" max="${today()}"></label></div>` : ''}
    ${shifter}`,
  }) + `
  <div class="page">
    ${isDemo() ? `<div class="note">${icon('eye', 20)}<div class="sm">أرقام وأسماء وهمية لمعاينة شكل التقرير. لا تُحفظ ولا تختلط ببيانات صندوقك.</div></div>` : ''}
    ${ui.period === 'custom' ? `<div class="group">
      <label class="field"><span>من تاريخ</span><input type="date" data-act="setRange" data-key="from" value="${ui.from}" max="${ui.to}"></label>
      <label class="field"><span>إلى تاريخ</span><input type="date" data-act="setRange" data-key="to" value="${ui.to}" min="${ui.from}"></label>
    </div>
    <div class="chips">${[['week', `آخر ${num(7)} أيام`], ['month', 'هذا الشهر'], ['lastMonth', 'الشهر الماضي'], ['year', 'هذه السنة']]
      .map(([v, l]) => `<button class="chip" data-act="rangePreset" data-val="${v}">${l}</button>`).join('')}</div>` : ''}
    <div class="export-bar">
      <button class="btn share-img" data-act="shareImage">${icon('share', 18)} مشاركة التقرير كصورة</button>
      <button class="btn share-img" data-act="exportPdf" aria-label="تصدير PDF">PDF</button>
      <button class="btn share-img" data-act="exportXlsx" aria-label="تصدير Excel">Excel</button>
    </div>
    <div class="sec-head"><span>${esc(r.title)}</span></div>
    ${chartHtml(r)}
    ${r.scope.key !== 'all' ? scopedBody(r) : allBody(r)}
    ${deletedSection(r.fdels)}
  </div>`;
}
const kpi = (label, value, sub = '', tone = '') => `<div class="stat"><span class="muted sm">${label}</span><b class="mono big ${tone}">${value}</b>
  ${sub ? `<span class="xs muted">${sub}</span>` : ''}</div>`;

/** نموذج صورة التقرير: نفس أرقام الشاشة بصيغة تصلح للرسم. */
function reportImageModel(MAX = 31) {
  const r = reportData();
  const { sum } = r;
  const cap = (rows) => ({ rows: rows.slice(0, MAX), more: rows.length > MAX ? `و ${num(rows.length - MAX)} أخرى…` : '' });
  const catRows = (list, total) => list.map((c) => ({ title: c.name, sub: `${num(c.count)} حركة · ${num(total ? (c.amount / total) * 100 : 0, 1)}٪`, value: money(c.amount) }));
  const sections = [];
  if (r.scope.key !== 'all') return scopedImageModel(r, cap);
  if (r.outCats.length) sections.push({ title: 'المصروفات حسب البند', total: money(sum.exp), tone: 'bad', ...cap(catRows(r.outCats, sum.exp)) });
  if (r.inCats.length) sections.push({ title: 'المقبوضات حسب البند', total: money(sum.inc), ...cap(catRows(r.inCats, sum.inc)) });
  let bal = r.opening;
  sections.push({ title: `كشف الحركات (${num(r.moves.length)})`, ...cap(r.moves.map((e) => {
    bal += e.kind === 'expense' ? -e.amount : e.amount;
    return { tone: e.kind === 'expense' ? 'out' : 'in', value: `${e.kind === 'expense' ? '−' : '+'} ${money(e.amount)}`,
      title: `${e.kind === 'expense' ? 'صرف' : 'استلام'}${e.no ? ` #${num(e.no)}` : ''} · ${catName(e)}`,
      sub: `${fmtDate(e.date, { day: 'numeric', month: 'short' })}${e.party ? ` · ${e.party}` : ''} · الرصيد ${money(bal)}` };
  })) });
  if (r.dels.length) sections.push({
    title: `حركات محذوفة (${num(r.dels.length)})`, tone: 'bad',
    ...cap(r.dels.map((d) => ({ strike: true, value: money(d.amount),
      title: `${d.kind === 'expense' ? 'صرف' : 'استلام'}${d.no ? ` #${num(d.no)}` : ''} · ${catName(d)} · ${fmtDate(d.date, { day: 'numeric', month: 'short' })}`,
      sub: `حُذف ${fmtDateTime(d.deletedAt)}${d.note ? ` · ${d.note}` : ''}` }))),
    foot: 'الحركات المحذوفة لا تدخل في الإجماليات.',
  });
  return {
    model: {
      brand: APP_NAME, title: r.kind, subtitle: data.meta.org || APP_NAME, period: r.title,
      kpis: [
        { label: 'المقبوضات', value: money(sum.inc), note: `${num(sum.nIn)} سند استلام`, tone: 'ok' },
        { label: 'المصروفات', value: money(sum.exp), note: `${num(sum.nOut)} قيد صرف`, tone: 'bad' },
        { label: 'صافي الفترة', value: money(sum.net) },
        { label: 'رصيد آخر الفترة', value: money(r.closing), note: `أول الفترة ${money(r.opening)}`, tone: 'muted' },
      ],
      chart: chartOf(r),
      sections,
      footer: `${APP_NAME} · أُنشئ ${fmtDateTime(Date.now())}`,
    },
    file: reportFile(r, 'png'),
  };
}

/** صورة التقرير المحدد (نوع واحد، المديونيات، أو بند واحد). */
function scopedImageModel(r, cap) {
  const s = r.scope, sections = [];
  const catRows = (list, total) => list.map((c) => ({ title: c.name, sub: `${num(c.count)} حركة · ${num(total ? (c.amount / total) * 100 : 0, 1)}٪`, value: money(c.amount) }));
  if (s.key === 'receipt' && r.inCats.length) sections.push({ title: 'حسب البند', total: money(r.sum.inc), ...cap(catRows(r.inCats, r.sum.inc)) });
  if (s.key === 'expense' && r.outCats.length) sections.push({ title: 'حسب البند', total: money(r.sum.exp), tone: 'bad', ...cap(catRows(r.outCats, r.sum.exp)) });
  if (s.key === 'debts') {
    const ppl = debtsByPerson(r.fmoves);
    if (ppl.length) sections.push({ title: 'حسب الشخص', ...cap(ppl.map((x) => ({ title: x.name, sub: `سلف ${money(x.adv)} · سدّد ${money(x.rep)} · المتبقي اليوم ${money(x.now)}`, value: money(x.adv - x.rep) }))) });
  }
  let run = 0;
  sections.push({ title: `كشف الحركات (${num(r.fmoves.length)})`, ...cap(r.fmoves.map((e) => {
    run += s.key === 'debts' ? (e.kind === 'expense' ? e.amount : -e.amount) : e.amount;
    return { tone: e.kind === 'expense' ? 'out' : 'in', value: `${e.kind === 'expense' ? '−' : '+'} ${money(e.amount)}`,
      title: `${e.kind === 'expense' ? 'صرف' : 'استلام'}${e.no ? ` #${num(e.no)}` : ''} · ${s.key === 'debts' ? `${e.party} · ${purposeName(e)}` : catName(e)}`,
      sub: `${fmtDate(e.date, { day: 'numeric', month: 'short' })}${s.key !== 'debts' && e.party ? ` · ${e.party}` : ''} · ${s.key === 'debts' ? 'صافي المديونية' : 'المجموع'} ${money(run)}` };
  })) });
  if (r.fdels.length) sections.push({ title: `حركات محذوفة (${num(r.fdels.length)})`, tone: 'bad', foot: 'الحركات المحذوفة لا تدخل في الإجماليات.',
    ...cap(r.fdels.map((d) => ({ strike: true, value: money(d.amount), title: `${d.kind === 'expense' ? 'صرف' : 'استلام'}${d.no ? ` #${num(d.no)}` : ''} · ${catName(d)}`,
      sub: `حُذف ${fmtDateTime(d.deletedAt)}` }))) });
  const tones = { 'tone-success': 'ok', 'tone-danger': 'bad' };
  return {
    model: { brand: APP_NAME, title: r.kind, subtitle: data.meta.org || APP_NAME, period: r.title,
      kpis: scopeKpis(r).map(([label, value, note, tone]) => ({ label, value, note, tone: tones[tone] || '' })),
      chart: chartOf(r), sections, footer: `${APP_NAME} · أُنشئ ${fmtDateTime(Date.now())}` },
    file: reportFile(r, 'png'),
  };
}

/** معاينة التقرير (صورة أو PDF) ثم مشاركته (واتساب، الصور، البريد…) أو حفظه. */
async function shareReport(type) {
  await document.fonts?.ready;   // يُرسم بخط IBM Plex بعد تحميله
  const { renderReport, renderPages, canvasToFile } = await import('./report-image.js');
  const pdf = type === 'pdf';
  const { model, file: name } = reportImageModel(pdf ? Infinity : 31);
  let url, file, pages = 1;
  if (pdf) {
    const { makePdf } = await import('./pdf.js');
    const imgs = renderPages(model);
    url = imgs[0].url; pages = imgs.length;
    file = new File([makePdf(imgs)], name.replace(/png$/, 'pdf'), { type: 'application/pdf' });
  } else ({ url, file } = canvasToFile(renderReport(model), name));
  const canShare = !!navigator.canShare?.({ files: [file] });
  const what = pdf ? 'ملف PDF' : 'صورة التقرير';
  sheet(`<div class="form">
    <div class="sheet-nav"><button type="button" class="nav-btn" data-close>إغلاق</button><b>${what}</b><span></span></div>
    ${pages > 1 ? `<p class="foot center">الصفحة 1 من ${num(pages)}</p>` : ''}
    <img class="report-preview" src="${url}" alt="${what}">
    <button type="button" class="btn primary wide" data-share>${icon('share', 20)} ${canShare ? 'مشاركة / حفظ' : 'تنزيل'}</button>
    <p class="foot center">${canShare ? `اختر واتساب أو «${pdf ? 'حفظ في الملفات' : 'حفظ الصورة'}» من قائمة المشاركة.` : pdf ? '' : 'أو اضغط مطولاً على الصورة لحفظها.'}</p>
  </div>`, (w, close) => {
    $('[data-close]', w).onclick = close;
    $('[data-share]', w).onclick = () => shareOrDownload(file.name, file, file.type);
  });
}

/** فترات جاهزة للاختيار السريع. */
function rangePreset(v) {
  const now = new Date(), y = now.getFullYear(), m = now.getMonth();
  const d = (yy, mm, dd) => new Date(yy, mm, dd);
  const r = {
    week: [d(y, m, now.getDate() - 6), now],
    month: [d(y, m, 1), now],
    lastMonth: [d(y, m - 1, 1), d(y, m, 0)],
    year: [d(y, 0, 1), now],
  }[v];
  if (r) [ui.from, ui.to] = r.map(ymd);
}

// ---------------------------------------------------------------- الإعدادات
function syncBoxHtml() {
  const [label, ic, tone] = sync.STATUS[sync.state.status] || sync.STATUS.idle;
  return `
    <div class="row"><span class="tone-${tone}">${icon(ic, 20)}</span><span class="grow">${esc(label)}${sync.state.message ? `<span class="muted xs">${esc(sync.state.message)}</span>` : ''}</span></div>
    <div class="row"><span class="grow">الاتصال</span><span class="muted">${navigator.onLine ? 'متصل' : 'غير متصل'}</span></div>
    <div class="row"><span class="grow">التلقائي</span><span class="muted">مرة واحدة يومياً</span></div>
    <div class="row"><span class="grow">آخر نسخة احتياطية</span><span class="muted">${relTime(sync.state.lastLocal)}</span></div>
    <div class="row"><span class="grow">آخر رفع إلى Drive</span><span class="muted">${relTime(sync.state.lastCloud)}</span></div>
    ${sync.state.dirty ? `<div class="row tone-accent">${icon('clock', 18)}<span class="grow">توجد تعديلات بعد آخر نسخة<span class="muted xs">تُنسخ تلقائياً غداً، أو اضغط «نسخ احتياطي الآن».</span></span></div>` : ''}
    <button class="row link" data-act="backupNow">${icon('refresh', 18)}<span class="grow">نسخ احتياطي الآن</span></button>`;
}

function vSettings() {
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const nIn = data.entries.filter((e) => e.kind === 'receipt').length;
  const visibleCats = data.cats.filter((c) => !c.hidden).length;
  return navBar({ title: 'الإعدادات' }) + `
  <div class="page">
    ${standalone ? '' : `<div class="note">${icon('share', 20)}<div><b>ثبّت التطبيق على الشاشة الرئيسية</b><br>
      <span class="sm">في Safari اضغط زر المشاركة ثم «إضافة إلى الشاشة الرئيسية». هكذا يعمل التطبيق كاملاً دون إنترنت، وتبقى بياناته محفوظة بشكل دائم.</span></div></div>`}
    ${can.manage ? `<div class="sec-head"><span>إعدادات الصندوق</span></div>
    <div class="group">
      <button class="row" data-act="editOrg">${icon('wallet', 18)}<span class="grow">اسم الجهة / المنشأة<span class="muted xs">يظهر في الرئيسية وفي التقارير</span></span><span class="muted">${esc(data.meta.org || 'غير محدد')}</span></button>
      <button class="row" data-act="editOpening">${icon('cash', 18)}<span class="grow">الرصيد الافتتاحي<span class="muted xs">المبلغ الموجود في الصندوق قبل أول حركة</span></span><b class="mono">${money(data.meta.opening)}</b></button>
      <a class="row link" href="#/people">${icon('users', 18)}<span class="grow">الأشخاص<span class="muted xs">من يُصرف لهم: سلفة، مقابل عمل، سداد مستحقات</span></span><span class="muted">${num(data.people.length)}</span>${icon('forward', 16, 'chev')}</a>
      <a class="row link" href="#/cats">${icon('tag', 18)}<span class="grow">بنود الاستلام والصرف<span class="muted xs">${num(visibleCats)} بنداً ظاهراً</span></span>${icon('forward', 16, 'chev')}</a>
    </div>` : ''}
    ${ledgersSection()}
    ${can.manage && cloud.configured() ? `
    <div class="sec-head"><span>المستخدمون والصلاحيات</span></div>
    <div class="group"><a class="row link" href="#/users">${icon('users', 18)}<span class="grow">إضافة مستخدم وإدارة الصلاحيات<span class="muted xs">شارك صندوقك مع أشخاص آخرين ببريدهم في Google</span></span>${icon('forward', 16, 'chev')}</a></div>` : ''}

    <div class="sec-head"><span>قفل التطبيق</span></div>
    <div class="group">${pin.enabled() ? `
      <div class="row">${icon('lock', 18)}<span class="grow">رمز PIN مفعّل</span><span class="tone-success">${icon('circle-check', 18)}</span></div>
      <button class="row link" data-act="pinChange">${icon('edit', 18)}<span class="grow">تغيير الرمز</span></button>
      <button class="row danger" data-act="pinDisable">${icon('trash', 18)}<span class="grow">إيقاف الرمز</span></button>` : `
      <button class="row link" data-act="pinCreate">${icon('lock', 18)}<span class="grow">إنشاء رمز PIN</span>${icon('forward', 16, 'chev')}</button>`}
    </div>
    <p class="foot">يُطلب الرمز (${num(pin.LENGTH)} أرقام) عند كل فتح للتطبيق، وبعد ساعة من عدم الاستخدام. إذا نسيته، تتحقق بحساب Google نفسه ثم تنشئ رمزاً جديداً.</p>

    <div class="sec-head"><span>النسخ الاحتياطي والمزامنة</span></div>
    ${cloud.configured() ? `<div class="group" id="cloudBox">${cloudBoxHtml()}</div>` : ''}
    ${auth.linked ? '' : `<div class="group"><button class="row link" data-act="signIn">${icon('cloud-upload', 18)}<span class="grow">السماح بالنسخ الاحتياطي على Google Drive</span></button></div>`}
    ${can.manage ? `<div class="group" id="syncBox">${syncBoxHtml()}</div>
    <div class="group">
      <a class="row link" href="#/restore">${icon('history', 18)}<span class="grow">استعادة من نسخة احتياطية</span>${icon('forward', 16, 'chev')}</a>
      <button class="row link" data-act="exportJson">${icon('download', 18)}<span class="grow">حفظ نسخة كملف على الجهاز</span></button>
      <button class="row link" data-act="sendBackup">${icon('share', 18)}<span class="grow">إرسال نسخة إلى حساب Google آخر</span>${icon('forward', 16, 'chev')}</button>
    </div>` : ''}
    <p class="foot">يُحفظ النسخ في مجلد مخفي خاص بالتطبيق داخل Google Drive، ولا يصل التطبيق إلى أي ملفات أخرى لديك.</p>

    <div class="sec-head"><span>التفضيلات</span></div>
    <div class="group">
      <div class="row"><span class="grow">العملة</span><span class="muted">ريال سعودي (ر.س.)</span></div>
      <label class="field"><span>شكل الأرقام</span><select data-act="setDigits">
        <option value="latn" ${settings.digits === 'latn' ? 'selected' : ''}>123</option>
        <option value="arab" ${settings.digits === 'arab' ? 'selected' : ''}>١٢٣</option></select></label>
      <label class="field"><span>بداية الأسبوع</span><select data-act="setWeek">
        ${[[6, 'السبت'], [0, 'الأحد'], [1, 'الاثنين']].map(([v, l]) => `<option value="${v}" ${settings.weekStart === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    </div>

    <div class="sec-head"><span>إحصاءات</span></div>
    <div class="group">
      <div class="row"><span class="grow">سندات الاستلام</span><span class="muted">${num(nIn)}</span></div>
      <div class="row"><span class="grow">قيود الصرف</span><span class="muted">${num(data.entries.length - nIn)}</span></div>
      <div class="row"><span class="grow">الحركات المحذوفة</span><span class="muted">${num(data.deleted.length)}</span></div>
    </div>
    <p class="foot">${APP_NAME} · الإصدار 1.0</p>

    <div class="sec-head"><span>حسابي</span></div>
    <div class="group">
      <div class="row">${icon('google', 20)}<span class="grow">${esc(acct.current()?.name || 'حساب Google')}<span class="muted xs" dir="ltr">${esc(acct.current()?.email)}</span></span></div>
      <button class="row danger" data-act="logout">${icon('logout', 18)}<span class="grow">تسجيل الخروج<span class="muted xs">تبقى بياناتك على هذا الجهاز، ولا تظهر إلا بعد الدخول بحسابك</span></span></button>
      <button class="row danger" data-act="deleteAccount">${icon('trash', 18)}<span class="grow">حذف الحساب من هذا الجهاز<span class="muted xs">تبقى نسخك في Drive والسحابة للاستعادة لاحقاً</span></span></button>
    </div>
  </div>`;
}

/** نافذة نص واحد (اسم الجهة، الرصيد الافتتاحي، اسم البند). */
function textForm({ title, label, value = '', placeholder = '', numeric = false, hint = '', save = 'حفظ', onSave }) {
  sheet(`<form class="form" novalidate>
    <div class="sheet-nav center-title"><b>${esc(title)}</b></div>
    <div class="group"><label class="field"><span>${esc(label)}</span><input name="v" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off" ${numeric ? 'inputmode="decimal"' : ''}></label></div>
    ${hint ? `<p class="foot">${hint}</p>` : ''}
    <p class="err" hidden></p>
    <div class="form-actions"><button type="submit" class="btn primary" data-save>${esc(save)}</button><button type="button" class="btn" data-close>إلغاء</button></div>
  </form>`, (w, close) => {
    const f = $('form', w), err = $('.err', w);
    $('[data-close]', w).onclick = close;
    f.oninput = () => { err.hidden = true; };
    f.onsubmit = async (e) => {
      e.preventDefault();
      try { await onSave(f.v.value); close(); } catch (x) { err.textContent = x.message; err.hidden = false; }
    };
    setTimeout(() => f.v.focus(), 300);
  });
}

// ---------------------------------------------------------------- البنود
function vCats() {
  const counts = new Map();
  for (const e of data.entries) counts.set(e.catId, (counts.get(e.catId) || 0) + 1);
  const group = (type, title) => {
    const list = data.cats.filter((c) => c.type === type);
    return `<div class="sec-head"><span>${title}</span><span>${num(list.filter((c) => !c.hidden).length)} ظاهر</span></div>
    <div class="group">${list.map((c) => `<button class="row ${c.hidden ? 'is-hidden' : ''}" data-act="catMenu" data-id="${esc(c.id)}">
        <span class="${KIND_UI[type].tone}">${icon('tag', 18)}</span>
        <span class="grow"><span class="title">${esc(c.name)}${c.hidden ? ' <span class="tag-hidden">مخفي</span>' : ''}</span>
        <span class="muted xs">${num(counts.get(c.id) || 0)} حركة${c.builtin ? ' · بند جاهز' : ''}</span></span>${icon('more', 18, 'chev')}</button>`).join('')}
      <button class="row link" data-act="newCat" data-kind="${type}">${icon('plus', 18)}<span class="grow">إضافة بند ${type === 'receipt' ? 'استلام' : 'صرف'}</span></button>
      ${list.length > 1 ? `<button class="row link" data-act="orderCats" data-kind="${type}">${icon('sort', 18)}<span class="grow">ترتيب البنود ونقلها</span></button>` : ''}</div>`;
  };
  return navBar({ back: ['#/settings', 'الإعدادات'], title: 'البنود' }) + `
  <div class="page">
    ${group('expense', 'بنود الصرف')}
    ${group('receipt', 'بنود الاستلام')}
    <p class="foot">ترتيب البنود هنا هو ترتيبها عند تسجيل الحركة. البند المخفي لا يظهر عند إضافة حركة جديدة، وتبقى حركاته القديمة كما هي في التقارير. البند المضاف يمكن حذفه إن لم تُسجّل عليه أي حركة.</p>
  </div>`;
}

function catForm(type, cat = null) {
  textForm({
    title: cat ? 'إعادة تسمية البند' : `بند ${type === 'receipt' ? 'استلام' : 'صرف'} جديد`, label: 'اسم البند', value: cat?.name || '',
    placeholder: type === 'receipt' ? 'مثل: دعم، تبرعات' : 'مثل: ضيافة، اتصالات', save: cat ? 'حفظ' : 'إضافة',
    onSave: async (v) => { await db.saveCat({ id: cat?.id, name: v, type }); toast(cat ? 'حُفظ الاسم' : 'أُضيف البند', 'ok'); },
  });
}

// ---------------------------------------------------------------- الصناديق المشتركة والمستخدمون
const roleName = (r) => acct.ROLES[r] || r;
const ledgerCaps = (x) => acct.capsText(acct.normPerms(x.perms, x.role));

/** شريط في الرئيسية: أنت داخل صندوق غيرك، أو صناديق شاركها معك آخرون. */
function ledgerBanner() {
  const l = shared();
  if (l) {
    return `<div class="ledger-banner">${icon('users', 20)}<span class="grow"><span>صندوق <b>${esc(l.ownerName || l.ownerEmail)}</b></span>
      <span class="muted xs">صلاحياتك: ${esc(ledgerCaps(l))}</span></span>
      <button class="btn sm" data-act="switchLedger" data-id="">صندوقي</button></div>`;
  }
  const list = cloud.sharedCached();
  if (!list.length) return '';
  return list.map((x) => `<button class="ledger-banner link" data-act="switchLedger" data-id="${esc(x.id)}">${icon('users', 20)}
    <span class="grow"><span>شاركك <b>${esc(x.ownerName || x.ownerEmail)}</b> صندوقه</span><span class="muted xs">اضغط للفتح</span></span>
    ${icon('forward', 16, 'chev')}</button>`).join('');
}

function ledgersSection() {
  const list = cloud.sharedCached(), cur = shared();
  if (!list.length && !cur) return '';
  const row = (id, title, sub, on) => `<button class="row" data-act="switchLedger" data-id="${esc(id)}">${icon(id ? 'users' : 'user', 18)}
    <span class="grow">${title}<span class="muted xs">${sub}</span></span>${on ? `<span class="tone-success">${icon('circle-check', 18)}</span>` : ''}</button>`;
  const items = [row('', 'صندوقي', 'أنا المالك', !cur),
    ...list.map((x) => row(x.id, `صندوق ${esc(x.ownerName || x.ownerEmail)}`, `<span dir="ltr">${esc(x.ownerEmail)}</span>${cur?.id === x.id ? ` · ${esc(ledgerCaps(cur))}` : ''}`, cur?.id === x.id))];
  if (cur && !list.some((x) => x.id === cur.id)) items.push(row(cur.id, `صندوق ${esc(cur.ownerName || cur.ownerEmail)}`, esc(ledgerCaps(cur)), true));
  return `<div class="sec-head"><span>الصناديق</span></div><div class="group">${items.join('')}</div>
    <p class="foot">الصناديق التي شاركها معك آخرون تظهر هنا. اضغط على صندوق لفتحه.</p>`;
}

function cloudBoxHtml() {
  const [label, ic, tone] = cloud.STATUS[cloud.state.status] || cloud.STATUS.idle;
  return `
    <div class="row"><span class="tone-${tone}">${icon(ic, 20)}</span><span class="grow">${esc(label)}${cloud.state.message && cloud.state.status !== 'ok' ? `<span class="muted xs">${esc(cloud.state.message)}</span>` : ''}</span></div>
    <div class="row"><span class="grow">آخر مزامنة</span><span class="muted">${relTime(cloud.lastSync())}</span></div>
    <button class="row link" data-act="cloudSync">${icon('refresh', 18)}<span class="grow">مزامنة الآن</span></button>`;
}

function vUsers() {
  return navBar({ back: ['#/settings', 'الإعدادات'], title: 'المستخدمون',
    actions: `<button class="nav-btn" data-act="addUser" aria-label="إضافة مستخدم">${icon('plus', 26)}</button>` }) + `
  <div class="page">
    <div class="group"><div class="row">${icon('user', 18)}<span class="grow">${esc(acct.current()?.name || 'أنت')}<span class="muted xs" dir="ltr">${esc(acct.current()?.email)}</span></span><span class="muted xs">${roleName('owner')}</span></div></div>
    <div class="sec-head"><span>المستخدمون المضافون</span></div>
    <div class="group" id="userList"><div class="row muted">جارٍ التحميل…</div></div>
    <button class="btn primary wide" data-act="addUser" style="margin-top:12px">${icon('plus', 18)} إضافة مستخدم</button>
    <div class="sec-head"><span>الصلاحيات المتاحة</span></div>
    <div class="group">${Object.values(acct.CAPS).map(([l, h]) => `<div class="row"><span class="grow"><b>${esc(l)}</b><span class="muted xs">${esc(h)}</span></span></div>`).join('')}</div>
    <p class="foot">تختار لكل مستخدم صلاحية واحدة أو أكثر أو كلها. يدخل المستخدم المضاف إلى التطبيق بحساب Google الخاص به (بنفس البريد الذي أضفته)، فيظهر له صندوقك في الرئيسية. حذف الحركات وتعديل البنود والرصيد الافتتاحي والنسخ الاحتياطي لك وحدك. الصلاحيات محمية في الخادم أيضاً.</p>
  </div>`;
}

let usersCache = {};
async function loadUsers() {
  const box = $('#userList');
  if (!box) return;
  if (!navigator.onLine) { box.innerHTML = '<div class="row muted">عرض المستخدمين يحتاج اتصالاً بالإنترنت.</div>'; return; }
  try {
    usersCache = await cloud.members();
    const list = Object.entries(usersCache).sort(([a], [b]) => a.localeCompare(b));
    if (!$('#userList')) return;
    $('#userList').innerHTML = list.length ? list.map(([email, u]) => `<button class="row" data-act="editUser" data-id="${esc(email)}">
        <span class="avatar">${esc(email[0].toUpperCase())}</span><span class="grow"><span class="title" dir="ltr">${esc(email)}</span>
        <span class="muted xs">${esc(acct.capsText(u.perms))}${u.perms.kinds.length ? ` · ${esc(limitsText(u.perms))}` : ''}</span></span>${icon('forward', 16, 'chev')}</button>`).join('')
      : '<div class="row muted">لم تُضف أي مستخدم بعد.</div>';
  } catch (e) {
    if ($('#userList')) $('#userList').innerHTML = `<div class="row tone-danger">${esc(cloudErrorText(e))}</div>`;
  }
}
const cloudErrorText = (e) => (e.code === 'auth' ? 'انتهت جلسة Google — سجّل الخروج ثم الدخول مرة أخرى.' : e.message);

const LIMIT_OPTS = [[1, '1'], [3, '3'], [5, '5'], [10, '10'], [20, '20'], [50, '50'], [-1, 'مفتوح']];
/** وصف مختصر لحدود الإدخال (التاريخ والعدد). */
function limitsText(p) {
  return `${p.limit < 0 ? 'بلا حد يومي' : `حد ${num(p.limit)} يومياً`}`;
}
const CAP_ORDER = ['view', 'receipt', 'expense', 'edit', 'reports'];
const capsBox = (p) => {
  const on = (k) => (k === 'view' ? p.view : k === 'reports' || k === 'edit' ? p[k] : p.kinds.includes(k));
  const all = CAP_ORDER.every(on);
  return `<div class="group">
    <label class="row radio"><input type="checkbox" data-all ${all ? 'checked' : ''}><span class="grow"><b>كل الصلاحيات</b><span class="muted xs">تحديد كل الصلاحيات دفعة واحدة</span></span></label>
    ${CAP_ORDER.map((k) => `<label class="row radio"><input type="checkbox" name="cap" value="${k}" ${on(k) ? 'checked' : ''}>
      <span class="grow">${esc(acct.CAPS[k][0])}<span class="muted xs">${esc(acct.CAPS[k][1])}</span></span></label>`).join('')}
  </div>`;
};
const limitsBox = (p) => `
  <div class="perm-box" data-perms>
    <div class="sec-head"><span>حدود الإدخال</span></div>
    <div class="group">
      <label class="field"><span>الحد اليومي</span><select name="limit">${LIMIT_OPTS.map(([v, l]) => `<option value="${v}" ${p.limit === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    </div>
    <p class="foot">كل سند وقيد يُسجَّل بتاريخ ووقت إدخاله. الحد اليومي لكل نوع على حدة (سندات استلام / قيود صرف) لهذا المستخدم. أنت كمالك بلا حدود.</p>
  </div>`;

/** إضافة مستخدم (email فارغ) أو تعديل صلاحياته/إزالته. */
function userForm(email = '') {
  const editing = !!email;
  const p0 = usersCache[email]?.perms || acct.DEFAULT_PERMS;
  sheet(`<form class="form" novalidate>
    <div class="sheet-nav center-title"><b>${editing ? 'صلاحيات المستخدم' : 'إضافة مستخدم'}</b></div>
    <div class="group">${editing
      ? `<div class="row"><span class="grow">البريد</span><span class="muted" dir="ltr">${esc(email)}</span></div>`
      : `<label class="field"><span>بريد Google</span><input name="email" type="email" inputmode="email" dir="ltr" placeholder="name@gmail.com" autocomplete="off" autocapitalize="off"></label>`}</div>
    <div class="sec-head"><span>الصلاحيات (اختر واحدة أو أكثر)</span></div>
    ${capsBox(p0)}
    ${limitsBox(p0)}
    <p class="err" hidden></p>
    <div class="form-actions">
      <button type="submit" class="btn primary" data-save>${editing ? 'حفظ' : 'إضافة'}</button>
      <button type="button" class="btn" data-close>إلغاء</button>
    </div>
    ${editing ? `<div class="group" style="margin-top:12px"><button type="button" class="row danger" data-remove>${icon('trash', 18)}<span class="grow">إزالة المستخدم</span></button></div>` : ''}
  </form>`, (w, close) => {
    const f = $('form', w), err = $('.err', w), save = $('[data-save]', w);
    $('[data-close]', w).onclick = close;
    const fail = (m) => { err.textContent = m; err.hidden = false; save.disabled = false; };
    const run = async (mail, perms, msg) => {
      save.disabled = true;
      try { await cloud.setMember(mail, perms ? acct.roleFor(perms) : null, perms); close(); toast(msg, 'ok'); loadUsers(); }
      catch (e) { fail(cloudErrorText(e)); }
    };
    const caps = () => [...f.querySelectorAll('input[name=cap]')];
    const allBox = $('[data-all]', w), box = $('[data-perms]', w);
    const refresh = () => {
      const on = caps().filter((x) => x.checked).map((x) => x.value);
      allBox.checked = on.length === caps().length;
      allBox.indeterminate = on.length > 0 && on.length < caps().length;
      box.hidden = !on.some((k) => k === 'receipt' || k === 'expense');   // الحدود تخص الإدخال فقط
    };
    allBox.onchange = () => { caps().forEach((x) => { x.checked = allBox.checked; }); refresh(); err.hidden = true; };
    caps().forEach((x) => x.addEventListener('change', () => { refresh(); err.hidden = true; }));
    refresh();
    const readPerms = () => {
      const on = new Set(caps().filter((x) => x.checked).map((x) => x.value));
      return { view: on.has('view'), reports: on.has('reports'), kinds: ['receipt', 'expense'].filter((k) => on.has(k)), edit: on.has('edit'),
        limit: Number(f.limit.value) };
    };
    f.oninput = () => { err.hidden = true; };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const mail = editing ? email : f.email.value.trim().toLowerCase();
      if (!cloud.validEmail(mail)) return fail('اكتب بريداً صحيحاً.');
      if (!editing && usersCache[mail]) return fail('هذا المستخدم مضاف مسبقاً.');
      const perms = readPerms();
      if (perms.edit && !perms.kinds.length) return fail('التعديل يخص ما يسجّله المستخدم بنفسه، فاختر معه إضافة سند استلام أو قيد صرف.');
      if (!perms.view && !perms.reports && !perms.kinds.length) return fail('اختر صلاحية واحدة على الأقل.');
      const text = acct.capsText(perms) + (perms.kinds.length ? `\n${limitsText(perms)}` : '');
      if (!editing && !(await confirmBox('إضافة مستخدم؟', `${mail}\nالصلاحيات: ${text}\n\nسيرى بيانات صندوقك عند دخوله بهذا البريد.`, 'إضافة'))) return;
      run(mail, perms, editing ? 'حُدّثت الصلاحيات' : 'أُضيف المستخدم');
    };
    const rm = $('[data-remove]', w);
    if (rm) rm.onclick = async () => {
      if (!(await confirmBox('إزالة المستخدم؟', `${email}\nلن يرى صندوقك بعد الآن.`, 'إزالة', true))) return;
      run(email, null, 'أُزيل المستخدم');
    };
    if (!editing) setTimeout(() => f.email.focus(), 300);
  });
}

/** فتح صندوق آخر (id فارغ = صندوقي). */
async function switchLedger(id) {
  const cur = shared();
  if ((cur?.id || '') === id) { go('#/'); return; }
  const target = id ? cloud.sharedCached().find((x) => x.id === id) || (cur?.id === id ? cur : null) : null;
  if (id && !target) return;
  acct.setLedger(target);
  location.hash = '#/';
  location.reload();
}

// ---------------------------------------------------------------- الاستعادة
function vRestore() {
  return navBar({ back: ['#/settings', 'الإعدادات'], title: 'الاستعادة' }) + `
  <div class="page">
    <div class="note">${icon('history', 20)}<div class="sm">عند اختيار نسخة تختار: <b>دمج</b> (يضيف الجديد فقط ويتجاوز المكرر) أو <b>استبدال</b> كل البيانات.</div></div>
    ${cloud.configured() ? `<div class="sec-head"><span>مرسلة إليك من حسابات أخرى</span></div>
    <div class="group" id="inboxList"><div class="row muted">جارٍ التحميل…</div></div>
    <div id="inboxLog"></div>` : ''}
    <div class="sec-head"><span>Google Drive</span></div>
    <div class="group" id="cloudList"><div class="row muted">${auth.linked ? 'جارٍ التحميل…' : 'اسمح بالنسخ على Google Drive من الإعدادات لعرض النسخ السحابية.'}</div></div>
    <div class="sec-head"><span>على هذا الجهاز</span></div>
    <div class="group" id="localList"><div class="row muted">جارٍ التحميل…</div></div>
    <p class="foot">يُحتفظ بنسخة لكل ساعة نشاط (آخر ٧٢ نسخة)، وتعمل دون إنترنت.</p>
    <div class="group"><label class="row link">${icon('upload', 18)}<span class="grow">استيراد من ملف…</span>
      <input type="file" accept="application/json,.json" data-act="importFile" hidden></label></div>
  </div>`;
}

async function loadInbox() {
  const box = $('#inboxList');
  if (!box) return;
  if (!navigator.onLine) { box.innerHTML = '<div class="row muted">لا يوجد اتصال بالإنترنت.</div>'; return; }
  try { await cloud.ensureLinked(); } catch (e) { box.innerHTML = `<div class="row tone-danger">${esc(e.message)}</div>`; return; }
  try {
    const list = await cloud.inbox();
    if (!$('#inboxList')) return;
    const head = (x) => `<span class="avatar">${esc((x.fromName || x.fromEmail)[0] || '؟')}</span>
        <span class="grow"><span class="title">من ${esc(x.fromName || x.fromEmail)}</span><span class="muted xs"><span dir="ltr">${esc(x.fromEmail)}</span> · أُرسلت ${fmtDateTime(x.sentAt)}</span></span>`;
    const fresh = list.filter((x) => !x.usedAt), used = list.filter((x) => x.usedAt);
    $('#inboxList').innerHTML = fresh.length ? fresh.map((x) => `<button class="row" data-act="restoreInbox" data-id="${esc(x.id)}">${head(x)}
        <span class="muted xs">${num(x.entries || 0)} حركة</span></button>`).join('')
      : '<div class="row muted">لا توجد نسخ جديدة مرسلة إليك.</div>';
    const log = $('#inboxLog');
    if (log) log.innerHTML = used.length ? `<div class="sec-head"><span>سجل النسخ المستخدمة</span></div>
      ${used.map((x) => `<div class="group inbox-used">
        <button class="row" data-act="inboxUsedMenu" data-id="${esc(x.id)}">${head(x)}<span class="badge-used">${x.mode === 'replace' ? 'استُبدلت بها البيانات' : 'دُمجت'}</span></button>
        ${importReport(x.report, x.usedAt)}</div>`).join('')}
      <p class="foot">النسخة تُستخدم مرة واحدة فقط، ثم تبقى هنا سجلاً بما أُضيف منها.</p>` : '';
  } catch (e) {
    if ($('#inboxList')) $('#inboxList').innerHTML = `<div class="row tone-danger">${esc(cloudErrorText(e))}</div>`;
  }
}

/** تقرير بما أُضيف من نسخة: لكل نوع عدد الحركات وأرقامها ومجموعها. */
function importReport(r, at) {
  if (!r) return '';
  const rows = Array.isArray(r.rows) ? r.rows : [];
  return `<div class="row"><span class="grow"><span class="title">تقرير الإضافة</span><span class="muted xs">${at ? fmtDateTime(at) + ' · ' : ''}${num(r.entries || 0)} حركة مضافة${r.cats ? ` · ${num(r.cats)} بند جديد` : ''}${r.skipped ? ` · تُجووز ${num(r.skipped)} مكرر` : ''}</span></span></div>
    ${rows.map((x) => `<div class="row report-row"><span class="grow"><span class="title">${esc(x.name)}</span>
      <span class="muted xs">${x.n ? `${num(x.n)} حركة${x.from ? ` · رقم ${num(x.from)}${x.to !== x.from ? `–${num(x.to)}` : ''}` : ''}` : 'لا جديد'}</span></span>
      <b class="mono ${x.kind === 'expense' ? 'tone-danger' : 'tone-success'}">${money(x.amount || 0)}</b></div>`).join('')}`;
}

/** إرسال نسخة كاملة من الصندوق إلى حساب Google آخر. */
async function sendForm() {
  try { await cloud.ensureLinked(); } catch (e) { return toast(e.message, 'bad'); }
  const n = data.entries.length;
  if (!n) return toast('لا توجد حركات لإرسالها.', 'bad');
  sheet(`<form class="form" novalidate>
    <div class="sheet-nav center-title"><b>إرسال نسخة</b></div>
    <div class="group"><label class="field"><span>بريد Google</span><input name="email" type="email" inputmode="email" dir="ltr" placeholder="name@gmail.com" autocomplete="off" autocapitalize="off"></label></div>
    <div class="group"><div class="row"><span class="grow">المرسَل</span><span class="muted">${num(n)} حركة مع البنود والرصيد الافتتاحي</span></div></div>
    <p class="foot">تصل النسخة إلى صاحب البريد داخل تطبيق «${APP_NAME}»: الإعدادات ← استعادة من نسخة احتياطية ← «مرسلة إليك»، ويختار الدمج أو الاستبدال.</p>
    <p class="err" hidden></p>
    <div class="form-actions">
      <button type="submit" class="btn primary" data-save>إرسال</button>
      <button type="button" class="btn" data-close>إلغاء</button>
    </div>
  </form>`, (w, close) => {
    const f = $('form', w), err = $('.err', w), save = $('[data-save]', w);
    $('[data-close]', w).onclick = close;
    f.oninput = () => { err.hidden = true; };
    const fail = (m) => { err.textContent = m; err.hidden = false; save.disabled = false; };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const mail = f.email.value.trim().toLowerCase();
      if (!cloud.validEmail(mail)) return fail('اكتب بريداً صحيحاً.');
      if (!(await confirmBox('إرسال النسخة؟', `إلى: ${mail}\n${num(n)} حركة\n\nسيتمكن صاحب هذا البريد من إضافتها إلى تطبيقه.`, 'إرسال'))) return;
      save.disabled = true;
      try {
        const snap = await db.makeSnapshot();
        await cloud.sendBackup(mail, JSON.stringify(snap), { entries: n });
        close(); toast('أُرسلت النسخة', 'ok');
      } catch (x) { fail(cloudErrorText(x)); }
    };
    setTimeout(() => f.email.focus(), 300);
  });
}

async function loadCloudList() {
  loadInbox();
  const local = await db.listLocalBackups();
  const ll = $('#localList');
  if (ll) ll.innerHTML = local.length ? local.map((b) => `<button class="row" data-act="restoreLocal" data-id="${esc(b.id)}">
      <span class="grow"><span class="title">${b.tag === 'pre-restore' ? 'قبل آخر استعادة' : 'نسخة محلية'}</span><span class="muted xs">${fmtDateTime(b.createdAt)}</span></span>
      <span class="muted xs">${(b.size / 1024).toFixed(1)} KB</span></button>`).join('')
    : '<div class="row muted">لا توجد نسخ محلية بعد.</div>';

  const cl = $('#cloudList');
  if (!cl || !auth.linked) return;
  if (!navigator.onLine) { cl.innerHTML = '<div class="row muted">لا يوجد اتصال بالإنترنت.</div>'; return; }
  if (!auth.token) { cl.innerHTML = `<button class="row link" data-act="signInSilent">${icon('refresh', 18)}<span class="grow">تحديث الجلسة لعرض النسخ</span></button>`; return; }
  try {
    const files = await sync.cloudBackups();
    cl.innerHTML = files.length ? files.map((f) => `<button class="row" data-act="restoreCloud" data-id="${esc(f.id)}" data-name="${esc(f.name)}">
        <span class="grow"><span class="title">${f.name.endsWith('ledger-latest.json') ? 'أحدث نسخة' : esc(f.name.replace(/^abusaad-(u-[^-]+-)?ledger-/, 'نسخة ').replace(/\.json$/, ''))}</span><span class="muted xs">${fmtDateTime(Date.parse(f.modifiedTime))}</span></span>
        <span class="muted xs">${((Number(f.size) || 0) / 1024).toFixed(1)} KB</span></button>`).join('')
      : '<div class="row muted">لا توجد نسخ سحابية بعد.</div>';
  } catch (e) {
    cl.innerHTML = `<div class="row tone-danger">${esc(e.message)}</div>`;
  }
}

// ---------------------------------------------------------------- النوافذ المنبثقة
/** host = {wrap, close}: يعيد استخدام نافذة مفتوحة بمحتوى جديد بدل فتح أخرى. */
function sheet(html, mount, host = null) {
  if (host) {
    const box = $('.sheet', host.wrap);
    box.innerHTML = html; box.scrollTop = 0;
    mount?.(host.wrap, host.close);
    return host.close;
  }
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';
  wrap.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">${html}</div>`;
  document.body.appendChild(wrap);
  requestAnimationFrame(() => wrap.classList.add('open'));
  const close = () => { wrap.classList.remove('open'); setTimeout(() => wrap.remove(), 250); };
  wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
  mount?.(wrap, close);
  return close;
}

function confirmBox(title, message, ok = 'تأكيد', danger = false) {
  return new Promise((resolve) => {
    sheet(`<div class="dialog"><h3>${esc(title)}</h3>${message ? `<p class="muted">${esc(message)}</p>` : ''}
      <button class="btn ${danger ? 'danger' : 'primary'} wide" data-r="1">${esc(ok)}</button>
      <button class="btn wide" data-r="0">إلغاء</button></div>`, (w, close) => {
      w.querySelectorAll('[data-r]').forEach((b) => b.onclick = () => { close(); resolve(b.dataset.r === '1'); });
      w.addEventListener('click', (e) => { if (e.target === w) resolve(false); });
    });
  });
}

function actionMenu(items, title = '') {
  sheet(`<div class="dialog">${title ? `<h3>${esc(title)}</h3>` : ''}${items.map((it, i) => `<button class="btn wide ${it.danger ? 'danger-text' : ''}" data-i="${i}">${it.icon ? icon(it.icon, 18) : ''} ${esc(it.label)}</button>`).join('')}
    <button class="btn wide" data-i="-1">إلغاء</button></div>`, (w, close) => {
    w.querySelectorAll('[data-i]').forEach((b) => b.onclick = () => { close(); items[b.dataset.i]?.run(); });
  });
}

/**
 * ترتيب قائمة يدوياً: سحب من المقبض، أو السهمان، أو كتابة رقم الموضع.
 * عند النقل تتحرك الصفوف المجاورة لا الصف نفسه، فلا ينقطع السحب باللمس ولا يضيع التركيز.
 */
function orderSheet(title, items, onSave) {
  sheet(`<div class="form">
    <div class="sheet-nav"><button type="button" class="nav-btn" data-close>إلغاء</button><b>${esc(title)}</b><button type="button" class="nav-btn strong" data-save>حفظ</button></div>
    <p class="foot">اسحب من العلامة ${icon('grip', 14)}، أو استخدم السهمين، أو اكتب رقم الموضع الجديد.</p>
    <div class="group order-list">${items.map((x) => `<div class="row static" data-id="${esc(x.id)}">
      <span class="order-grip" aria-hidden="true">${icon('grip', 20)}</span>
      <span class="grow title">${esc(x.name)}</span>
      <input class="order-no" inputmode="numeric" autocomplete="off" aria-label="موضع ${esc(x.name)}">
      <button type="button" class="order-btn" data-step="-1" aria-label="نقل ${esc(x.name)} لأعلى">${icon('up', 20)}</button>
      <button type="button" class="order-btn" data-step="1" aria-label="نقل ${esc(x.name)} لأسفل">${icon('down', 20)}</button></div>`).join('')}</div></div>`, (w, close) => {
    const list = $('.order-list', w), box = $('.sheet', w), rows = () => [...list.children];
    const number = () => rows().forEach((r, i, a) => {
      $('.order-no', r).value = num(i + 1);
      $('[data-step="-1"]', r).disabled = !i; $('[data-step="1"]', r).disabled = i === a.length - 1;
    });
    const moveTo = (row, to) => {
      for (let i = rows().indexOf(row); i < to && row.nextElementSibling; i++) row.before(row.nextElementSibling);
      for (let i = rows().indexOf(row); i > to && row.previousElementSibling; i--) row.after(row.previousElementSibling);
      number();
    };
    number();
    list.onclick = (e) => {
      const b = e.target.closest('[data-step]');
      if (b) { const r = b.closest('.row'); moveTo(r, rows().indexOf(r) + Number(b.dataset.step)); }
    };
    list.onchange = (e) => {
      const r = e.target.closest('.row'), n = parseNumber(e.target.value);
      if (!n) { number(); return; }
      moveTo(r, Math.min(Math.max(Math.round(n), 1), rows().length) - 1);
      r.scrollIntoView({ block: 'center' });
    };
    let droppedAt = -1e9;
    list.onpointerdown = (e) => {
      const grip = e.target.closest('.order-grip');
      if (!grip || e.button) return;
      e.preventDefault();
      const row = grip.closest('.row'), id = e.pointerId;
      let y = e.clientY, on = true;
      const mid = (el) => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
      const place = () => {
        while (row.nextElementSibling && y > mid(row.nextElementSibling)) row.before(row.nextElementSibling);
        while (row.previousElementSibling && y < mid(row.previousElementSibling)) row.after(row.previousElementSibling);
      };
      const tick = () => {   // قرب الحافة: تتحرك القائمة مع السحب
        if (!on) return;
        const r = box.getBoundingClientRect();
        const d = y < r.top + 90 ? -8 : y > r.bottom - 60 ? 8 : 0;
        if (d) { box.scrollTop += d; place(); }
        requestAnimationFrame(tick);
      };
      const move = (ev) => { if (ev.pointerId === id) { y = ev.clientY; place(); } };
      const end = (ev) => {
        if (ev.pointerId !== id) return;
        on = false; droppedAt = performance.now(); row.classList.remove('dragging'); number();
        window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end);
      };
      row.classList.add('dragging');
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
      requestAnimationFrame(tick);
    };
    // إفلات الصف خارج النافذة لا يُحسب ضغطة إغلاق
    w.addEventListener('click', (e) => { if (e.target === w && performance.now() - droppedAt < 100) e.stopImmediatePropagation(); }, true);
    $('[data-close]', w).onclick = close;
    $('[data-save]', w).onclick = async (e) => {
      e.currentTarget.disabled = true;
      try { await onSave(rows().map((r) => r.dataset.id)); close(); toast('حُفظ الترتيب', 'ok'); }
      catch (x) { $('[data-save]', w).disabled = false; toast(x.message || String(x), 'bad'); }
    };
  });
}

export function toast(msg, tone = '') {
  const t = document.createElement('div');
  t.className = `toast ${tone}`; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.classList.add('show'), 10);
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 2600);
}

/**
 * حركة جديدة، أو تعديل حركة (entry). التاريخ والوقت = لحظة الإدخال الأولى، ولا يُغيَّران حتى عند التعديل.
 *  - kind = 'receipt' سند استلام: مبلغ يدخل الصندوق (البند، استلمنا من [اختياري]، طريقة الدفع).
 *    إذا كان «استلمنا من» شخصاً من القائمة يمكن تسجيل المبلغ سداداً لسلفته.
 *  - kind = 'expense' قيد صرف: مبلغ يخرج من الصندوق (البند، صُرف إلى [شخص من القائمة] ونوع الصرف).
 *  - batch: ما سُجّل للتو من نفس النافذة بزر «حفظ وإضافة آخر»، و host نافذته.
 */
function entryForm(kind = 'receipt', entry = null, batch = [], host = null) {
  const K = KIND_UI[kind];
  if (entry ? !can.editEntry(entry) : !can.addKind(kind)) { toast('ليست لديك صلاحية لهذا الإدخال', 'bad'); return; }
  const limit = entry ? Infinity : db.dailyLimit();
  const me = acct.current()?.email || '';
  const cats = data.cats.filter((c) => c.type === kind && (!c.hidden || c.id === entry?.catId));
  if (!cats.length) { toast('لا توجد بنود ظاهرة لهذا النوع. أضف بنداً من الإعدادات ← البنود.', 'bad'); return; }
  const recent = data.entries.filter((e) => e.kind === kind).sort((a, b) => b.createdAt - a.createdAt);
  const lastMethod = (entry || recent[0])?.method || 'cash';
  const others = data.entries.filter((e) => e.id !== entry?.id);   // عند التعديل: المديونية بدون هذه الحركة
  const ledger = new Map(rep.peopleLedger(others, data.people).map((r) => [r.person.id, r]));
  const owes = (id) => ledger.get(id)?.outstanding || 0;
  const people = data.people;
  const personField = kind === 'expense'
    ? `<label class="field"><span>صُرف إلى</span><select name="person">
        <option value="">${esc((!entry?.personId && entry?.party) || '— بدون —')}</option>${people.map((p) => `<option value="${esc(p.id)}" ${p.id === entry?.personId ? 'selected' : ''}>${esc(p.name)}${owes(p.id) > 0 ? ` (عليه ${money(owes(p.id))})` : ''}</option>`).join('')}
        ${can.manage ? '<option value="__new">＋ شخص جديد…</option>' : ''}</select></label>
      <label class="field" data-new-person hidden><span>اسم الشخص <b class="tone-danger">*</b></span><input name="newName" placeholder="الاسم الكامل" autocomplete="off" dir="rtl"></label>
      <label class="field" data-purpose hidden><span>نوع الصرف <b class="tone-danger">*</b></span><select name="purpose">
        <option value="">اختر…</option>${Object.entries(db.PURPOSES).map(([v, l]) => `<option value="${v}" ${v === entry?.purpose ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`
    : `<label class="field"><span>استلمنا من</span><input name="party" value="${esc(entry?.party)}" list="partyList" placeholder="اختياري" autocomplete="off" dir="rtl"></label>
      <datalist id="partyList">${[...new Set([...people.map((p) => p.name), ...recent.map((e) => e.party).filter(Boolean)])].slice(0, 80)
        .map((p) => `<option value="${esc(p)}"></option>`).join('')}</datalist>
      <label class="row radio" data-repay hidden><input type="checkbox" name="repay"><span class="grow">سداد سلفة<span class="muted xs" data-repay-note></span></span></label>`;
  sheet(`<form class="form" novalidate>
    <div class="sheet-nav center-title"><b class="${K.tone}">${icon(K.ic, 20)} ${entry ? `تعديل ${K.title}${entry.no ? ` رقم ${num(entry.no)}` : ''}` : K.title}</b></div>
    ${batch.length ? `<div class="sec-head"><span>سُجّل الآن (${num(batch.length)})</span><b class="mono ${K.tone}">${money(batch.reduce((t, x) => t + x.amount, 0))}</b></div>
    <div class="group">${batch.slice(-3).reverse().map((x) => `<div class="row"><span class="${K.tone}">${icon('circle-check', 18)}</span>
      <span class="grow"><span class="title">${esc(x.cat)}${noTag(x)}</span>${x.sub ? `<span class="muted xs">${esc(x.sub)}</span>` : ''}</span><b class="mono">${money(x.amount)}</b></div>`).join('')}${batch.length > 3 ? `<div class="row muted sm">و ${num(batch.length - 3)} قبلها</div>` : ''}</div>
    <div class="sec-head"><span>${kind === 'expense' ? 'قيد جديد' : 'سند جديد'}</span></div>` : ''}
    <div class="group">
      <div class="row"><span class="grow">التاريخ والوقت</span>${entry ? `<span class="muted">${fmtDateTime(entry.createdAt)}</span>` : `<b class="tone-accent" data-now>${fmtDateTime(Date.now())}</b>`}</div>
    </div>
    <div class="day-note" data-day-note hidden></div>
    <div class="sec-head"><span>التفاصيل</span></div>
    <div class="group">
      <label class="field"><span>البند <b class="tone-danger">*</b></span><select name="cat">
        <option value="">اختر البند…</option>${cats.map((c) => `<option value="${esc(c.id)}" ${c.id === entry?.catId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
      ${personField}
      <label class="field"><span>طريقة الدفع</span><select name="method">${Object.entries(db.METHODS).map(([v, l]) => `<option value="${v}" ${v === lastMethod ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    </div>
    <div class="day-note" data-owe-note hidden></div>
    <div class="sec-head"><span>المبلغ</span></div>
    <div class="group"><label class="field"><span>المبلغ (ريال) <b class="tone-danger">*</b></span><input name="amount" value="${entry ? entry.amount / 100 : ''}" inputmode="decimal" placeholder="أكبر من 0" autocomplete="off"></label></div>
    <div class="sec-head"><span>ملاحظات / البيان</span></div>
    <div class="group"><label class="field col"><textarea name="note" rows="2" placeholder="اختياري">${esc(entry?.note)}</textarea></label></div>
    <p class="foot">${icon('lock', 14)} ${entry ? 'الرقم والتاريخ والوقت لا تتغير. يُحفظ أثر التعديل: من عدّل، ومتى، وما الذي تغيّر.' : `يُسجَّل ${K.unit} بتاريخ ووقت الإدخال تلقائياً، ولا يمكن تغييرهما.`}${Number.isFinite(limit) ? ` الحد ${num(limit)} ${K.many} لك في اليوم.` : ''}</p>
    <p class="err" hidden></p>
    <div class="form-actions">
      ${entry ? '' : `<button type="button" class="btn wide share-img" data-more>${icon('plus', 18)} حفظ وإضافة ${kind === 'expense' ? 'قيد' : 'سند'} آخر</button>`}
      <button type="submit" class="btn ${K.btn}" data-save>${entry ? 'حفظ التعديل' : batch.length ? 'حفظ وإنهاء' : K.save}</button>
      <button type="button" class="btn" data-close>${batch.length ? 'إنهاء' : 'إلغاء'}</button>
    </div></form>`, (w, close) => {
    const f = $('form', w), err = $('.err', w), note = $('[data-day-note]', w), oweNote = $('[data-owe-note]', w), save = $('[data-save]', w), moreBtn = $('[data-more]', w);
    const lock = (on) => { save.disabled = on; if (moreBtn) moreBtn.disabled = on; };
    $('[data-close]', w).onclick = close;
    // الوقت المعروض يتحدّث كل ثانية حتى الحفظ.
    const clock = entry ? 0 : setInterval(() => { if (!f.isConnected) { clearInterval(clock); return; } $('[data-now]', w).textContent = fmtDateTime(Date.now()); }, 1000);
    const mineToday = () => data.entries.filter((e) => e.date === today() && e.kind === kind && e.by === me).length;
    if (Number.isFinite(limit)) {
      const n = mineToday(), full = n >= limit;
      note.hidden = !n;
      note.className = `day-note ${full ? 'full' : ''}`;
      note.innerHTML = !n ? '' : full ? `${icon('alert', 18)}<span><b>وصلت للحد اليومي:</b> ${num(limit)} ${K.many} اليوم.</span>`
        : `${icon('alert', 18)}<span>سجّلت اليوم ${num(n)} من ${num(limit)} ${K.many}.</span>`;
      lock(full);
    }
    const showOwe = (pid) => {
      const o = pid ? owes(pid) : 0;
      oweNote.hidden = !(o > 0);
      oweNote.innerHTML = o > 0 ? `${icon('alert', 18)}<span>على ${esc(data.peopleById.get(pid)?.name || '')} سلفة متبقية: <b class="mono">${money(o)}</b></span>` : '';
    };
    // الربط بشخص من القائمة
    const matchPerson = () => { const k = db.nameKey(f.party.value); return k ? people.find((p) => db.nameKey(p.name) === k) : null; };
    if (kind === 'expense') {
      const newBox = $('[data-new-person]', w), purBox = $('[data-purpose]', w);
      f.person.onchange = () => {
        const v = f.person.value;
        newBox.hidden = v !== '__new'; purBox.hidden = !v;
        if (v === '__new') setTimeout(() => f.newName.focus(), 50);
        showOwe(v && v !== '__new' ? v : '');
        err.hidden = true;
      };
    } else {
      const box = $('[data-repay]', w), rn = $('[data-repay-note]', w);
      const refresh = () => {
        const p = matchPerson(), o = p ? owes(p.id) : 0;
        const keep = entry?.purpose === 'repay' && p?.id === entry.personId;   // سداد مسجّل: يبقى خياره ظاهراً
        box.hidden = !(o > 0 || keep);
        if (!box.hidden) { rn.textContent = `المتبقي على ${p.name}: ${money(o)}`; if (f.cat.value === 'r-advance') f.repay.checked = true; }
        else f.repay.checked = false;
      };
      f.party.addEventListener('input', refresh);
      f.party.addEventListener('change', refresh);
      f.cat.addEventListener('change', refresh);
      if (entry) { refresh(); f.repay.checked = entry.purpose === 'repay'; }
    }
    if (entry && kind === 'expense') f.person.onchange();
    setTimeout(() => (entry ? f.amount : f.cat).focus(), 300);
    f.oninput = () => { err.hidden = true; };
    f.onsubmit = (e) => { e.preventDefault(); submit(false); };
    if (moreBtn) moreBtn.onclick = () => submit(true);
    const submit = async (more) => {
      const fail = (m, field) => { err.textContent = m; err.hidden = false; field?.focus(); };
      const text = f.note.value.trim(), catId = f.cat.value, method = f.method.value;
      if (!catId) return fail('اختر البند.', f.cat);
      let party = '', personId = '', purpose = '', newName = '';
      if (kind === 'expense') {
        personId = f.person.value;
        if (personId) {
          purpose = f.purpose.value;
          if (personId === '__new') {
            newName = f.newName.value.replace(/\s+/g, ' ').trim();
            if (!newName) return fail('اكتب اسم الشخص الجديد.', f.newName);
            const same = people.find((p) => db.nameKey(p.name) === db.nameKey(newName));
            if (same) { f.person.value = same.id; f.person.onchange(); return fail(`«${same.name}» موجود في القائمة، واخترناه لك. تأكد ثم احفظ.`); }
          }
          if (!purpose) return fail('اختر نوع الصرف: سلفة أو مقابل عمل أو سداد مستحقات.', f.purpose);
        } else if (entry && !entry.personId) party = entry.party;
      } else {
        party = f.party.value.replace(/\s+/g, ' ').trim();
        const p = matchPerson();
        if (p) { personId = p.id; purpose = f.repay.checked ? 'repay' : 'other'; }
      }
      if (!f.amount.value.trim()) return fail('أدخل المبلغ.', f.amount);
      const v = parseNumber(f.amount.value);
      if (v == null || !Number.isFinite(v) || v <= 0) return fail('المبلغ يجب أن يكون أكبر من صفر.', f.amount);
      if (v > 1e10) return fail('المبلغ كبير جداً.', f.amount);
      if (purpose === 'repay' && toMinor(v) > owes(personId)
        && !(await confirmBox('المبلغ أكبر من السلفة', `المتبقي على ${data.peopleById.get(personId)?.name}: ${money(owes(personId))}، والمبلغ ${money(toMinor(v))}. هل تريد الحفظ؟`, 'نعم، احفظ'))) return;
      // تخفيض سلفة إلى أقل مما سُدّد منها (أو نقلها إلى شخص آخر)
      if (entry?.purpose === 'advance') {
        const left = owes(entry.personId) + (purpose === 'advance' && personId === entry.personId ? toMinor(v) : 0);
        if (left < 0 && !(await confirmBox('المسدد أكبر من السلفة', `بعد هذا التعديل يصبح ما سدّده ${entry.party} أكبر من سلفه بمقدار ${money(-left)}. هل تريد الحفظ؟`, 'نعم، احفظ'))) return;
      }
      // حماية من التكرار: نفس المبلغ والبند اليوم
      const dup = !entry && data.entries.some((x) => x.kind === kind && x.date === today() && x.catId === catId && x.amount === toMinor(v));
      if (dup && !(await confirmBox('يوجد مثله مسجل', `اليوم يوجد ${K.title} بنفس البند والمبلغ (${money(toMinor(v))}). هل تريد الحفظ مرة أخرى؟`, 'نعم، احفظ'))) return;
      if (save.disabled) return;
      lock(true);
      try {
        if (personId === '__new') personId = await db.savePerson({ name: newName });
        const fields = { amount: v, catId, party, personId, purpose, method, note: text, by: me };
        if (entry) { await db.editEntry(entry.id, fields); close(); toast('حُفظ التعديل', 'ok'); return; }
        const no = await db.addEntry({ kind, date: today(), ...fields });
        clearInterval(clock);
        if (more) {
          await load();   // المديونيات والحد اليومي والأشخاص بعد ما حُفظ
          const who = personId ? data.peopleById.get(personId)?.name : party;
          entryForm(kind, null, [...batch, { no, amount: toMinor(v), cat: data.catsById.get(catId)?.name, sub: [who, text].filter(Boolean).join(' · ') }], { wrap: w, close });
        } else close();
        toast(`${K.saved} رقم ${num(no)}`, 'ok');
      } catch (ex) { lock(false); return fail(ex.message); }
    };
  }, host);
}

/** سجل تعديلات الحركة، من الأحدث. */
const editsHtml = (entry) => (!entry.edits?.length ? '' : `<div class="sec-head"><span>سجل التعديلات (${num(entry.edits.length)})</span></div>
    <div class="group">${[...entry.edits].reverse().map((x) => `<div class="row"><span class="grow">${(x.changes || []).map((c) =>
      `<span class="edit-line">${esc(c.f)}: <span class="muted">من</span> ${esc(c.a)} <span class="muted">إلى</span> ${esc(c.b)}</span>`).join('')}
      <span class="muted xs">${fmtDateTime(x.at)}${x.by ? ` · <bdi dir="ltr">${esc(x.by)}</bdi>` : ''}</span></span></div>`).join('')}</div>`);

/** عرض الحركة، مع التعديل (حسب الصلاحية) والحذف النهائي للمالك. */
function entryView(entry) {
  const K = KIND_UI[entry.kind] || KIND_UI.receipt;
  sheet(`<div class="form">
    <div class="sheet-nav"><span></span><b>${K.title}${entry.no ? ` رقم ${num(entry.no)}` : ''}</b><button type="button" class="nav-btn strong" data-close>تم</button></div>
    <div class="voucher ${entry.kind}">
      <span class="${K.tone}">${icon(K.ic, 34)}</span>
      <b class="mono ${K.tone}">${money(entry.amount)}</b>
      <span class="muted sm">${entry.kind === 'expense' ? 'مبلغ خرج من الصندوق' : 'مبلغ دخل الصندوق'}</span>
    </div>
    <div class="group">
      ${entry.no ? `<div class="row"><span class="grow">الرقم التسلسلي</span><b class="mono">${num(entry.no)}</b></div>` : ''}
      <div class="row"><span class="grow">التاريخ والوقت</span><span class="muted">${fmtDateTime(entry.createdAt)}</span></div>${dateMismatch(entry) ? `
      <div class="row tone-danger">${icon('alert', 18)}<span class="grow">تاريخ السند ${esc(fmtDate(entry.date))} يختلف عن وقت إدخاله</span></div>` : ''}
      <div class="row"><span class="grow">البند</span><span class="muted">${esc(catName(entry))}</span></div>
      ${entry.party ? `<div class="row"><span class="grow">${K.party}</span><span class="muted">${esc(entry.party)}</span></div>` : ''}
      ${purposeName(entry) ? `<div class="row"><span class="grow">${entry.kind === 'expense' ? 'نوع الصرف' : 'نوع الاستلام'}</span><b>${esc(purposeName(entry))}</b></div>` : ''}
      <div class="row"><span class="grow">طريقة الدفع</span><span class="muted">${esc(methodName(entry))}</span></div>
      ${entry.note ? `<div class="row"><span class="grow">ملاحظات<span class="muted xs">${esc(entry.note)}</span></span></div>` : ''}
      ${entry.by ? `<div class="row"><span class="grow">سجّله</span><span class="muted xs" dir="ltr">${esc(entry.by)}</span></div>` : ''}
    </div>
    ${editsHtml(entry)}
    ${can.editEntry(entry) ? `<div class="group"><button type="button" class="row link" data-edit>${icon('edit', 18)}<span class="grow">تعديل ${K.unit}</span></button></div>`
      : `<p class="foot">${icon('lock', 14)} ${K.unit} للعرض فقط.</p>`}
    ${can.manage && !entry.demo ? `<div class="group"><button type="button" class="row danger" data-del>${icon('trash', 18)}<span class="grow">حذف ${K.unit} نهائياً</span></button></div>` : ''}
  </div>`, (w, close) => {
    $('[data-close]', w).onclick = close;
    if ($('[data-edit]', w)) $('[data-edit]', w).onclick = () => { close(); entryForm(entry.kind, entry); };
    if ($('[data-del]', w)) $('[data-del]', w).onclick = async () => {
      const ok = await confirmBox(`حذف ${K.unit} نهائياً؟`,
        `لا يمكن استعادة ${K.unit} بعد حذفه.\n${K.title}${entry.no ? ` رقم ${num(entry.no)}` : ''} · ${fmtDate(entry.date)} · ${money(entry.amount)}\nسيظهر في التقارير أنه حُذف مع تفاصيله.`, 'حذف نهائياً', true);
      if (!ok) return;
      await db.deleteEntry(entry);
      close();
      toast(`حُذف ${K.unit} نهائياً`);
    };
  });
}
// ---------------------------------------------------------------- رمز PIN
/** نافذة إدخال الرمز. mode: create | change | disable */
function pinSheet(mode) {
  sheet(`<div class="pin-sheet"><div class="sheet-nav"><button type="button" class="nav-btn" data-close>إلغاء</button><b>رمز PIN</b><span></span></div><div data-pad></div></div>`, (w, close) => {
    $('[data-close]', w).onclick = close;
    let step = mode === 'create' ? 'new' : 'old', first = '';
    const titles = { old: 'أدخل الرمز الحالي', new: `أدخل رمزاً جديداً من ${num(pin.LENGTH)} أرقام`, confirm: 'أعد إدخال الرمز للتأكيد' };
    const ctl = pin.pad($('[data-pad]', w), {
      title: titles[step], sub: '', lockout: step === 'old',
      onSubmit: async (p) => {
        if (step === 'old') {
          const err = await pin.verify(p);
          if (err) return err;
          if (mode === 'disable') { pin.clearPin(); close(); toast('أُوقف رمز PIN'); render(); return; }
          step = 'new'; ctl.set(titles.new); return;
        }
        if (step === 'new') {
          if (/^(\d)\1+$/.test(p) || '0123456789'.includes(p) || '9876543210'.includes(p)) return 'رمز سهل التخمين، اختر رمزاً آخر';
          first = p; step = 'confirm'; ctl.set(titles.confirm); return;
        }
        if (p !== first) { step = 'new'; first = ''; ctl.set(titles.new, '', 'الرمزان غير متطابقين، أعد المحاولة'); return; }
        await pin.setPin(p);
        close(); toast(mode === 'create' ? 'فُعّل رمز PIN' : 'تغيّر رمز PIN', 'ok'); render();
      },
    });
  });
}

/** نسيت الرمز: إثبات الهوية بتسجيل الدخول بنفس حساب Google، ثم يُلغى الرمز. */
async function pinForgot() {
  if (!navigator.onLine) { toast('استعادة الرمز تحتاج اتصالاً بالإنترنت', 'bad'); return; }
  const ask = confirmBox('نسيت رمز PIN؟', `للتأكد أنك صاحب الحساب، سجّل الدخول بحساب Google نفسه:\n${acct.current()?.email || ''}\nبعدها يُلغى الرمز ويمكنك إنشاء رمز جديد من الإعدادات.`, 'متابعة إلى Google');
  [...document.querySelectorAll('.sheet-wrap')].pop()?.classList.add('over-lock');   // فوق شاشة القفل فقط هذه النافذة
  if (!(await ask)) return;
  sessionStorage.setItem('abs.pin.reset', acct.current().uid);
  try { auth.signIn({ chooseAccount: true }); } catch (e) { toast(e.message, 'bad'); }
}

// ---------------------------------------------------------------- الإجراءات
async function shareOrDownload(name, text, type) {
  const file = new File([text], name, { type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/** حذف الحساب من هذا الجهاز: تُمسح بياناته محلياً، وتبقى نسخه في Google Drive والسحابة. */
async function deleteAccountFlow() {
  const me = acct.current();
  const unsaved = sync.state.unsaved || (await cloud.pending().catch(() => 0)) > 0;
  if (!(await confirmBox('حذف الحساب من هذا الجهاز؟',
    `سيُحذف من هذا الجهاز: كل السندات والمصروفات والبنود والنسخ المحلية ورمز PIN، ثم يُسجَّل خروجك.\n\nتبقى نسخك في Google Drive والسحابة. عند الدخول مرة أخرى بنفس الحساب تختار: استعادة البيانات أو البدء من جديد.${unsaved ? '\n\nتنبيه: توجد تعديلات لم تُرفع بعد، وستضيع. اضغط «إلغاء» ثم «مزامنة الآن» و«نسخ احتياطي الآن» أولاً.' : ''}`, 'متابعة', true))) return;
  sheet(`<form class="form" novalidate>
    <div class="sheet-nav center-title"><b>تأكيد الحذف</b></div>
    <p class="foot" style="margin-top:0">الحساب: <span dir="ltr">${esc(me?.email)}</span><br>اكتب كلمة <b>حذف</b> للتأكيد.</p>
    <div class="group"><label class="field"><span>التأكيد</span><input name="word" autocomplete="off" placeholder="حذف"></label></div>
    <p class="err" hidden></p>
    <div class="form-actions">
      <button type="submit" class="btn danger" data-save disabled>حذف من الجهاز</button>
      <button type="button" class="btn" data-close>إلغاء</button>
    </div>
  </form>`, (w, close) => {
    const f = $('form', w), save = $('[data-save]', w), err = $('.err', w);
    $('[data-close]', w).onclick = close;
    f.word.oninput = () => { save.disabled = f.word.value.trim() !== 'حذف'; err.hidden = true; };
    f.onsubmit = async (e) => {
      e.preventDefault();
      if (f.word.value.trim() !== 'حذف') return;
      save.disabled = true;
      try { await wipeLocal(me); }
      catch (x) { err.textContent = 'تعذّر الحذف: ' + (x.message || x); err.hidden = false; save.disabled = false; return; }
      sessionStorage.setItem('abs.accountDeleted', '1');
      location.hash = '#/';
      location.reload();
    };
    setTimeout(() => f.word.focus(), 300);
  });
}
/**
 * جهاز فارغ (أول دخول، أو بعد «حذف الحساب») وفي السحابة بيانات لهذا الحساب:
 * يختار المستخدم استعادتها أو البدء من جديد. يُسأل مرة واحدة.
 */
async function startChoice() {
  if (!cloud.configured() || !navigator.onLine || localStorage.getItem(acct.key('cloud.decided'))) return;
  if ((await db.allEntries()).length) { localStorage.setItem(acct.key('cloud.decided'), '1'); return; }
  let has = false;
  try { has = await cloud.ownHasData(); } catch { return; }   // نسأل في فتح قادم
  if (!has) { localStorage.setItem(acct.key('cloud.decided'), '1'); return; }
  const choice = await new Promise((resolve) => {
    sheet(`<div class="dialog"><h3>وُجدت بيانات لصندوقك</h3>
      <p class="muted">في السحابة نسخة محفوظة من صندوقك. ماذا تريد؟</p>
      <button class="btn primary wide" data-r="restore">استعادة بياناتي</button>
      <button class="btn danger wide" data-r="fresh">البدء من جديد</button></div>`, (w, close) => {
      w.querySelectorAll('[data-r]').forEach((b) => b.onclick = () => { close(); resolve(b.dataset.r); });
    });
  });
  if (choice === 'fresh') {
    if (!(await confirmBox('البدء من جديد؟', 'تُحذف بياناتك القديمة من السحابة ومن أجهزة المستخدمين المضافين، ويبدأ الصندوق فارغاً. تبقى نسخ Google Drive القديمة، ويمكنك استعادتها لاحقاً من «استعادة من نسخة احتياطية».', 'البدء من جديد', true))) return startChoice();
    try { await cloud.resetOwnLedger(); toast('بدأت بصندوق جديد فارغ', 'ok'); }
    catch (e) { toast('تعذّر البدء من جديد: ' + e.message, 'bad'); return; }
  } else toast('جارٍ استعادة بياناتك…');
  sync.skipRestoreOffer();
  localStorage.setItem(acct.key('cloud.decided'), '1');
}

/** يمسح قواعد بيانات الحساب ومفاتيحه على هذا الجهاز (دون المساس بحسابات أخرى ولا بتطبيق ANAS). */
async function wipeLocal(me) {
  const uid = me.uid, prefix = acct.prefix(), base = acct.DB_BASE, A = acct.APP;
  acct.setLedger(null);
  const own = prefix ? `${base}-${uid}` : base;
  const names = (await indexedDB.databases?.().catch(() => []) || []).map((d) => d.name)
    .filter((n) => n === own || n.startsWith(`${base}-${uid}-shared-`));
  if (!names.includes(own)) names.push(own);
  await db.close();
  await Promise.all(names.map((n) => new Promise((res) => { const r = indexedDB.deleteDatabase(n); r.onsuccess = r.onerror = r.onblocked = () => res(); })));
  for (const k of Object.keys(localStorage)) {
    if (!k.startsWith(A)) continue;   // مفاتيح ANAS وغيره لا تُمس
    if (prefix ? k.startsWith(A + prefix) : !k.startsWith(A + 'u.') && !k.startsWith(A + 'acct.')) localStorage.removeItem(k);
  }
  acct.signOut();
}

/** اختيار طريقة الاستعادة: merge | replace | remove (للوارد) | null. */
function restoreMode(extra = []) {
  return new Promise((resolve) => {
    let done = false;
    const opts = [['merge', 'btn primary wide', 'دمج: إضافة الجديد فقط'], ['replace', 'btn danger wide', 'استبدال كل البيانات'], ...extra, ['', 'btn wide', 'إلغاء']];
    sheet(`<div class="dialog"><h3>طريقة الاستعادة</h3>
      <p class="muted"><b>الدمج</b> يُبقي بياناتك الحالية ويضيف الحركات والبنود الجديدة فقط، ويتجاوز المكرر.<br><b>الاستبدال</b> يحذف بياناتك الحالية ويضع النسخة مكانها.</p>
      ${opts.map(([v, cls, l]) => `<button class="${cls}" data-r="${v}">${esc(l)}</button>`).join('')}</div>`, (w, close) => {
      w.querySelectorAll('[data-r]').forEach((b) => b.onclick = () => { done = true; close(); resolve(b.dataset.r || null); });
      w.addEventListener('click', (e) => { if (e.target === w && !done) resolve(null); });
    });
  });
}
/** getJson: دالة تعيد نص النسخة. onDone(mode, result, json): بعد النجاح. */
async function doRestore(getJson, extra = [], onExtra, onDone) {
  const mode = await restoreMode(extra);
  if (!mode) return;
  if (mode !== 'merge' && mode !== 'replace') return onExtra?.(mode);
  if (mode === 'replace' && !(await confirmBox('استبدال كل البيانات الحالية بهذه النسخة؟', 'ستُحفظ نسخة من بياناتك الحالية تلقائياً قبل الاستعادة.', 'استبدال', true))) return;
  try {
    const json = await getJson();
    const r = await sync.restoreJson(json, mode);
    if (onDone) { await onDone(mode, r, json); return; }
    if (mode === 'merge') {
      const parts = [r.entries && `${num(r.entries)} حركة جديدة`, r.cats && `${num(r.cats)} بند جديد`].filter(Boolean);
      toast(parts.length ? `أُضيف ${parts.join(' و')}${r.skipped ? ` · تُجووز ${num(r.skipped)} مكرر` : ''}` : 'لا جديد: كل ما في النسخة موجود لديك', parts.length ? 'ok' : undefined);
    } else toast('تمت الاستعادة', 'ok');
    go('#/');
  } catch (e) { toast('فشلت الاستعادة: ' + (e.message || e), 'bad'); }
}

const actions = {
  addUser: () => userForm(''),
  editUser: (el) => userForm(el.dataset.id),
  switchLedger: (el) => switchLedger(el.dataset.id || ''),
  cloudSync: async () => {
    if (cloud.state.status === 'needsAuth' && navigator.onLine) { try { auth.signIn({ silent: true }); } catch { /* */ } return; }
    await cloud.syncNow();
    if (!shared()) cloud.sharedWithMe().then(render).catch(() => {});
    toast(cloud.STATUS[cloud.state.status][0], cloud.state.status === 'ok' ? 'ok' : '');
  },
  seg: (el) => { ui[el.dataset.key] = el.dataset.val; if (el.dataset.key === 'period') ui.offset = 0; render(); window.scrollTo(0, 0); },
  allSort: () => actionMenu(Object.entries(ALL_SORTS).map(([v, l]) => ({ label: `${allSort() === v ? '✓ ' : ''}${l}`,
    run: () => { settings.allSort = v; render(); window.scrollTo(0, 0); } })), 'الترتيب حسب'),
  shift: (el) => { ui.offset = Math.min(0, ui.offset + Number(el.dataset.val)); render(); },
  newEntry: (el) => entryForm(el.dataset.kind || 'receipt'),
  viewEntry: (el) => { const e = data.entries.find((x) => x.id === el.dataset.id); if (e) entryView(e); },
  newCat: (el) => catForm(el.dataset.kind),
  orderCats: (el) => orderSheet(el.dataset.kind === 'receipt' ? 'ترتيب بنود الاستلام' : 'ترتيب بنود الصرف',
    data.cats.filter((c) => c.type === el.dataset.kind).map((c) => ({ id: c.id, name: c.name + (c.hidden ? ' (مخفي)' : '') })), (ids) => db.setCatOrder(el.dataset.kind, ids)),
  newPerson: () => personForm(),
  viewPerson: (el) => personSheet(el.dataset.id),
  catMenu: (el) => {
    const c = data.catsById.get(el.dataset.id);
    if (!c) return;
    actionMenu([
      { label: 'إعادة تسمية', icon: 'edit', run: () => catForm(c.type, c) },
      { label: c.hidden ? 'إظهار في قوائم الإدخال' : 'إخفاء من قوائم الإدخال', icon: 'eye', run: async () => {
        await db.setCatHidden(c.id, !c.hidden); toast(c.hidden ? 'أصبح البند ظاهراً' : 'أُخفي البند');
      } },
      ...(c.builtin ? [] : [{ label: 'حذف البند', icon: 'trash', danger: true, run: async () => {
        if (!(await confirmBox(`حذف البند «${c.name}»؟`, '', 'حذف', true))) return;
        try { await db.deleteCat(c.id); toast('حُذف البند'); } catch (e) { toast(e.message, 'bad'); }
      } }]),
    ], c.name);
  },
  editOrg: () => textForm({ title: 'اسم الجهة / المنشأة', label: 'الاسم', value: data.meta.org, placeholder: 'مثل: مؤسسة أبو سعد',
    hint: 'يظهر تحت اسم التطبيق في الرئيسية، وفي رأس صورة التقرير. اتركه فارغاً لإخفائه.',
    onSave: async (v) => { await db.saveMeta({ org: v }); toast('حُفظ الاسم', 'ok'); } }),
  editOpening: () => textForm({ title: 'الرصيد الافتتاحي', label: 'المبلغ (ريال)', value: data.meta.opening ? String(data.meta.opening / 100) : '', placeholder: '0', numeric: true,
    hint: 'المبلغ الذي كان في الصندوق قبل تسجيل أول حركة في التطبيق. يُضاف إلى رصيد الصندوق وإلى «رصيد أول الفترة» في التقارير.',
    onSave: async (v) => {
      const n = parseNumber(v);
      if (n == null || !Number.isFinite(n) || n < 0) throw new Error('اكتب مبلغاً صحيحاً (صفر أو أكثر).');
      if (!(await confirmBox('حفظ الرصيد الافتتاحي؟', `الرصيد الافتتاحي: ${money(toMinor(n))}\nسيتغيّر رصيد الصندوق وكل التقارير تبعاً له.`, 'حفظ'))) return;
      await db.saveMeta({ opening: toMinor(n) }); toast('حُفظ الرصيد الافتتاحي', 'ok');
    } }),
  shareMenu: (el) => actionMenu([
    { label: 'مشاركة كصورة', icon: 'share', run: () => actions.shareImage(el) },
    { label: 'تصدير PDF', icon: 'file', run: () => actions.exportPdf(el) },
    { label: 'تصدير Excel', icon: 'file', run: () => actions.exportXlsx(el) },
  ]),
  shareImage: () => shareReport('image').catch((e) => toast('تعذّر إنشاء الصورة: ' + e.message, 'bad')),
  exportPdf: () => shareReport('pdf').catch((e) => toast('تعذّر إنشاء ملف PDF: ' + e.message, 'bad')),
  exportXlsx: () => {
    const r = reportData();
    const rows = rep.tableRows({ title: `${r.kind} — ${data.meta.org || APP_NAME}`, period: r.title, opening: r.opening, closing: r.closing, sum: r.sum, moves: r.fmoves, deleted: r.fdels, catName, methodName, purposeName,
      scoped: r.scope.key === 'all' ? null : { debts: r.scope.key === 'debts', sum: r.fsum } });
    shareOrDownload(reportFile(r, 'xlsx'), makeXlsx(rows), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  },
  rangePreset: (el) => { rangePreset(el.dataset.val); render(); },
  pinCreate: () => pinSheet('create'),
  pinChange: () => pinSheet('change'),
  pinDisable: () => pinSheet('disable'),
  syncTap: () => {
    if (badgeState()[0] === (cloud.STATUS[cloud.state.status])) { actions.cloudSync(); return; }
    const s = sync.state.status;
    if (s === 'needsAuth') auth.signIn({ silent: true });
    else if (s === 'notLinked') go('#/settings');
    else toast(sync.STATUS[s][0]);
  },
  signIn: () => { try { auth.signIn(); } catch (e) { toast(e.message, 'bad'); } },
  signInSilent: () => auth.signIn({ silent: true }),
  backupNow: async () => {
    await sync.backupNow();
    const s = sync.state.status;
    if (s === 'needsAuth' && navigator.onLine) { try { auth.signIn({ silent: true }); } catch { /* يبقى الزر */ } return; }
    toast(s === 'synced' || s === 'scheduled' ? 'تم النسخ الاحتياطي' : sync.STATUS[s][0], s === 'synced' ? 'ok' : '');
  },
  logout: async () => {
    const warn = sync.state.unsaved ? ' توجد تعديلات لم تُنسخ بعد إلى Drive، وتُنسخ عند دخولك القادم. للأمان اضغط «نسخ احتياطي الآن» قبل الخروج.' : '';
    if (!(await confirmBox('تسجيل الخروج؟', 'تبقى بياناتك محفوظة على هذا الجهاز، وتظهر عند الدخول مرة أخرى.' + warn, 'تسجيل الخروج', true))) return;
    auth.forgetToken();
    cloud.forget();
    acct.signOut();
    location.hash = '#/';
    location.reload();
  },
  deleteAccount: () => deleteAccountFlow(),
  exportJson: async () => {
    const snap = await db.makeSnapshot();
    shareOrDownload(`AbuSaad-backup-${today()}.json`, JSON.stringify(snap), 'application/json');
  },
  restoreLocal: (el) => doRestore(async () => (await db.listLocalBackups()).find((x) => x.id === el.dataset.id).data),
  restoreCloud: (el) => doRestore(() => sync.cloudJson(el.dataset.id)),
  restoreInbox: (el) => doRestore(() => cloud.inboxData(el.dataset.id), [['remove', 'btn wide danger-text', 'حذف من الوارد']], async () => {
    if (!(await confirmBox('حذف هذه النسخة من الوارد؟', 'لن تتأثر بياناتك.', 'حذف', true))) return;
    try { await cloud.inboxDelete(el.dataset.id); toast('حُذفت', 'ok'); loadInbox(); } catch (e) { toast(cloudErrorText(e), 'bad'); }
  }, async (mode, r, json) => {
    const report = mode === 'merge' ? r : db.snapshotSummary(JSON.parse(json));
    try { await cloud.inboxMarkUsed(el.dataset.id, mode, report); }
    catch (e) { toast('أُضيفت البيانات، لكن تعذّر تحديث السجل: ' + cloudErrorText(e), 'bad'); }
    toast(report.entries ? `أُضيف ${num(report.entries)} حركة · التقرير بالأسفل` : 'لا جديد: كل ما في النسخة موجود لديك', 'ok');
    loadInbox();
    $('#inboxLog')?.scrollIntoView({ behavior: 'smooth' });
  }),
  inboxUsedMenu: (el) => actionMenu([{ label: 'حذف من السجل', icon: 'trash', danger: true, run: async () => {
    if (!(await confirmBox('حذف هذا السجل؟', 'لن تتأثر بياناتك.', 'حذف', true))) return;
    try { await cloud.inboxDelete(el.dataset.id); toast('حُذف', 'ok'); loadInbox(); } catch (e) { toast(cloudErrorText(e), 'bad'); }
  } }]),
  sendBackup: () => sendForm(),
};

const changeActions = {
  setDay: (el) => { if (el.value) { ui.day = el.value > today() ? today() : el.value; render(); } },
  setRange: (el) => {
    if (!el.value) return;   // مسح الحقل لا يغيّر الفترة
    ui[el.dataset.key] = el.value;
    if (ui.from > ui.to) [ui.from, ui.to] = [ui.to, ui.from];
    render();
  },
  setRtype: (el) => { ui.rtype = el.value; render(); },
  setDigits: (el) => { settings.digits = el.value; render(); },
  setWeek: (el) => { settings.weekStart = Number(el.value); render(); },
  importFile: async (el) => {
    const f = el.files?.[0]; el.value = '';
    if (!f) return;
    const text = await f.text();
    doRestore(() => text);
  },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.tagName === 'SELECT' || el.tagName === 'INPUT') return;
  const fn = actions[el.dataset.act];
  if (fn) { e.preventDefault(); fn(el); }
});
document.addEventListener('change', (e) => {
  const el = e.target.closest('[data-act]');
  changeActions[el?.dataset.act]?.(el);
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'search') { ui.search = e.target.value; renderMoveList(); window.scrollTo(0, 0); }
  if (e.target.id === 'allSearch') { ui.allSearch = e.target.value; renderAllList(); window.scrollTo(0, 0); }
});

// ---------------------------------------------------------------- شاشة الدخول
function vAuth(error = '') {
  document.body.classList.add('auth-mode');
  view.innerHTML = `
  <div class="auth">
    <img class="auth-logo" src="icons/icon-192.png" alt="" width="84" height="84">
    <h1>${APP_NAME}</h1>
    <p class="muted">سندات الاستلام والمصروفات ورصيد الصندوق</p>
    ${sessionStorage.getItem('abs.accountDeleted') ? `<div class="note" style="text-align:start">${icon('trash', 20)}<div class="sm">حُذف حسابك من هذا الجهاز. نسخك باقية في Google Drive والسحابة، وعند دخولك مرة أخرى تختار الاستعادة أو البدء من جديد.</div></div>` : ''}
    <button class="btn google wide" data-google><svg width="22" height="22" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z"/><path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C1 16.6 0 20.2 0 24s1 7.4 2.6 10.7l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-4.1-13.5-9.9l-7.9 6.1C6.6 42.6 14.6 48 24 48z"/></svg><span>تسجيل الدخول بحساب Google</span></button>
    <p class="err" ${error ? '' : 'hidden'}>${esc(error)}</p>
    <div class="auth-info">
      <p>${icon('lock', 18)}<span>بياناتك لا تظهر إلا بعد الدخول بحسابك.</span></p>
      <p>${icon('cloud-check', 18)}<span>يُنسخ احتياطياً تلقائياً إلى Google Drive الخاص بك.</span></p>
      <p>${icon('users', 18)}<span>ليس لديك حساب Google؟ اضغط الزر ثم اختر «إنشاء حساب». ونسيت كلمة المرور تجدها في صفحة Google نفسها.</span></p>
    </div>
  </div>`;
  const btn = $('[data-google]', view), err = $('.err', view);
  btn.onclick = () => {
    if (!navigator.onLine) { err.textContent = 'تسجيل الدخول يحتاج اتصالاً بالإنترنت.'; err.hidden = false; return; }
    try { btn.disabled = true; auth.signIn({ chooseAccount: true }); }
    catch (e) { btn.disabled = false; err.textContent = e.message; err.hidden = false; }
  };
}
// ---------------------------------------------------------------- الإقلاع
async function boot() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').then((reg) => {
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        nw?.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) toast('تحديث جديد جاهز — أعد فتح التطبيق');
        });
      });
    }).catch(() => {});
  }
  navigator.storage?.persist?.().catch(() => {});

  // العودة من صفحة Google: تبدأ جلسة الحساب أو تتجدد.
  const redirect = await auth.handleRedirect();
  // «نسيت الرمز»: نجح الدخول بنفس الحساب ← يُلغى الرمز.
  const resetUid = sessionStorage.getItem('abs.pin.reset');
  let pinWasReset = false;
  if (resetUid && redirect) {
    sessionStorage.removeItem('abs.pin.reset');
    if (redirect.ok && acct.current()?.uid === resetUid) { pin.clearPin(); pinWasReset = true; }
  }
  // ربط الدخول بـ Firebase (للمزامنة والمشاركة): جلسة طويلة تتجدد وحدها.
  if (redirect?.ok && cloud.configured() && auth.token) {
    try { await cloud.linkGoogle(auth.token); } catch (e) { console.warn(e); }
  }
  if (redirect?.ok && redirect.newSession) { location.reload(); return; }   // بداية نظيفة لبيانات هذا الحساب

  // لا شيء يُفتح قبل تسجيل الدخول.
  if (!acct.current()) { vAuth(redirect && !redirect.ok ? redirect.error : ''); return; }
  sessionStorage.removeItem('abs.accountDeleted');
  // قفل PIN قبل عرض أي بيانات (عند كل فتح، وبعد ساعة بلا استخدام).
  pin.init(pinForgot, { fresh: !redirect });
  if (pinWasReset) toast('أُلغي رمز PIN — يمكنك إنشاء رمز جديد من الإعدادات', 'ok');
  if (redirect && !redirect.ok && redirect.error) toast(redirect.error, 'bad');
  if (redirect?.ok && redirect.noDrive) toast('لم تُمنح صلاحية Google Drive، فالنسخ الاحتياطي متوقف', 'bad');
  // النسخ الاحتياطي على Drive لصندوقي فقط؛ الصندوق المشترك نسخه عند مالكه.
  if (!shared()) {
    if (redirect?.ok && redirect.firstLink) sync.accountDidChange();
    sync.start();
    sync.subscribe(updateSyncBadges);
  }
  cloud.subscribe(updateSyncBadges);
  if (!shared()) await startChoice();
  cloud.start({
    rejected: (e) => toast(`لم يُقبل تعديل ${KIND_UI[e.kind].title}${e.no ? ` رقم ${num(e.no)}` : ''}، وعادت نسخة المالك.`, 'bad'),
    revoked: (msg) => { acct.setLedger(null); toast(msg, 'bad'); setTimeout(() => { location.hash = '#/'; location.reload(); }, 2500); },
    roleChanged: () => render(),
  });
  if (cloud.configured() && navigator.onLine) cloud.sharedWithMe().then(() => { if (route().name === 'home' || route().name === 'settings') render(); }).catch(() => {});
  db.onChange(() => render());
  if (can.manage) db.ensureNumbers().catch(() => {});
  window.addEventListener('hashchange', render);
  window.addEventListener('online', updateSyncBadges);
  window.addEventListener('offline', updateSyncBadges);
  await render();
  if (shared()) return;
  await sync.reconcile();

  // جلسة Google منتهية (تدوم ساعة) وهناك ما ينتظر الرفع: تجديد صامت مرة واحدة لكل فتح.
  if (auth.linked && !auth.token && navigator.onLine && sync.state.status === 'needsAuth' && !sessionStorage.getItem('abs.auth.triedSilent')) {
    sessionStorage.setItem('abs.auth.triedSilent', '1');
    try { auth.signIn({ silent: true }); return; } catch { /* نكمل دون تجديد */ }
  }

  // جهاز جديد + قاعدة فارغة + نسخة سحابية ← اقتراح الاستعادة.
  if (auth.token && !data.entries.length) {
    const file = await sync.initialRestoreCandidate();
    if (file && await confirmBox('وُجدت نسخة احتياطية على Google Drive', `آخر تحديث: ${fmtDateTime(Date.parse(file.modifiedTime))}. هل تريد استعادة بياناتك؟`, 'استعادة البيانات')) {
      try { await sync.restoreFromCloud(file); toast('تمت الاستعادة', 'ok'); } catch (e) { toast(e.message, 'bad'); }
    }
  }
}

boot().catch((e) => { view.innerHTML = empty('cloud-x', 'تعذّر تشغيل التطبيق', esc(e.message)); });
