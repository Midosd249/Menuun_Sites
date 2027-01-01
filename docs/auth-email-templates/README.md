# قوالب بريد المصادقة — Menuun للصالونات

قوالب HTML لرسائل Supabase Auth في مشروع الصالونات فقط
(`kphypflbkbcvgcaupxxm`)، بهوية Menuun: صنوبري `#183d31`، عاجي
`#f7f6f1`، نقطة برتقالية `#e8762d`. عربي RTL أولاً والإنجليزي أسفله.
كل قالب يستخدم `{{ .ConfirmationURL }}` (رابط PKCE يمر عبر
`/auth/callback`).

> هذه الملفات مرجع في المستودع؛ التطبيق الفعلي يتم عبر Supabase
> Management API (أو لوحة Supabase) من المنسّق، لا من الكود.

## الملفات والمواضيع وحقول الإعداد

| الملف | الموضوع (subject) | حقل الموضوع | حقل المحتوى |
|---|---|---|---|
| `confirmation.html` | أكّد بريدك الإلكتروني — Menuun | `mailer_subjects_confirmation` | `mailer_templates_confirmation_content` |
| `recovery.html` | إعادة تعيين كلمة المرور — Menuun | `mailer_subjects_recovery` | `mailer_templates_recovery_content` |
| `email-change.html` | تأكيد تغيير البريد الإلكتروني — Menuun | `mailer_subjects_email_change` | `mailer_templates_email_change_content` |

## إعدادات مرافقة مطلوبة (نفس طلب التطبيق)

سبب العطل الأصلي أن `site_url` وقائمة السماح كانتا على نطاق Vercel
فقط، فرفض Supabase إعادة التوجيه إلى `salon.menuun.com` وسقط الرابط
إلى الصفحة الرئيسية دون تأكيد. القيم المطلوبة:

- `site_url`: `https://salon.menuun.com`
- `uri_allow_list`: إضافة `https://salon.menuun.com/**` مع إبقاء
  نطاقات Vercel الحالية للمعاينة.
- `rate_limit_email_sent`: رفعها عن 2 بعد تفعيل SMTP مخصص.

## SMTP مخصص عبر Resend (خطوة أحمد الوحيدة الآمنة)

بدون SMTP مخصص ترسل Supabase من مرسلها الافتراضي بحدود ضيقة وقوالب
افتراضية. الإعداد (القيم غير السرية):

| الحقل | القيمة |
|---|---|
| `smtp_host` | `smtp.resend.com` |
| `smtp_port` | `465` |
| `smtp_user` | `resend` |
| `smtp_pass` | مفتاح Resend API — **يُلصق في إعدادات Supabase SMTP فقط، لا يُرسل في المحادثة أبداً** |
| `smtp_admin_email` | `noreply@mail.menuun.com` |
| `smtp_sender_name` | `Menuun` |

نطاق `mail.menuun.com` موثّق أصلاً في Resend لمنتج المطاعم
(المرسل `Menuun <noreply@mail.menuun.com>`)، فلا حاجة لتوثيق جديد.
بعد التطبيق: إرسال تأكيد تجريبي لحساب جديد والتحقق من الوصول
والمرسل والرابط قبل أي إطلاق.
