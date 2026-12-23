// التخزين المحلي الدائم: IndexedDB. كل عملية كتابة معاملة (transaction) ذرّية.
//
// المخازن:
//   entries  الحركات: سند استلام (receipt) يدخل الصندوق، وقيد صرف (expense) يخرج منه
//   deleted  سجل دائم للحركات المحذوفة (لا يُمسح)
//   cats     البنود: تعديلات على البنود الجاهزة (الاسم/الإخفاء) والبنود التي يضيفها المالك
//   meta     إعدادات الصندوق المشتركة: الرصيد الافتتاحي واسم الجهة (سجل واحد id = 'box')
//   people   الأشخاص (يُصرف لهم: سلفة / مقابل عمل / سداد مستحقات، وتُتابَع سلفهم)
//   backups  النسخ المحلية · outbox ما ينتظر الرفع إلى السحابة
import { uuid, toMinor, ymd } from './util.js';
import { dbName, can, perms, KINDS, APP } from './account.js';

const NO_PERMISSION = 'ليست لديك صلاحية لهذه العملية في هذا الصندوق.';
const mustManage = () => { if (!can.manage) throw new Error(NO_PERMISSION); };

const DB_VERSION = 2;
export const SYNCED = ['cats', 'entries', 'deleted', 'meta', 'people'];   // ما يُزامَن مع السحابة
let dbPromise;
const listeners = new Set();

/** يُستدعى بعد كل تعديل ناجح. remote=true: تعديل وصل من السحابة. */
export const onChange = (fn) => listeners.add(fn);
const notify = (remote = false) => listeners.forEach((fn) => fn(remote));

/** يغلق قاعدة البيانات (قبل حذفها عند حذف الحساب). */
export async function close() {
  if (!dbPromise) return;
  try { (await dbPromise).close(); } catch { /* */ }
  dbPromise = null;
}

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName(), DB_VERSION);
    req.onupgradeneeded = (ev) => {
      const db = req.result;
      if (ev.oldVersion < 1) {
        for (const s of ['cats', 'entries', 'deleted', 'meta']) db.createObjectStore(s, { keyPath: 'id' });
        db.createObjectStore('backups', { keyPath: 'id' });
        db.createObjectStore('outbox', { keyPath: 'key' });
      }
      if (ev.oldVersion < 2) db.createObjectStore('people', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('قاعدة البيانات مقفلة من نافذة أخرى'));
  });
  return dbPromise;
}

const done = (tx) => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => reject(tx.error || new Error('أُلغيت العملية'));
});
const result = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

async function write(stores, fn, remote = false) {
  const db = await open();
  const tx = db.transaction(remote ? stores : [...new Set([...stores, 'outbox'])], 'readwrite');
  const out = fn(tx);
  await done(tx);
  notify(remote);
  return out;
}

// ---- صندوق الإرسال: مفاتيح السجلات التي تغيّرت وتنتظر الرفع ----
const queue = (tx, col, id) => tx.objectStore('outbox').put({ key: `${col}/${id}`, col, id, v: uuid() });

/** أول n عنصر في الصندوق مع السجل الحالي لكل منها (rec = null يعني أنه حُذف). */
export async function outboxTake(n) {
  const db = await open();
  const items = (await result(db.transaction('outbox').objectStore('outbox').getAll())).slice(0, n);
  const tx = db.transaction(SYNCED);
  const recs = await Promise.all(items.map((it) => result(tx.objectStore(it.col).get(it.id))));
  items.forEach((it, i) => { it.rec = recs[i] ?? null; });
  return items;
}
/** إزالة ما رُفع، إلا إن تغيّر السجل مرة أخرى أثناء الرفع. */
export async function outboxDone(items) {
  const db = await open();
  const tx = db.transaction('outbox', 'readwrite');
  const s = tx.objectStore('outbox');
  for (const it of items) s.get(it.key).onsuccess = (e) => { if (e.target.result?.v === it.v) s.delete(it.key); };
  await done(tx);
}
export async function outboxCount() {
  const db = await open();
  return result(db.transaction('outbox').objectStore('outbox').count());
}

/**
 * دمج تعديلات وصلت من السحابة. السجل الذي له تعديل محلي لم يُرفع بعد يبقى كما هو.
 * removed = سجل حُذف في السحابة. لا تُرسل هذه الكتابة إلى السحابة مرة أخرى.
 */
