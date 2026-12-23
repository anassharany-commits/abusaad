// حساب المستخدم = حساب Google الذي سجّل به الدخول.
// إنشاء الحساب واستعادة كلمة المرور يتولاهما Google نفسه.
// بيانات كل حساب منفصلة على الجهاز (قاعدة بيانات ومفاتيح ونسخ Drive خاصة به).
//
// مهم: هذا التطبيق يعمل على نفس النطاق الذي يعمل عليه تطبيق ANAS، لذلك كل مفاتيح التخزين
// تبدأ بـ APP، وقاعدة البيانات باسم مختلف، حتى لا تختلط بيانات التطبيقين أبداً.

export const APP = 'abs.';
const SESSION = APP + 'acct.session';   // {uid, email, name}
const OWNER = APP + 'acct.owner';       // أول حساب دخل على هذا الجهاز
const DB = 'abusaad-box';

const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };

export const current = () => read(SESSION, null);

/** يبدأ جلسة لحساب Google (sub = معرّفه الثابت). */
export function begin({ sub, email, name }) {
  const s = { uid: String(sub), email: String(email || '').toLowerCase(), name: name || '' };
  if (!localStorage.getItem(OWNER)) localStorage.setItem(OWNER, s.uid);
  localStorage.setItem(SESSION, JSON.stringify(s));
  return s;
}

export function signOut() { localStorage.removeItem(SESSION); }

/** بادئة مفاتيح التخزين للحساب الحالي ('' لأول حساب على الجهاز). */
export function prefix() {
  const s = current();
  if (!s || s.uid === localStorage.getItem(OWNER)) return '';
  return `u.${s.uid}.`;
}
export const key = (k) => APP + prefix() + k;
export const dbName = () => {
  const l = ledger();
  if (l) return `${DB}-${current().uid}-shared-${l.id}`;   // صندوق مشترك: قاعدة منفصلة على الجهاز
  return prefix() ? `${DB}-${current().uid}` : DB;
};
export const DB_BASE = DB;
/** بادئة ملفات Drive: تختلف عن ANAS دائماً، ولكل حساب إضافي على الجهاز بادئته. */
export const filePrefix = () => 'abusaad-' + (prefix() ? `u-${current().uid}-` : '');

// ---- الصناديق المشتركة والصلاحيات ----
// الصندوق النشط: null = صندوقي (أنا المالك)، أو {id, role, perms, ownerName, ownerEmail} لصندوق شاركه معي غيري.
// الصلاحيات مربعات يمكن الجمع بينها (perms)، و role مشتق منها لقواعد الخادم:
//   entry = يستطيع الإضافة (سند استلام أو قيد صرف) · viewer = قراءة فقط.
export const ROLES = { owner: 'المالك' };
export const CAPS = {
  view: ['عرض الحركات والرصيد', 'يرى كل السندات والمصروفات ورصيد الصندوق. بدونها يرى من يضيف حركات آخر 30 يوماً فقط.'],
  receipt: ['إضافة سند استلام', 'يسجّل مبالغ مستلمة (تدخل الصندوق).'],
  expense: ['إضافة قيد صرف', 'يسجّل مصروفات (تخرج من الصندوق).'],
  edit: ['تعديل ما سجّله', 'يعدّل السندات والقيود التي سجّلها بنفسه فقط، ويبقى أثر كل تعديل ظاهراً لك. تحتاج صلاحية الإضافة.'],
  reports: ['عرض التقارير ومشاركتها', 'يرى التقارير اليومية والأسبوعية والشهرية ويشاركها.'],
};
export const ledger = () => read(key('ledger.active'), null);
export function setLedger(l) {
  if (l) localStorage.setItem(key('ledger.active'), JSON.stringify(l));
  else localStorage.removeItem(key('ledger.active'));
}
export const role = () => ledger()?.role || 'owner';
const owner = () => role() === 'owner';
export const can = {
  /** صفحة الحركات: للعرض أو للإضافة. */
  get moves() { return owner() || perms().view || perms().kinds.length > 0; },
  /** رؤية كل الحركات والرصيد. من يضيف فقط (بلا «عرض») يرى آخر 30 يوماً (انظر viewSince). */
  get viewEntries() { return owner() || perms().view; },
  get reports() { return owner() || perms().reports; },
  get addEntry() { return owner() || (role() === 'entry' && perms().kinds.length > 0); },
  /** إضافة نوع معيّن: receipt (سند استلام) أو expense (قيد صرف). */
  addKind(kind) { return this.addEntry && perms().kinds.includes(kind); },
  /** تعديل حركة: المالك أي حركة، والمستخدم المضاف ما سجّله بنفسه إن سمح له المالك. */
  editEntry(e) { return !e.demo && (owner() || (perms().edit && e.by === current()?.email && this.addKind(e.kind))); },
  /** حذف الحركات، والبنود، والرصيد الافتتاحي، والنسخ الاحتياطي والاستعادة، وإدارة المستخدمين: للمالك وحده. */
  get manage() { return owner(); },
};

// ---- صلاحيات المستخدم المضاف (يحددها المالك لكل مستخدم) ----
export const KINDS = { receipt: 'سند استلام', expense: 'قيد صرف' };
/**
 * view/reports: عرض الحركات / التقارير. kinds: ما يضيفه (receipt، expense). edit: تعديل ما سجّله بنفسه.
 * limit: الحد اليومي لكل نوع (-1 = مفتوح).
 */
export const DEFAULT_PERMS = { view: true, reports: false, kinds: ['receipt', 'expense'], edit: false, limit: 10 };
const OWNER_PERMS = { view: true, reports: true, kinds: ['receipt', 'expense'], edit: true, limit: -1 };
/** من يضيف دون صلاحية «العرض» يرى بيانات آخر هذا العدد من الأيام فقط. */
export const RECENT_DAYS = 30;
/** أقدم تاريخ يراه المستخدم (null = كل شيء). */
export function viewSince() {
  if (can.viewEntries) return null;
  const d = new Date(); d.setDate(d.getDate() - (RECENT_DAYS - 1));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/** يوحّد الصلاحيات. */
export function normPerms(p, r = 'entry') {
  const n = (v, d) => (Number.isInteger(v) && v >= -1 ? v : d);
  const kinds = r !== 'entry' ? [] : Array.isArray(p?.kinds) ? p.kinds.filter((k) => k in KINDS) : DEFAULT_PERMS.kinds;
  const limit = n(p?.limit, DEFAULT_PERMS.limit);
  return {
    view: typeof p?.view === 'boolean' ? p.view : true,
    reports: typeof p?.reports === 'boolean' ? p.reports : r !== 'entry',
    kinds, edit: p?.edit === true && kinds.length > 0, limit: limit === 0 ? 1 : limit,
  };
}
/** role لقواعد الخادم: entry إن كان يضيف شيئاً، وإلا viewer. */
export const roleFor = (p) => (p.kinds.length ? 'entry' : 'viewer');
export const perms = () => (owner() ? OWNER_PERMS : normPerms(ledger()?.perms, role()));
/** وصف الصلاحيات المختارة. */
export function capsText(p) {
  const on = [p.view && 'view', ...p.kinds, p.edit && 'edit', p.reports && 'reports'].filter(Boolean);
  if (on.length === Object.keys(CAPS).length) return 'كل الصلاحيات';
  return on.map((k) => CAPS[k][0]).join(' · ') || 'بلا صلاحيات';
}
