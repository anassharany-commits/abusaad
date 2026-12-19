// محرك التقارير: المقبوضات والمصروفات والصافي لفترة (التواريخ نصوص YYYY-MM-DD تُقارن معجمياً).
import { ymd, startOfWeek, startOfMonth, addDays, addMonths, parseYmd, settings } from './util.js';

export function periodStart(period, date = new Date()) {
  return period === 'week' ? startOfWeek(date) : startOfMonth(date);
}
export function periodEnd(period, start) {
  return period === 'week' ? addDays(start, 7) : addMonths(start, 1);
}
export function currentRange(period) {
  const s = periodStart(period);
  return { from: ymd(s), to: ymd(periodEnd(period, s)) };
}

/** ملخص الفترة [from, to): المقبوضات والمصروفات والصافي وعدد الحركات. to = null: حتى النهاية. */
export function summarize(entries, from, to) {
  const s = { from, to, inc: 0, exp: 0, net: 0, count: 0, nIn: 0, nOut: 0 };
  for (const e of entries) {
    if (e.date < from || (to && e.date >= to)) continue;
    s.count++;
    if (e.kind === 'expense') { s.exp += e.amount; s.nOut++; } else { s.inc += e.amount; s.nIn++; }
  }
  s.net = s.inc - s.exp;
  return s;
}

/** رصيد الصندوق: الرصيد الافتتاحي + كل المقبوضات − كل المصروفات (حتى تاريخ before، غير شامل). */
export function balance(entries, opening = 0, before = null) {
  let b = opening;
  for (const e of entries) {
    if (before && e.date >= before) continue;
    b += e.kind === 'expense' ? -e.amount : e.amount;
  }
  return b;
}

/** المجاميع حسب البند لنوع واحد في الفترة، من الأكبر للأصغر. */
export function byCategory(entries, kind, catsById, from, to) {
  const m = new Map();
  for (const e of entries) {
    if (e.kind !== kind || e.date < from || e.date >= to) continue;
    const t = m.get(e.catId) || { id: e.catId, name: catsById.get(e.catId)?.name ?? '—', amount: 0, count: 0 };
    t.amount += e.amount; t.count++;
    m.set(e.catId, t);
  }
  return [...m.values()].sort((a, b) => b.amount - a.amount);
}

export function label(s, period, short = false) {
  const loc = `ar-u-ca-gregory-nu-${settings.digits}`;
  const start = parseYmd(s.from);
  if (period === 'day') return start.toLocaleDateString(loc, short ? { day: 'numeric', month: 'short' } : { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  if (period === 'month') return start.toLocaleDateString(loc, short ? { month: 'short' } : { month: 'long', year: 'numeric' });
  const last = addDays(parseYmd(s.to), -1);
  const o = { day: 'numeric', month: 'short' };
  return short ? start.toLocaleDateString(loc, o) : `${start.toLocaleDateString(loc, o)} – ${last.toLocaleDateString(loc, o)}`;
}

/** CSV مع BOM ليفتحه Excel بالعربية بشكل صحيح: الملخص، ثم كشف الحركات، ثم المحذوفات. */
export function csv({ title, period, opening, closing, sum, moves, deleted, catName, methodName, purposeName = () => '', scoped = null }) {
  const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const m2 = (minor) => (minor / 100).toFixed(2);
  // التقرير المحدد (نوع أو بند أو المديونيات): مجموع تراكمي بدل رصيد الصندوق.
  const head = scoped
    ? (scoped.debts
      ? [['سلف صُرفت', m2(scoped.sum.exp)], ['سُدّد من السلف', m2(scoped.sum.inc)], ['صافي مديونية الفترة', m2(scoped.sum.exp - scoped.sum.inc)]]
      : [['الإجمالي', m2(scoped.sum.inc + scoped.sum.exp)], ['عدد الحركات', scoped.sum.count]])
    : [['رصيد أول الفترة', m2(opening)], ['إجمالي المقبوضات', m2(sum.inc)], ['إجمالي المصروفات', m2(sum.exp)],
      ['صافي الفترة', m2(sum.net)], ['رصيد آخر الفترة', m2(closing)]];
  const rows = [[title], [period], [], ...head, [],
    ['النوع', 'الرقم', 'التاريخ', 'البند', 'الطرف', 'نوع الصرف/الاستلام', 'طريقة الدفع', 'وارد', 'منصرف',
      scoped ? (scoped.debts ? 'صافي المديونية' : 'المجموع التراكمي') : 'الرصيد', 'ملاحظات']];
  let bal = scoped ? 0 : opening;
  for (const e of moves) {
    const isIn = e.kind !== 'expense';
    bal += scoped && !scoped.debts ? e.amount : scoped?.debts ? (isIn ? -e.amount : e.amount) : isIn ? e.amount : -e.amount;
    rows.push([isIn ? 'سند استلام' : 'قيد صرف', e.no || '', e.date, catName(e), e.party || '', purposeName(e), methodName(e),
      isIn ? m2(e.amount) : '', isIn ? '' : m2(e.amount), m2(bal), e.note || '']);
  }
  if (deleted.length) {
    rows.push([], ['حركات محذوفة (غير محسوبة في الإجماليات)'], ['النوع', 'الرقم', 'التاريخ', 'البند', 'المبلغ', 'ملاحظات', 'وقت الحذف']);
    for (const d of deleted) {
      rows.push([d.kind === 'expense' ? 'قيد صرف' : 'سند استلام', d.no || '', d.date, catName(d), m2(d.amount), d.note || '', new Date(d.deletedAt).toLocaleString('en-GB')]);
    }
  }
  return '﻿' + rows.map((r) => r.map(q).join(',')).join('\r\n');
}

/**
 * متابعة الأشخاص: لكل شخص مجموع ما صُرف له (سلفة / مقابل عمل / سداد مستحقات)،
 * وما سدّده من السلف، والمتبقي عليه (outstanding = السلف − المسدد).
 */
export function peopleLedger(entries, people) {
  const blank = (person) => ({ person, advance: 0, repaid: 0, work: 0, dues: 0, received: 0, count: 0, last: 0 });
  const map = new Map(people.map((p) => [p.id, blank(p)]));
  for (const e of entries) {
    if (!e.personId) continue;
    if (!map.has(e.personId)) map.set(e.personId, blank({ id: e.personId, name: e.party || '—' }));
    const r = map.get(e.personId);
    r.count++; r.last = Math.max(r.last, e.createdAt || 0);
    if (e.kind === 'expense') { if (e.purpose in { advance: 1, work: 1, dues: 1 }) r[e.purpose] += e.amount; }
    else if (e.purpose === 'repay') r.repaid += e.amount;
    else r.received += e.amount;
  }
  return [...map.values()].map((r) => ({ ...r, outstanding: r.advance - r.repaid }));
}
