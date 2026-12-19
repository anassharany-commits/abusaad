# صندوق أبو سعد

تطبيق ويب (PWA) لسندات الاستلام وقيود الصرف ورصيد الصندوق. يعمل دون إنترنت، مع نسخ احتياطي إلى Google Drive ومزامنة ومشاركة عبر Firebase. مبني على تطبيق ANAS نفسه، وبياناته منفصلة عنه تماماً.

- **الرابط بعد النشر:** https://anassharany-commits.github.io/abusaad/
- **الملفات:** مجلد `web/` هو التطبيق، و`firestore.rules` قواعد Firebase للتطبيقين معاً.

## خطوات النشر (مرة واحدة)

1. **إنشاء المستودع:** على GitHub أنشئ مستودعاً جديداً عاماً باسم `abusaad`.
2. **رفع الملفات:** ارفع محتوى مجلد `AbuSaad` كله (المجلد `web` والملف `firestore.rules` وهذا الملف).
   مجلد `.github` لا يُرفع بالسحب والإفلات، فأنشئه يدوياً على GitHub:
   Add file ← Create new file، واكتب في الاسم `.github/workflows/deploy-web.yml`، ثم الصق محتوى الملف نفسه من جهازك.
3. **تفعيل الصفحات:** Settings ← Pages ← Source: اختر **GitHub Actions**.
4. **معرّف Google:** مكتوب مسبقاً في `web/js/config.js` (نفس عميل «ANAS Web»)، فلا حاجة لإضافة سر في GitHub.
5. **Google Cloud** (مشروع ANAS) ← APIs & Services ← Credentials ← عميل «ANAS Web»:
   - تحت **Authorized redirect URIs** أضف: `https://anassharany-commits.github.io/abusaad/`
   - (الـ JavaScript origin `https://anassharany-commits.github.io` موجود مسبقاً.)
6. **Firebase** ← Firestore Database ← Rules: استبدل كل النص بمحتوى `firestore.rules` من هذا المجلد، ثم **Publish**.
   هذا الملف يحتوي قواعد ANAS كما هي، مضافاً إليها قواعد الصندوق.
7. **النشر:** تبويب Actions ← «Deploy web app» ← Run workflow. بعد دقيقة يعمل الرابط.
8. **التثبيت على الآيفون:** افتح الرابط في Safari ← زر المشاركة ← «إضافة إلى الشاشة الرئيسية».

## كيف تبقى البيانات منفصلة عن ANAS

| | ANAS | صندوق أبو سعد |
|---|---|---|
| قاعدة البيانات على الجهاز | `daily-ledger…` | `abusaad-box…` |
| مفاتيح التخزين | بلا بادئة | تبدأ بـ `abs.` |
| ملفات Google Drive | `ledger-…` | `abusaad-ledger-…` |
| مجموعات Firebase | `ledgers` `access` `inbox` | `boxes` `boxAccess` `boxInbox` |
| ذاكرة التطبيق المؤقتة | `anas-…` | `abusaad-…` |

ملف النسخة الاحتياطية من ANAS يرفضه هذا التطبيق، والعكس.