export async function applyRemote(col, docs) {
  const db = await open();
  const pend = new Set(await result(db.transaction('outbox').objectStore('outbox').getAllKeys()));
  const current = new Map((await result(db.transaction(col).objectStore(col).getAll())).map((r) => [r.id, r]));
  const stable = (o) => JSON.stringify(o, (k, v) => (v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1))) : v));
  const changes = [];
  for (const d of docs) {
    if (pend.has(`${col}/${d.id}`)) continue;
    const { syncAt, removed, ...rec } = d;
    const had = current.get(d.id);
    if (removed) { if (had) changes.push({ id: d.id, del: true }); }
    else if (!had || stable(had) !== stable(rec)) changes.push({ id: d.id, rec });
  }
  if (!changes.length) return false;
  await write([col], (tx) => {
    const s = tx.objectStore(col);
    for (const c of changes) { if (c.del) s.delete(c.id); else s.put(c.rec); }
  }, true);
  return true;
}

// ---- القراءة ----
const all = async (store) => { const db = await open(); return result(db.transaction(store).objectStore(store).getAll()); };
export const allEntries = () => all('entries');
export const allDeleted = () => all('deleted');
export async function getEntry(id) {
  const db = await open();
  return result(db.transaction('entries').objectStore('entries').get(id));
}

// ---- طرق الدفع ----
export const METHODS = { cash: 'نقداً', transfer: 'تحويل بنكي', card: 'شبكة (مدى)' };

// ---- البنود ----
/** البنود الجاهزة: معرّفاتها ثابتة على كل الأجهزة، فلا تتكرر عند المزامنة. */
export const DEFAULT_CATS = [
  ['r-sales', 'receipt', 'إيرادات ومبيعات'],
  ['r-transfer', 'receipt', 'تحويل وارد'],
  ['r-advance', 'receipt', 'سلفة مستردة'],
  ['r-other', 'receipt', 'استلامات أخرى'],
  ['e-salaries', 'expense', 'رواتب وأجور'],
  ['e-rent', 'expense', 'إيجار'],
  ['e-utilities', 'expense', 'كهرباء وماء'],
  ['e-purchases', 'expense', 'مشتريات'],
  ['e-transport', 'expense', 'نقل ومواصلات'],
  ['e-maintenance', 'expense', 'صيانة'],
  ['e-other', 'expense', 'مصروفات أخرى'],
].map(([id, type, name], i) => ({ id, type, name, builtin: true, order: i }));
const DEFAULT_IDS = new Set(DEFAULT_CATS.map((c) => c.id));

/** كل البنود: الجاهزة (بعد تعديلات المالك عليها) ثم المضافة، مرتبة. */
export async function allCats() {
  const stored = new Map((await all('cats')).map((c) => [c.id, c]));
  const list = DEFAULT_CATS.map((d) => ({ ...d, ...(stored.get(d.id) || {}), builtin: true, type: d.type }));
  let i = 100;
  for (const c of stored.values()) if (!DEFAULT_IDS.has(c.id)) list.push({ order: i++, ...c, builtin: false });
  return list.sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || (a.createdAt || 0) - (b.createdAt || 0));
}

/** مفتاح مقارنة الأسماء لمنع التكرار (يتجاهل المسافات والتشكيل، ويوحّد أ/إ/آ وى/ي وة/ه). */
export const nameKey = (s) => String(s ?? '').normalize('NFKC').toLowerCase()
  .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
  .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
  .replace(/\s+/g, ' ').trim();

/** مفتاح البحث: مثل nameKey، ويتجاهل الهمزة أينما كانت (ؤ ئ ء) ويوحّد الأرقام ٠-٩ مع 0-9. */
export const searchKey = (s) => nameKey(String(s ?? '').replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 0x0660))
  .replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/ء/g, '');

