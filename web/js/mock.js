// بيانات تجريبية لمعاينة صفحة التقارير (وُلّدت بأداة Gemini). أسماء ومبالغ وهمية.
// تبقى في الذاكرة فقط: لا تُحفظ في قاعدة البيانات ولا تُزامَن ولا تدخل في النسخ الاحتياطي.
import { ymd, addDays, toMinor } from './util.js';

// [النوع، قبل كم يوم، الوقت، المبلغ بالريال، البند، الطرف، نوع الصرف/الاستلام، طريقة الدفع، ملاحظة]
const ROWS = [
  ['receipt', 75, '16:00', 18000, 'r-sales', 'شركة المقاولات الكبرى', '', 'transfer', 'دفعة ختامية للمرحلة'],
  ['receipt', 74, '14:20', 4500, 'r-transfer', 'الحساب البنكي', '', 'transfer', 'تحويل بنكي'],
  ['expense', 72, '09:00', 2200, 'e-transport', '', '', 'cash', 'شحن وتنزيل مواد'],
  ['receipt', 70, '09:40', 9000, 'r-sales', 'شركة النخبة للمقاولات', '', 'transfer', 'تسوية حساب'],
  ['expense', 68, '13:30', 3100, 'e-salaries', '', '', 'transfer', 'رواتب سابقة'],
  ['receipt', 65, '13:00', 12500, 'r-sales', 'مؤسسة اليمامة', '', 'transfer', 'دفعة أولية'],
  ['receipt', 62, '11:30', 3200, 'r-other', '', '', 'cash', 'إيرادات متنوعة'],
  ['expense', 60, '12:15', 4900, 'e-purchases', 'مصنع الأخشاب الحديثة', '', 'transfer', 'شراء أخشاب بناء'],
  ['receipt', 58, '15:00', 14000, 'r-sales', 'شركة العقارية الكبرى', '', 'transfer', 'دفعة مشروع العمائر'],
  ['expense', 55, '10:45', 2800, 'e-rent', 'مكتب العقار', '', 'transfer', 'إيجار السكن المكتبي'],
  ['receipt', 52, '10:20', 5000, 'r-transfer', 'الحساب البنكي', '', 'transfer', 'تمويل تشغيلي'],
  ['expense', 50, '14:00', 1500, 'e-maintenance', '', '', 'cash', 'صيانة دورية للسيارة'],
  ['receipt', 46, '12:50', 7500, 'r-sales', 'مؤسسة الروضة التجارية', '', 'transfer', 'دفعة تعاقد'],
  ['expense', 45, '09:30', 3000, 'e-other', 'أبو فهد', 'advance', 'cash', 'سلفة مقدمة'],
  ['expense', 42, '15:10', 6200, 'e-purchases', 'شركة الأفق للكهرباء', '', 'transfer', 'توريد كابلات كهربائية'],
  ['receipt', 40, '09:15', 16000, 'r-sales', 'شركة المدار للمقاولات', '', 'transfer', 'مستخلص مقدم'],
  ['expense', 38, '11:00', 3800, 'e-salaries', '', '', 'transfer', 'مستحقات عمال'],
  ['expense', 35, '13:00', 2500, 'e-other', 'محمد العتيبي', 'advance', 'cash', 'سلفة طارئة'],
  ['receipt', 35, '14:40', 6000, 'r-other', '', '', 'cash', 'إيراد بيع مخلفات بناء'],
  ['expense', 32, '10:15', 1200, 'e-transport', '', '', 'cash', 'نقليات ومحروقات'],
  ['receipt', 30, '11:00', 13500, 'r-sales', 'مؤسسة الأفق', '', 'transfer', 'دفعة أعمال كهرباء'],
  ['expense', 28, '14:50', 4100, 'e-purchases', 'مؤسسة الرمال للمقاولات', '', 'transfer', 'دفعة مواد بناء'],
  ['receipt', 27, '13:15', 4000, 'r-transfer', 'الحساب البنكي', '', 'transfer', 'تحويل من الحساب الرئيسي'],
  ['expense', 21, '09:15', 2000, 'e-other', 'خالد الشمري', 'advance', 'cash', 'سلفة شخصية'],
  ['receipt', 21, '10:30', 11000, 'r-sales', 'شركة النخبة للمقاولات', '', 'transfer', 'مستخلص رقم 2'],
  ['expense', 21, '12:30', 3400, 'e-salaries', '', '', 'transfer', 'رواتب شهرية'],
  ['expense', 19, '11:40', 1500, 'e-other', 'سعد القحطاني', 'advance', 'cash', 'سلفة عاجلة'],
  ['receipt', 19, '16:30', 9500, 'r-sales', 'مؤسسة اليمامة', '', 'transfer', 'دفعة أعمال عظم'],
  ['expense', 18, '16:00', 950, 'e-utilities', '', '', 'cash', 'فاتورة مياه'],
  ['expense', 16, '10:00', 5500, 'e-purchases', 'مؤسسة النور للحديد', '', 'transfer', 'شراء حديد 14مم'],
  ['receipt', 15, '12:00', 1000, 'r-advance', 'أبو فهد', 'repay', 'cash', 'تسديد سلفة'],
  ['expense', 14, '14:20', 1500, 'e-maintenance', 'خالد الشمري', 'work', 'cash', 'إصلاح عطل بالرافعة'],
  ['expense', 12, '09:00', 2200, 'e-transport', '', '', 'transfer', 'ديزل سيارات النقل'],
  ['receipt', 10, '09:45', 1500, 'r-advance', 'محمد العتيبي', 'repay', 'cash', 'سداد سلفة سابقة'],
  ['expense', 10, '13:10', 1000, 'e-other', 'عبدالله الدوسري', 'advance', 'cash', 'سلفة مؤقتة'],
  ['expense', 8, '11:30', 4500, 'e-purchases', 'مصنع الأخشاب الحديثة', '', 'transfer', 'أخشاب نجارة'],
  ['receipt', 8, '14:10', 12000, 'r-sales', 'شركة العقارية الكبرى', '', 'transfer', 'دفعة استحقاق أعمال'],
  ['expense', 6, '08:45', 3200, 'e-salaries', 'سعد القحطاني', 'dues', 'transfer', 'رواتب فنيين'],
  ['expense', 5, '16:20', 600, 'e-maintenance', 'محمد العتيبي', 'work', 'cash', 'صيانة خلاطة الاسمنت'],
  ['receipt', 4, '11:20', 1000, 'r-advance', 'خالد الشمري', 'repay', 'cash', 'سداد جزء من السلفة'],
  ['expense', 4, '15:45', 1800, 'e-purchases', 'شركة الأفق للكهرباء', '', 'transfer', 'أدوات كهربائية'],
  ['expense', 3, '12:00', 850.5, 'e-transport', '', '', 'cash', 'أجور نقل مواد'],
  ['expense', 2, '10:30', 2500, 'e-rent', 'مكتب العقار', '', 'transfer', 'دفعة إيجار المستودع'],
  ['receipt', 1, '13:30', 8500, 'r-sales', 'مؤسسة الروضة التجارية', '', 'transfer', 'قيمة أعمال تشطيبات'],
  ['expense', 0, '09:30', 3500, 'e-salaries', 'أبو فهد', 'dues', 'cash', 'رواتب عمال الأسبوع'],
  ['receipt', 0, '10:00', 15000, 'r-sales', 'شركة المدار للمقاولات', '', 'transfer', 'دفعة أولى مشروع الفيلا'],
  ['expense', 0, '11:15', 1250.5, 'e-purchases', 'مؤسسة الرمال للمقاولات', '', 'transfer', 'شراء حديد تسليح'],
  ['expense', 0, '14:00', 450, 'e-utilities', '', '', 'cash', 'فاتورة كهرباء الموقع'],
];

/** نفس شكل data في app.js، بتواريخ نسبية إلى اليوم. */
export function mockData(cats) {
  const now = new Date(), count = { receipt: 0, expense: 0 }, people = new Map();
  const entries = ROWS.map(([kind, ago, time, amount, catId, party, purpose, method, note], i) => {
    const d = addDays(now, -ago), [h, m] = time.split(':').map(Number);
    if (purpose && !people.has(party)) people.set(party, { id: `demo-p${people.size + 1}`, name: party });
    return { id: `demo-${i + 1}`, demo: true, no: ++count[kind], kind, date: ymd(d), amount: toMinor(amount), catId, party,
      ...(purpose ? { personId: people.get(party).id, purpose } : {}), method, note,
      createdAt: Math.min(now.getTime(), new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime()) };
  });
  const list = [...people.values()];
  return { entries, deleted: [], cats, catsById: new Map(cats.map((c) => [c.id, c])),
    people: list, peopleById: new Map(list.map((p) => [p.id, p])), meta: { opening: toMinor(10000), org: 'مؤسسة تجريبية' } };
}
