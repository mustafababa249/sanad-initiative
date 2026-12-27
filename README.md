# منصة مبادرة سند

## البنية الحالية المستهدفة

- **GitHub Pages:** استضافة صفحات الموقع الثابتة.
- **Cloudflare Workers:** واجهة API لطلبات المساعدة والمتابعة والتقارير ولوحة الإدارة.
- **Neon PostgreSQL:** قاعدة البيانات الحالية؛ لا تُنقل بيانات الطلاب إلى GitHub.
- **Netlify Identity:** خدمة تسجيل دخول المدير فقط في هذه المرحلة. لا تستضيف صفحات الموقع ولا تشغّل واجهات API بعد اكتمال النقل.

## صفحات الموقع

- `index.html`: الصفحة الرئيسية.
- `apply.html`: تقديم طلب مساعدة.
- `track.html`: متابعة الطلب.
- `donate.html`: معلومات التبرع.
- `reports.html`: مؤشرات مالية عامة.
- `admin.html`: لوحة الإدارة.

## إعداد GitHub Pages

يوجد سير عمل في `.github/workflows/pages.yml` ينشر صفحات HTML ومجلد `assets` فقط، ولا ينشر ملفات Worker أو وظائف Netlify.
بعد تفعيل Pages من إعدادات المستودع واختيار GitHub Actions، يُنشر الموقع على:

`https://mustafababa249.github.io/sanad-initiative/`

## إعداد Cloudflare Worker

ملف التشغيل: `worker/index.js`، وإعداداته في `wrangler.toml`.
اسم Worker: `sanad-api`.
عنوان API المستخدم في الواجهة: `https://sanad-api.mustafaamenbaba.workers.dev`.

اربط المستودع في Cloudflare Workers Builds، واجعل الفرع `main`، وأمر النشر `npm run deploy`، ثم أضف المتغيرات التالية في إعدادات Worker كـ Secrets/Variables:

- `DATABASE_URL`: اتصال Neon المستخدم لاستقبال طلبات المساعدة.
- `ADMIN_DATABASE_URL`: اتصال Neon لعمليات الإدارة والتقارير. يجب أن يشير إلى قاعدة البيانات نفسها.
- `ADMIN_EMAILS`: عناوين بريد المديرين المصرح لهم، مفصولة بفواصل.
- `IDENTITY_URL`: رابط Netlify Identity الأساسي، وينتهي بـ `/.netlify/identity`، وليس `/user`.

لا تضع أي كلمة مرور أو رابط اتصال أو مفتاح سري داخل ملفات GitHub. انسخ القيم مباشرة من إعدادات الخدمة إلى إعدادات Worker ولا ترسلها في المحادثة.

## المصادقة

واجهة تسجيل دخول المدير ما زالت تستخدم Netlify Identity للحفاظ على حساب المدير الحالي. يجب إبقاء خدمة Identity مفعّلة في مشروع Netlify وضبط `IDENTITY_URL` في Cloudflare. التحقق من صلاحيات المدير يتم داخل Worker قبل أي عملية إدارية.

## قاعدة البيانات

لا تنفذ أوامر حذف أو إعادة إنشاء للجداول أثناء النقل. يستخدم Worker الجداول الحالية:
`aid_requests`, `campaigns`, `donations`, `expenses`, `audit_log`.
يجب اختبار اتصال Worker بقاعدة البيانات الحالية قبل استقبال طلبات حقيقية.

## النشر والتحقق

1. تفعيل GitHub Pages من Settings → Pages → Build and deployment → Source: GitHub Actions.
2. ربط المستودع في Cloudflare Workers Builds ونشر Worker.
3. إضافة متغيرات البيئة الأربعة السابقة في Worker.
4. التأكد من أن عنوان Worker يطابق `assets/config.js`.
5. اختبار الصفحة الرئيسية، تقديم طلب تجريبي متفق عليه، متابعة الطلب، التقارير، وتسجيل دخول المدير.
6. عدم إيقاف مشروع Netlify قبل التأكد من عمل Netlify Identity؛ بعد نجاح النقل لن يعتمد الموقع على Netlify للاستضافة أو API.

## Google Sheets

تكامل Google Sheets اختياري وغير مفعّل حالياً. ملفات التكامل القديمة محفوظة في المستودع، لكنها ليست جزءاً من مسار API الجديد.

## الخصوصية والأمان

- بيانات الطلاب والملاحظات الداخلية لا تُعرض في الصفحات العامة.
- صفحة المتابعة تتطلب رقم الطلب والهاتف معاً.
- التقارير العامة تعرض مجاميع مالية وعدد الحالات المنجزة فقط.
- لا ترفع مستندات الطلاب أو بيانات الطلبات إلى GitHub.
- لا تشارك قيم Secrets أو رموز الدخول في المحادثات.