/** إضافة بند جديد أو إعادة تسميته. */
export async function saveCat({ id, name, type }) {
  mustManage();
  name = String(name || '').replace(/\s+/g, ' ').trim();
  if (!name) throw new Error('اكتب اسم البند.');
  if (name.length > 60) throw new Error('اسم البند طويل جداً.');
  const cats = await allCats();
  const cur = id ? cats.find((c) => c.id === id) : null;
  if (id && !cur) throw new Error('البند غير موجود.');
  type = cur?.type || type;
  if (!(type in KINDS)) throw new Error('نوع البند غير معروف.');
  const dup = cats.find((c) => c.id !== id && c.type === type && nameKey(c.name) === nameKey(name));
  if (dup) throw new Error(`يوجد بند بنفس الاسم: «${dup.name}».`);
  const now = Date.now();
  const cid = id || uuid();
  await write(['cats'], (tx) => {
    const { builtin, ...rest } = cur || {};
    tx.objectStore('cats').put({ ...rest, id: cid, type, name, hidden: !!cur?.hidden, createdAt: cur?.createdAt || now, updatedAt: now });
    queue(tx, 'cats', cid);
  });
  return cid;
}
/** إخفاء البند من قوائم الإدخال (تبقى حركاته القديمة كما هي)، أو إظهاره. */
export async function setCatHidden(id, hidden) {
  mustManage();
  const cur = (await allCats()).find((c) => c.id === id);
  if (!cur) return;
  const { builtin, ...rest } = cur;
  await write(['cats'], (tx) => { tx.objectStore('cats').put({ ...rest, hidden: !!hidden, createdAt: cur.createdAt || Date.now(), updatedAt: Date.now() }); queue(tx, 'cats', id); });
}
/** ترتيب بنود نوع واحد: ids بالترتيب الجديد. يُكتب ما تغيّر موضعه فقط، والبند الجديد يأتي في آخر القائمة. */
export async function setCatOrder(type, ids) {
  mustManage();
  const cats = new Map((await allCats()).filter((c) => c.type === type).map((c) => [c.id, c]));
  const changed = ids.filter((id) => cats.has(id)).map((id, order) => ({ ...cats.get(id), was: cats.get(id).order, order })).filter((c) => c.was !== c.order);
  if (!changed.length) return;
  const now = Date.now();
  await write(['cats'], (tx) => {
    for (const { builtin, was, ...c } of changed) {
      tx.objectStore('cats').put({ ...c, hidden: !!c.hidden, createdAt: c.createdAt || now, updatedAt: now });
      queue(tx, 'cats', c.id);
    }
  });
}
/** حذف بند مضاف لم تُسجَّل عليه أي حركة. */
export async function deleteCat(id) {
  mustManage();
  if (DEFAULT_IDS.has(id)) throw new Error('البنود الجاهزة لا تُحذف، ويمكن إخفاؤها.');
  const used = [...await allEntries(), ...await allDeleted()].some((e) => e.catId === id);
  if (used) throw new Error('على هذا البند حركات مسجلة، فلا يمكن حذفه. يمكنك إخفاؤه.');
  await write(['cats'], (tx) => { tx.objectStore('cats').delete(id); queue(tx, 'cats', id); });
}

// ---- الأشخاص ----
/** نوع الصرف لشخص، ونوع الاستلام منه (repay = سداد سلفة). */
export const PURPOSES = { advance: 'سلفة', work: 'مقابل عمل', dues: 'سداد مستحقات' };
export const RECEIPT_PURPOSES = { repay: 'سداد سلفة', other: 'استلام عادي' };
export const allPeople = async () => (await all('people')).sort((a, b) => a.name.localeCompare(b.name, 'ar'));

/** إضافة شخص أو تعديل بياناته (للمالك). */
export async function savePerson({ id, name, phone = '', note = '' }) {
  mustManage();
  name = String(name || '').replace(/\s+/g, ' ').trim();
  if (!name) throw new Error('اكتب اسم الشخص.');
  if (name.length > 80) throw new Error('الاسم طويل جداً.');
  const people = await allPeople();
  const cur = id ? people.find((p) => p.id === id) : null;
  if (id && !cur) throw new Error('الشخص غير موجود.');
  const dup = people.find((p) => p.id !== id && nameKey(p.name) === nameKey(name));
  if (dup) throw new Error(`يوجد شخص بنفس الاسم: «${dup.name}».`);
  const now = Date.now(), pid = id || uuid();
  await write(['people'], (tx) => {
    tx.objectStore('people').put({ ...(cur || {}), id: pid, name, phone: String(phone || '').trim().slice(0, 30),
      note: String(note || '').trim().slice(0, 200), createdAt: cur?.createdAt || now, updatedAt: now });
    queue(tx, 'people', pid);
  });
  return pid;
}
/** حذف شخص لم تُسجَّل له أي حركة. */
export async function deletePerson(id) {
  mustManage();
  const used = [...await allEntries(), ...await allDeleted()].some((e) => e.personId === id);
  if (used) throw new Error('لهذا الشخص حركات مسجلة، فلا يمكن حذفه.');
  await write(['people'], (tx) => { tx.objectStore('people').delete(id); queue(tx, 'people', id); });
}

// ---- إعدادات الصندوق (الرصيد الافتتاحي واسم الجهة) ----
export async function getMeta() {
  const db = await open();
  const m = await result(db.transaction('meta').objectStore('meta').get('box'));
  return { opening: 0, openingDate: '', org: '', ...(m || {}) };
}
export async function saveMeta(patch) {
  mustManage();
  const cur = await getMeta();
  const next = { ...cur, ...patch, id: 'box', updatedAt: Date.now() };
  if (!Number.isInteger(next.opening)) throw new Error('الرصيد الافتتاحي غير صحيح.');
  next.org = String(next.org || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  await write(['meta'], (tx) => { tx.objectStore('meta').put(next); queue(tx, 'meta', 'box'); });
}

// ---- الحركات ----
/** الحد اليومي لكل نوع للمستخدم (Infinity = مفتوح). */
export const dailyLimit = () => (perms().limit < 0 ? Infinity : perms().limit);

// ---- الرقم التسلسلي: تسلسل مستقل لكل نوع (سندات الاستلام / قيود الصرف)، والمحذوف يحتفظ برقمه ----
async function maxNo(kind) {
  const [entries, deleted] = await Promise.all([allEntries(), allDeleted()]);
  return [...entries, ...deleted].filter((e) => e.kind === kind).reduce((m, e) => Math.max(m, Number(e.no) || 0), 0);
}
/**
 * للمالك: يصلح الرقم المكرر (حركتان سُجّلتا على جهازين في نفس الوقت) أو المفقود:
 * يبقى الأقدم، ويأخذ الآخر رقماً جديداً.
 */
export async function ensureNumbers() {
  if (!can.manage) return false;
  const [entries, deleted] = await Promise.all([allEntries(), allDeleted()]);
  const fix = [];
  for (const kind of Object.keys(KINDS)) {
    const list = [...entries.map((r) => ['entries', r]), ...deleted.map((r) => ['deleted', r])]
      .filter(([, r]) => r.kind === kind)
      .sort(([, a], [, b]) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
    let max = list.reduce((m, [, r]) => Math.max(m, Number(r.no) || 0), 0);
    const seen = new Set();
    for (const [col, r] of list) {
      const n = Number(r.no) || 0;
      if (n > 0 && !seen.has(n)) { seen.add(n); continue; }
      fix.push([col, { ...r, no: ++max }]);
    }
  }
  if (!fix.length) return false;
  await write(['entries', 'deleted'], (tx) => {
    for (const [col, r] of fix) { tx.objectStore(col).put(r); queue(tx, col, r.id); }
  });
  return true;
}

/** يتحقق من حقول الحركة ويعيدها جاهزة للحفظ (المبلغ بالهللات). */
async function cleanFields(kind, { amount, catId, party = '', personId = '', purpose = '', method = 'cash', note = '' }) {
  if (!(Number(amount) > 0)) throw new Error('المبلغ يجب أن يكون أكبر من صفر.');
  const cat = (await allCats()).find((c) => c.id === catId);
  if (!cat || cat.type !== kind) throw new Error('اختر البند.');
  if (!(method in METHODS)) method = 'cash';
  if (personId) {
    const person = (await allPeople()).find((p) => p.id === personId);
    if (!person) throw new Error('الشخص غير موجود في القائمة.');
    party = person.name;
    if (kind === 'expense' && !(purpose in PURPOSES)) throw new Error('اختر نوع الصرف: سلفة أو مقابل عمل أو سداد مستحقات.');
    if (kind === 'receipt' && !(purpose in RECEIPT_PURPOSES)) purpose = 'other';
  }
  return { amount: toMinor(amount), catId, party: String(party).trim().slice(0, 120), ...(personId ? { personId, purpose } : {}), method, note: String(note).trim() };
}

/** حركة جديدة (ترفض تجاوز الحد اليومي). */
export async function addEntry({ kind, date, by = '', ...fields }) {
  if (!(kind in KINDS)) throw new Error('نوع الإدخال غير معروف.');
  if (!can.addKind(kind)) throw new Error(NO_PERMISSION);
  if (date !== ymd(new Date())) throw new Error('تاريخ الحركة هو تاريخ اليوم دائماً.');
  const rec = await cleanFields(kind, fields);
  const limit = dailyLimit();
  if (Number.isFinite(limit)) {
    const mine = (await allEntries()).filter((e) => e.date === date && e.kind === kind && (!by || e.by === by)).length;
    if (mine >= limit) throw new Error(`لا يمكن إضافة أكثر من ${limit} ${kind === 'receipt' ? 'سندات' : 'قيود صرف'} في اليوم.`);
  }
  const no = (await maxNo(kind)) + 1;
  await write(['entries'], (tx) => {
    const now = Date.now();
    const id = uuid();
    tx.objectStore('entries').add({ id, no, kind, date, ...rec, createdAt: now, updatedAt: now, ...(by ? { by } : {}) });
    queue(tx, 'entries', id);
  });
  return no;
}

/** الحقول التي يغيّرها التعديل. الرقم والنوع والتاريخ والوقت ومن سجّلها لا تتغير أبداً. */
export const EDITABLE = ['amount', 'catId', 'party', 'personId', 'purpose', 'method', 'note', 'updatedAt', 'edits'];

/** تعديل حركة. كل تعديل يُضاف إلى edits: [{at, by, changes: [{f: الحقل، a: كان، b: أصبح}]}]. */
export async function editEntry(id, { by = '', ...fields }) {
  const old = await getEntry(id);
  if (!old) throw new Error('هذه الحركة لم تعد موجودة.');
  if (!can.editEntry(old)) throw new Error(NO_PERMISSION);
  const rec = await cleanFields(old.kind, fields);
  const cats = new Map((await allCats()).map((c) => [c.id, c.name]));
  const purposes = { ...PURPOSES, ...RECEIPT_PURPOSES };
  const show = (e) => [['المبلغ', money2(e.amount)], ['البند', cats.get(e.catId) || '—'], [old.kind === 'expense' ? 'صُرف إلى' : 'استلمنا من', e.party || '—'],
    [old.kind === 'expense' ? 'نوع الصرف' : 'نوع الاستلام', purposes[e.purpose] || '—'], ['طريقة الدفع', METHODS[e.method] || METHODS.cash], ['ملاحظات', e.note || '—']];
  const was = show(old);
  const changes = show(rec).map(([f, b], i) => ({ f, a: was[i][1], b })).filter((c) => c.a !== c.b);
  if (!changes.length) throw new Error('لم تغيّر شيئاً.');
  const { personId, purpose, ...base } = old;   // يُحذف الربط القديم، ويضيفه rec إن بقي
  const now = Date.now();
  await write(['entries'], (tx) => {
    tx.objectStore('entries').put({ ...base, ...rec, updatedAt: now, edits: [...(old.edits || []), { at: now, by, changes }] });
    queue(tx, 'entries', id);
  });
}

/** حذف نهائي: لا يمكن استعادة الحركة، ويبقى أثرها في سجل الحذف. */
export async function deleteEntry(entry) {
  mustManage();
  const catName = (await allCats()).find((c) => c.id === entry.catId)?.name || '';
  return write(['entries', 'deleted'], (tx) => {
    tx.objectStore('deleted').put({ ...entry, catName, deletedAt: Date.now() });
    tx.objectStore('entries').delete(entry.id);
    queue(tx, 'deleted', entry.id);
    queue(tx, 'entries', entry.id);   // يُرفع كحركة محذوفة
  });
}

// ---- اللقطة (النسخة الاحتياطية) ----
export const SNAP_APP = 'abusaad-box';
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const money2 = (minor) => (minor / 100).toFixed(2).replace(/\.?0+$/, '') || '0';
const parseMs = (s, d = Date.now()) => Date.parse(s) || d;

const entryOut = (e) => ({
  id: e.id, ...(e.no ? { no: e.no } : {}), kind: e.kind, date: e.date, amount: money2(e.amount), catId: e.catId,
  party: e.party || '', ...(e.personId ? { personId: e.personId, purpose: e.purpose || '' } : {}),
  method: e.method || 'cash', note: e.note || '', ...(e.by ? { by: e.by } : {}),
  ...(e.edits?.length ? { edits: e.edits } : {}), createdAt: iso(e.createdAt), updatedAt: iso(e.updatedAt || e.createdAt),
});
const entryIn = (e) => ({
  id: String(e.id).toLowerCase(), ...(e.no ? { no: Number(e.no) } : {}), kind: e.kind === 'expense' ? 'expense' : 'receipt',
  date: /^\d{4}-\d{2}-\d{2}$/.test(e.date) ? e.date : ymd(new Date(Date.parse(e.date))),
  amount: toMinor(Number(e.amount) || 0), catId: String(e.catId || ''), party: e.party ?? '',
  ...(e.personId ? { personId: String(e.personId), purpose: String(e.purpose || '') } : {}), method: e.method in METHODS ? e.method : 'cash',
  note: e.note ?? '', ...(e.by ? { by: e.by } : {}), ...(Array.isArray(e.edits) && e.edits.length ? { edits: e.edits } : {}), createdAt: parseMs(e.createdAt), updatedAt: parseMs(e.updatedAt, parseMs(e.createdAt)),
});

const personOut = (p) => ({ id: p.id, name: p.name, phone: p.phone || '', note: p.note || '',
  createdAt: iso(p.createdAt || Date.now()), updatedAt: iso(p.updatedAt || p.createdAt || Date.now()) });
const personIn = (p) => ({ id: String(p.id), name: String(p.name ?? '').trim() || '—', phone: p.phone || '', note: p.note || '',
  createdAt: parseMs(p.createdAt), updatedAt: parseMs(p.updatedAt) });

export async function makeSnapshot() {
  const [entries, deleted, cats, meta, people] = await Promise.all([allEntries(), allDeleted(), all('cats'), getMeta(), allPeople()]);
  return {
    app: SNAP_APP,
    schemaVersion: 1,
    createdAt: iso(Date.now()),
    deviceID: deviceId(),
    appVersion: 'web-1.0',
    meta: { opening: money2(meta.opening), openingDate: meta.openingDate || '', org: meta.org || '' },
    categories: cats.map((c) => ({ id: c.id, type: c.type, name: c.name, hidden: !!c.hidden, ...(c.order != null ? { order: c.order } : {}),
      createdAt: iso(c.createdAt || Date.now()), updatedAt: iso(c.updatedAt || Date.now()) })).sort((a, b) => a.id.localeCompare(b.id)),
    people: people.map(personOut).sort((a, b) => a.id.localeCompare(b.id)),
    entries: entries.sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt).map(entryOut),
    deletedEntries: deleted.sort((a, b) => a.deletedAt - b.deletedAt).map((d) => ({ ...entryOut(d), catName: d.catName || '', deletedAt: iso(d.deletedAt) })),
  };
}

/** بصمة المحتوى فقط (بلا وقت الإنشاء) لاكتشاف التغيّر الحقيقي. */
export function contentOf(s) {
  const byId = (a, b) => a.id.localeCompare(b.id);
  return JSON.stringify({ meta: s.meta, cats: [...s.categories].sort(byId), people: [...(s.people || [])].sort(byId), entries: [...s.entries].sort(byId), deleted: [...(s.deletedEntries || [])].sort(byId) });
}
/** هل البيانات فارغة (لا حركات ولا بنود معدّلة ولا رصيد)؟ */
export const isEmptySnapshot = (s) => !s.entries.length && !s.categories.length && !(s.people || []).length && !(s.deletedEntries || []).length && Number(s.meta?.opening || 0) === 0;

export function validateSnapshot(s) {
  if (s && Array.isArray(s.clients)) throw new Error('هذا الملف نسخة من تطبيق ANAS، وليس من تطبيق SAAD.');
  if (!s || typeof s !== 'object' || s.app !== SNAP_APP || !Array.isArray(s.entries)) throw new Error('ملف النسخة الاحتياطية تالف أو غير مقروء.');
  if (s.schemaVersion > 1) throw new Error('هذه النسخة أُنشئت بإصدار أحدث من التطبيق.');
  return s;
}

const catIn = (c) => ({ id: String(c.id), type: c.type === 'expense' ? 'expense' : 'receipt', name: String(c.name ?? '').trim() || '—', hidden: !!c.hidden,
  ...(c.order != null ? { order: Number(c.order) } : {}), createdAt: parseMs(c.createdAt), updatedAt: parseMs(c.updatedAt) });
const metaIn = (m) => ({ id: 'box', opening: toMinor(Number(m?.opening) || 0), openingDate: m?.openingDate || '', org: m?.org || '', updatedAt: Date.now() });

/** ملخص الحركات المضافة لكل نوع (لتقرير الاستعادة والإرسال). */
function summaryRows(entries) {
  return Object.entries(KINDS).map(([kind, name]) => {
    const es = entries.filter((e) => e.kind === kind);
    const nos = es.map((e) => e.no).filter(Boolean);
    return { kind, name: kind === 'receipt' ? 'سندات الاستلام' : 'قيود الصرف', n: es.length, amount: es.reduce((s, e) => s + e.amount, 0),
      ...(nos.length ? { from: Math.min(...nos), to: Math.max(...nos) } : {}) };
  });
}

/**
 * استبدال كل البيانات بمحتوى النسخة في معاملة واحدة: إما أن تنجح كلها أو لا يتغير شيء.
 * سجل الحذف يُدمج ولا يُستبدل، والحركة المحذوفة لا تعود حتى لو كانت في نسخة أقدم.
 */
export async function restoreSnapshot(snapshot) {
  mustManage();
  validateSnapshot(snapshot);
  const deletedIds = new Set((await allDeleted()).map((d) => d.id));
  const [oldEntries, oldCats, oldPeople] = await Promise.all([allEntries(), all('cats'), allPeople()]);
  return write(['cats', 'entries', 'deleted', 'meta', 'people'], (tx) => {
    const es = tx.objectStore('entries'), cs = tx.objectStore('cats'), ds = tx.objectStore('deleted'), ps = tx.objectStore('people');
    for (const p of oldPeople) queue(tx, 'people', p.id);
    // المزامنة: كل ما كان قبل الاستعادة وكل ما بعدها يُرفع (الغائب يُرفع كمحذوف).
    for (const e of oldEntries) queue(tx, 'entries', e.id);
    for (const c of oldCats) queue(tx, 'cats', c.id);
    for (const d of snapshot.deletedEntries ?? []) {
      const rec = { ...entryIn(d), catName: d.catName || '', deletedAt: parseMs(d.deletedAt) };
      deletedIds.add(rec.id);
      ds.put(rec); queue(tx, 'deleted', rec.id);
    }
    es.clear(); cs.clear(); ps.clear();
    for (const c of snapshot.categories ?? []) { const r = catIn(c); cs.put(r); queue(tx, 'cats', r.id); }
    for (const p of snapshot.people ?? []) { const r = personIn(p); ps.put(r); queue(tx, 'people', r.id); }
    for (const e of snapshot.entries) {
      const r = entryIn(e);
      if (deletedIds.has(r.id)) continue;
      es.put(r); queue(tx, 'entries', r.id);
    }
    tx.objectStore('meta').put(metaIn(snapshot.meta)); queue(tx, 'meta', 'box');
  });
}

/**
 * دمج نسخة مع البيانات الحالية دون حذف أي شيء: يُضاف الجديد فقط.
 * البند نفسه (بنفس المعرّف، أو نفس الاسم والنوع) لا يتكرر. الحركة المكررة تُتجاوز، والمحذوفة سابقاً لا تعود.
 * الرصيد الافتتاحي الحالي يبقى كما هو. الحركات المضافة تأخذ أرقاماً جديدة بعد آخر رقم لديك.
 */
export async function mergeSnapshot(snapshot) {
  mustManage();
  validateSnapshot(snapshot);
  const [entries, deleted, cats, people] = await Promise.all([allEntries(), allDeleted(), allCats(), allPeople()]);
  const pById = new Map(people.map((p) => [p.id, p])), pByName = new Map(people.map((p) => [nameKey(p.name), p]));
  const pMap = new Map(), newPeople = [];
  for (const raw of snapshot.people ?? []) {
    const p = personIn(raw);
    const hit = pById.get(p.id) || pByName.get(nameKey(p.name));
    if (hit) { pMap.set(p.id, hit.id); continue; }
    newPeople.push(p); pById.set(p.id, p); pByName.set(nameKey(p.name), p); pMap.set(p.id, p.id);
  }
  const catById = new Map(cats.map((c) => [c.id, c]));
  const catByName = new Map(cats.map((c) => [`${c.type}|${nameKey(c.name)}`, c]));
  const catMap = new Map(), newCats = [];
  for (const raw of snapshot.categories ?? []) {
    const c = catIn(raw);
    const hit = catById.get(c.id) || catByName.get(`${c.type}|${nameKey(c.name)}`);
    if (hit) { catMap.set(c.id, hit.id); continue; }
    newCats.push(c); catById.set(c.id, c); catByName.set(`${c.type}|${nameKey(c.name)}`, c); catMap.set(c.id, c.id);
  }
  const entryIds = new Set(entries.map((e) => e.id)), deletedIds = new Set(deleted.map((d) => d.id));
  const sig = (e) => [e.kind, e.date, e.amount, e.catId, e.party || '', e.note || '', e.createdAt].join('|');
  const sigs = new Set(entries.map(sig));
  const fresh = [];
  let skipped = 0;
  for (const raw of snapshot.entries) {
    const e = entryIn(raw);
    e.catId = catMap.get(e.catId) || e.catId;
    if (e.personId) e.personId = pMap.get(e.personId) || e.personId;
    if (entryIds.has(e.id) || deletedIds.has(e.id) || sigs.has(sig(e))) { skipped++; continue; }
    entryIds.add(e.id); sigs.add(sig(e)); fresh.push(e);
  }
  fresh.sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
  for (const kind of Object.keys(KINDS)) {
    let max = await maxNo(kind);
    for (const e of fresh) if (e.kind === kind) e.no = ++max;
  }
  if (newCats.length || fresh.length || newPeople.length) {
    await write(['cats', 'entries', 'people'], (tx) => {
      for (const p of newPeople) { tx.objectStore('people').put(p); queue(tx, 'people', p.id); }
      for (const c of newCats) { tx.objectStore('cats').put(c); queue(tx, 'cats', c.id); }
      for (const e of fresh) { tx.objectStore('entries').put(e); queue(tx, 'entries', e.id); }
    });
  }
  return { entries: fresh.length, cats: newCats.length, skipped, rows: summaryRows(fresh) };
}

/** ملخص نسخة (لتقرير الاستبدال). */
export function snapshotSummary(snapshot) {
  const es = (snapshot.entries || []).map(entryIn);
  return { entries: es.length, cats: (snapshot.categories || []).length, skipped: 0, rows: summaryRows(es) };
}

// ---- النسخ المحلية (داخل IndexedDB): نسخة لكل ساعة، آخر 72 ----
export async function saveLocalBackup(json, tag = '') {
  const d = new Date();
  const id = tag
    ? `${ymd(d)}_${String(d.getHours()).padStart(2, '0')}-${String(d.getMinutes()).padStart(2, '0')}-${tag}`
    : `${ymd(d)}_${String(d.getHours()).padStart(2, '0')}`;
  const db = await open();
  const tx = db.transaction('backups', 'readwrite');
  const store = tx.objectStore('backups');
  store.put({ id, createdAt: Date.now(), size: json.length, data: json, tag });
  store.put({ id: 'latest', createdAt: Date.now(), size: json.length, data: json, tag: 'latest' });
  await done(tx);
  await pruneLocal(72);
}

export async function latestLocalBackup() {
  const db = await open();
  return result(db.transaction('backups').objectStore('backups').get('latest'));
}

export async function listLocalBackups() {
  const list = await all('backups');
  return list.filter((b) => b.id !== 'latest').sort((a, b) => b.createdAt - a.createdAt);
}

async function pruneLocal(limit) {
  const list = await listLocalBackups();
  if (list.length <= limit) return;
  const db = await open();
  const tx = db.transaction('backups', 'readwrite');
  for (const b of list.slice(limit)) tx.objectStore('backups').delete(b.id);
  await done(tx);
}

function deviceId() {
  let id = localStorage.getItem(APP + 'deviceId');
  if (!id) { id = uuid(); localStorage.setItem(APP + 'deviceId', id); }
  return id;
}
