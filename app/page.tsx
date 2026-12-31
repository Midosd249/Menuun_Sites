"use client";

// Menuun marketing page (batch 5 — activation & selling).
// Pricing, trial length, managed-setup label and the platform WhatsApp
// contact come from lib/plans.mjs (the single source of truth owned by the
// plans module). No price or limit numbers are duplicated here; if the
// WhatsApp number is absent the activation CTA degrades honestly to signup
// instead of linking to a fabricated number.

import { Suspense, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  PLANS, TRIAL_DAYS, MANAGED_SETUP,
  buildActivationWhatsAppMessage, buildPlatformWhatsAppUrl,
} from "@/lib/plans.mjs";
import {
  LEGAL_LINKS, SUPPORT_HOURS, SUPPORT_WHATSAPP_DISPLAY,
  supportMessage, supportWhatsAppUrl,
} from "@/lib/support.mjs";
import {
  ArrowUpLeft, BadgeCheck, BellRing, CalendarDays, Check, ChevronDown,
  CirclePlay, Globe2, Link2, Menu, MessageCircle, QrCode, Scissors,
  BarChart3, ShieldCheck, Sparkles, Star, Users, Wallet, X,
} from "lucide-react";
import styles from "./marketing.module.css";

type Language = "ar" | "en";

/* ------------------------------------------------------------------ */
/* Copy                                                                */
/* ------------------------------------------------------------------ */

const copy = {
  ar: {
    templateNames: ["المسرح", "لؤلؤة", "النصل", "المجلس"],
    nav: [
      ["المميزات", "#features"],
      ["القوالب", "#templates"],
      ["الأسعار", "#pricing"],
      ["الأسئلة الشائعة", "#faq"],
    ],
    login: "تسجيل الدخول",
    headerCta: `ابدأ تجربتك المجانية`,
    badge: "لصالونات الحلاقة الرجالية أولاً، والصالونات النسائية أيضاً",
    heroA: "صفحة حجز لصالونك،",
    heroB: "وتقويم يدير يومك.",
    lead: "Menuun يمنح صالونك صفحة رقمية بهويته يحجز منها عملاؤك، وتقويم مواعيد وجدولة مختصين وسجل عملاء محمياً — كلها من مساحة عمل واحدة، بالعربية والإنجليزية.",
    primaryCta: `ابدأ تجربة ${TRIAL_DAYS} يوماً مجاناً`,
    demoCta: "شاهد مثالاً حياً",
    trust: [
      `تجربة ${TRIAL_DAYS} يوماً بلا بطاقة ائتمانية`,
      "أسعار معلنة نهائية، بلا إضافات",
      "عربي RTL وإنجليزي LTR",
    ],
    stageLabel: "مثال توضيحي ببيانات نموذجية",
    stageNote: "المعاينة توضيحية وليست بيانات صالون حقيقي.",
    studio: "مساحة المالك",
    studioTitle: "تقويم مواعيد اليوم",
    tabs: ["المواعيد", "الخدمات", "الفريق"],
    appts: [
      ["قص شعر + لحية", "مؤكد", true],
      ["حلاقة كلاسيكية", "بانتظار التأكيد", false],
      ["تصفيف وصبغة", "مؤكد", true],
    ] as Array<[string, string, boolean]>,
    phoneKicker: "صالون رجالي",
    phoneTitle: "احجز موعدك في دقيقة",
    phoneText: "اختر الخدمة والمختص والوقت المناسب لك.",
    phoneCta: "احجز الآن",
    phoneServices: "الخدمات",
    phoneRows: [
      ["قص الشعر", "٤٥ دقيقة"],
      ["العناية باللحية", "٣٠ دقيقة"],
    ],
    proof: [
      "صفحة صالون + حجز مباشر",
      "تقويم وجدولة مختصين",
      "رابط ورمز QR للمشاركة",
      "تذكيرات واتساب يدوية بضغطة واحدة",
    ],
    featuresKicker: "مميزات حقيقية، مبنية ومجرّبة",
    featuresTitle: "كل ما يحتاجه صالونك ليعمل بهدوء",
    featuresLead:
      "لا وعود مستقبلية هنا: هذه هي الأدوات العاملة اليوم في Menuun، من صفحة الحجز التي يراها عميلك إلى تقويمك وسجل عملائك.",
    features: [
      ["صفحة صالون وحجز مباشر", "صفحة تحمل هوية صالونك: خدمات وأسعار ومدد وفريق وصور وساعات عمل وموقع، وحجز يختار فيه العميل الخدمة والمختص والوقت."],
      ["تقويم مواعيد وإجراءات كاملة", "راجع طلبات الحجز، أكّد أو أعد الجدولة أو ألغِ، وتابع حالة كل موعد من تقويم واحد واضح."],
      ["جدولة مختصين", "جدول عمل لكل مختص على حدة، حتى لا يُحجز موعد في وقت لا يعمل فيه صاحبه."],
      ["سجل عملاء محمي", "بيانات عملائك ومواعيدهم السابقة في سجل واحد، لا يطّلع عليه إلا من تمنحه الصلاحية من فريقك."],
      ["رابط إدارة للعميل", "يصل عميلك رابط آمن خاص بموعدِه يلغي منه أو يعيد الجدولة بنفسه، ضمن سياسة الإلغاء التي تحددها أنت."],
      ["تذكيرات واتساب بضغطة", "عند استحقاق التذكير تجد رسالة جاهزة بصياغة مهذبة؛ تضغط مرة واحدة فتُفتح في واتساب وترسلها من رقمك."],
      ["أدوار فريق ودعوات", "ادعُ فريقك بأدوار واضحة: مالك ومدير واستقبال ومختص، ولكل دور ما يناسبه من الصلاحيات."],
      ["ولاء يكافئ العودة", "نقاط لكل زيارة مكتملة أو لكل ريال، بمكافأة تحددها سلفاً واستبدال لا يتم إلا بقرارك — النقاط مجاملة وليست مالاً، ولا يتغيّر أي سعر تلقائياً."],
      ["تقييمات موثقة من زيارات حقيقية", "بعد كل موعد مكتمل يصل عميلك رابط تقييم آمن مرة واحدة، ولا يظهر متوسط علني قبل 3 تقييمات موثقة. تردّ على عملائك من الاستوديو."],
      ["تقارير وعمولات ونسخة احتياطية", "تقارير بفترات ومقارنة وتصدير CSV على المحصّل فعلياً، وعمولات لكل مختص يرى كشفه وحده، ونسخة احتياطية كاملة من بيانات صالونك بضغطة."],
    ],
    reminderHonest: "يدوية بضغطة — ليست تلقائية",
    howKicker: "من التسجيل إلى أول حجز",
    howTitle: "ابدأ بنفسك، أو دعنا نجهّز كل شيء عنك",
    steps: [
      ["أنشئ حسابك", `ابدأ تجربتك المجانية لمدة ${TRIAL_DAYS} يوماً بلا بطاقة، وأضف بيانات صالونك الأساسية.`],
      ["جهّز خدماتك وفريقك", "أدخل الخدمات والأسعار والمدد وجداول المختصين وساعات العمل."],
      ["اختر قالبك وانشر", "اختر أحد القوالب الأربعة، أضف صورك وشعارك، ثم انشر صفحتك وشارك رابطها ورمز QR."],
      ["استقبل الحجوزات", "تابع الطلبات من تقويمك، وأرسل التذكيرات بضغطة، ودع عملاءك يديرون مواعيدهم برابطهم الخاص."],
    ],
    managedTitle: "الإعداد المُدار: صالونك جاهز خلال 48 ساعة",
    managedText:
      "أرسل لنا بيانات صالونك وخدماتك وصورك، ونبني لك الصفحة ونضبط الخدمات والفريق والقالب، لتكون جاهزة خلال 48 ساعة من اكتمال البيانات. خدمة اختيارية بسعر يُتفق عليه قبل البدء.",
    templatesKicker: "أربع هويات تصميم فعلية",
    templatesTitle: "اختر الأسلوب الذي يشبه صالونك",
    templatesLead:
      "القوالب الأربعة في مساحة المالك، وتبديل القالب لا يغيّر خدماتك ولا مواعيدك. ثلاثة منها متاحة لكل الخطط، وقالب «المجلس» البريميوم يُعاين مجاناً ويُحفظ لباقة «نمو». المثال الحي أدناه بقالب واحد حالياً — بدّل القالب في الاستوديو لترى الباقي على بياناتك.",
    templateCards: [
      ["النصل — The Blade", "ورشة صناعية فاخرة بفحمي وفولاذ ونحاس محروق — مصمم خصيصاً لصالونات الحلاقة الرجالية.", "قوة ودقة"],
      ["لؤلؤة — Lulua", "لؤلؤ وشامبين وأقواس ناعمة وإحساس سبا — قالب مخصص للصالونات النسائية فقط.", "للنسائي فقط"],
      ["المسرح — The Stage", "مجلة أزياء بالأبيض والأسود وطباعة عملاقة — حضور جريء لمن يريد أن يتميّز.", "حضور لا يُنسى"],
      ["The Majlis Edit", "المجلس — ضيافة سعودية هادئة بعاجي حجري وأخضر نخلي ونحاسي مطفي، وقائمة خدمات وثائقية بسعر ومدة. بريميوم لباقة نمو، والمعاينة مفتوحة للجميع.", "ضيافة ووقت يُحترم"],
    ],
    liveExample: "مثال حي: أتيليه 09 — صالون تجريبي (ديمو) وليس عميلاً دافعاً",
    templateExampleBadge: "المثال الحي بقالب واحد — بدّله في الاستوديو",
    templatesNote:
      "المثال الحي «أتيليه 09» صالون تجريبي أنشأناه لعرض المنتج كما هو، وهو معروض بقالب واحد حالياً؛ جرّب فيه الحجز بنفسك، وبدّل القالب في الاستوديو لترى القوالب الأخرى على بيانات صالونك.",
    pricingKicker: "أسعار معلنة، بلا مفاجآت",
    pricingTitle: "خطة واحدة واضحة حسب حجم فريقك",
    pricingLead:
      "كل الخطط تشمل المميزات الأساسية كاملة، والفرق بينها حدود المختصين والخدمات والصالونات — وباقة «نمو» وحدها تضيف قالب «المجلس» البريميوم. الأسعار شهرية ونهائية: المبلغ المعلن هو ما تحوّله، بلا أي إضافة فوقه.",
    trialBanner: `تجربة مجانية لمدة ${TRIAL_DAYS} يوماً على أي خطة — بلا بطاقة ائتمانية، وبلا التزام.`,
    planFor: {
      solo: "للحلاق أو المختصة التي تعمل وحدها وتريد صفحة حجز احترافية.",
      small: "لصالون صغير بفريق متنامٍ يحتاج تقويماً واحداً يجمع الجميع.",
      growth: "لصالون أكبر بفريق واسع وحجوزات يومية كثيفة.",
    } as Record<string, string>,
    featuredTag: "الأنسب للفرق الصغيرة",
    perMonth: "ر.س / شهر",
    vatIncluded: "السعر النهائي",
    specialistLine: (limit: number) =>
      limit === 1 ? "مختص واحد" : `حتى ${limit} مختصين`,
    servicesLine: (limit: number, unlimited: boolean) =>
      unlimited ? "خدمات نشطة غير محدودة" : `حتى ${limit} خدمة نشطة`,
    salonsLine: (limit: number) =>
      limit === 1 ? "صالون واحد للحساب" : `حتى ${limit} صالونات للحساب`,
    sharedFeaturesTitle: "وكل الخطط تشمل المميزات الأساسية كاملة:",
    premiumTemplateLine: "قالب «المجلس» البريميوم (معاينة مفتوحة للجميع)",
    planCta: "ابدأ التجربة المجانية",
    activationTitle: "التفعيل ببساطة: تحويل بنكي، ونفعّل حسابك عبر واتساب",
    activationText:
      "بعد انتهاء تجربتك، اختر خطتك وحوّل قيمة الاشتراك تحويلاً بنكياً، ثم أرسل لنا إشعار التحويل عبر واتساب وسنفعّل اشتراكك فور تأكيده. لا عقود معقدة ولا رسوم خفية — تدفع فقط عن الخطة التي اخترتها.",
    activationHonest:
      "بشفافية: لا تعرض المنصة حاليًا بوابة دفع إلكتروني، ولهذا يتم التفعيل بالتحويل البنكي والتواصل عبر واتساب.",
    activationCta: "فعّل اشتراكك عبر واتساب",
    activationFallbackCta: "ابدأ تجربتك أولاً",
    activationFallbackNote:
      "رقم واتساب المنصة غير منشور بعد. ابدأ تجربتك الآن، ونرتّب التفعيل معك عند اختيار خطتك.",
    faqKicker: "إجابات واضحة قبل البدء",
    faqTitle: "أسئلة يطرحها أصحاب الصالونات",
    faqs: [
      ["هل التجربة المجانية تحتاج بطاقة ائتمانية؟", `لا. تبدأ تجربتك لمدة ${TRIAL_DAYS} يوماً بلا بطاقة وبلا أي التزام، وتجرّب فيها المنصة كاملة: الصفحة والحجز والتقويم وسجل العملاء.`],
      ["كيف أدفع بعد انتهاء التجربة؟", "بتحويل بنكي لقيمة خطتك الشهرية المعلنة (وهي المبلغ النهائي، بلا إضافات)، ثم ترسل إشعار التحويل عبر واتساب فنفعّل اشتراكك فور تأكيده. لا تعرض المنصة حاليًا بوابة دفع إلكتروني."],
      ["هل Menuun للصالونات الرجالية فقط؟", "بدأنا بصالونات الحلاقة الرجالية أولاً — قالب «النصل» مصمم لها — والمنصة تعمل بالكامل للصالونات النسائية أيضاً، وقالب «لؤلؤة» مخصص لها فقط."],
      ["ما الإعداد المُدار وكم يستغرق؟", "خدمة اختيارية نبني فيها صفحتك ونضبط خدماتك وفريقك وقالبك نيابة عنك، وتكون جاهزة خلال 48 ساعة من اكتمال بياناتك لدينا. اطلب عرضاً وسنتفق على السعر قبل البدء."],
      ["هل تذكيرات واتساب تلقائية؟", "لا، وبصدق: التذكير رسالة جاهزة الصياغة تظهر لك عند استحقاقها، وتضغط مرة واحدة لتُفتح في واتساب وترسلها أنت من رقم صالونك. هكذا تبقى علاقتك بعميلك شخصية ومباشرة."],
      ["كيف يلغي العميل أو يعيد جدولة موعده؟", "عبر رابط إدارة آمن خاص بموعدِه يصله عند الحجز؛ يلغي أو يعيد الجدولة بنفسه ضمن سياسة الإلغاء والمهلة التي تحددها أنت في إعدادات صالونك."],
      ["من يستطيع رؤية بيانات عملائي؟", "أنت ومن تدعوه من فريقك فقط، وبحسب دوره: المالك والمدير والاستقبال والمختص لكلٍّ صلاحياته، وسجل العملاء محمي بهذه الصلاحيات."],
      ["هل تدعم المنصة العربية والإنجليزية؟", "نعم، تجربة عربية كاملة باتجاه RTL وتجربة إنجليزية باتجاه LTR في صفحة صالونك ومساحة عملك."],
    ],
    finalTitle: "صالونك يستحق صفحة تليق به، ويوماً أهدأ في إدارته.",
    finalText: `ابدأ تجربتك المجانية لمدة ${TRIAL_DAYS} يوماً بلا بطاقة، أو شاهد المثال الحي أولاً لترى ما سيراه عملاؤك.`,
    finalPrimary: "ابدأ التجربة المجانية",
    finalSecondary: "شاهد المثال الحي",
    footerText: "منصة لأعمال الخدمات المعتمدة على المواعيد، تبدأ بصالونات الحلاقة الرجالية والصالونات النسائية.",
    footerNav: [
      ["المميزات", "#features"],
      ["القوالب", "#templates"],
      ["الأسعار", "#pricing"],
      ["الأسئلة الشائعة", "#faq"],
      ["تسجيل الدخول", "/login/"],
    ],
    skip: "تجاوز إلى المحتوى",
    menuOpen: "فتح القائمة",
    menuClose: "إغلاق القائمة",
    langLabel: "Switch to English",
    signInTitle: "أهلاً بعودتك",
    signUpTitle: "ابدأ مع Menuun",
    backHome: "العودة إلى الصفحة الرئيسية",
    whatsappManagedMessage: "مرحباً Menuun، أرغب في طلب عرض للإعداد المُدار لصالوني.",
  },
  en: {
    templateNames: ["المسرح", "لؤلؤة", "النصل", "المجلس"],
    nav: [
      ["Features", "#features"],
      ["Templates", "#templates"],
      ["Pricing", "#pricing"],
      ["FAQs", "#faq"],
    ],
    login: "Sign in",
    headerCta: "Start your free trial",
    badge: "For barbershops first — and women's salons too",
    heroA: "A booking page for your salon,",
    heroB: "and a calendar that runs your day.",
    lead: "Menuun gives your salon a branded page customers book from, plus an appointment calendar, specialist scheduling and a protected client record — all in one workspace, in Arabic and English.",
    primaryCta: `Start your ${TRIAL_DAYS}-day free trial`,
    demoCta: "See a live example",
    trust: [
      `${TRIAL_DAYS}-day trial, no card required`,
      "Published final prices, nothing added",
      "Arabic RTL and English LTR",
    ],
    stageLabel: "Example preview with sample content",
    stageNote: "This preview is illustrative and contains no real salon data.",
    studio: "Owner workspace",
    studioTitle: "Today's appointment calendar",
    tabs: ["appointments", "services", "team"],
    appts: [
      ["Haircut + beard", "Confirmed", true],
      ["Classic shave", "Awaiting confirmation", false],
      ["Styling & colour", "Confirmed", true],
    ] as Array<[string, string, boolean]>,
    phoneKicker: "BARBERSHOP",
    phoneTitle: "Book your appointment in a minute",
    phoneText: "Choose your service, specialist and time.",
    phoneCta: "Book now",
    phoneServices: "Services",
    phoneRows: [
      ["Haircut", "45 min"],
      ["Beard care", "30 min"],
    ],
    proof: [
      "Salon page + direct booking",
      "Calendar & specialist scheduling",
      "Shareable link and QR code",
      "Manual one-tap WhatsApp reminders",
    ],
    featuresKicker: "Real features, built and in use",
    featuresTitle: "Everything your salon needs to run calmly",
    featuresLead:
      "No future promises here: these are the tools working in Menuun today, from the booking page your customer sees to your calendar and client record.",
    features: [
      ["Salon page & direct booking", "A page that carries your identity — services, prices, durations, team, photos, opening-hours and location — with booking by service, specialist and time."],
      ["Appointment calendar, full actions", "Review booking requests, confirm, reschedule or cancel, and follow every appointment's status from one clear calendar."],
      ["Specialist scheduling", "A working schedule for each specialist, so nobody gets booked at a time they are not working."],
      ["Protected client record", "Your clients and their appointment history in one record, visible only to team members you grant access."],
      ["Client manage link", "Each client gets a secure link for their own appointment to cancel or reschedule themselves, within the policy you set."],
      ["One-tap WhatsApp reminders", "When a reminder is due you get a ready-written message; one tap opens it in WhatsApp and you send it from your own number."],
      ["Team roles & invitations", "Invite your team with clear roles — owner, manager, receptionist and specialist — each with fitting permissions."],
      ["Loyalty that rewards returning", "Points per completed visit or per SAR, toward a reward you set in advance, redeemed only by your decision — points are a courtesy, not money, and no price changes automatically."],
      ["Verified reviews from real visits", "After each completed appointment your client gets a one-time secure review link, and no public average appears before 3 verified reviews. You reply from the studio."],
      ["Reports, commissions & full backup", "Period reports with comparison and CSV export on actual collections, per-specialist commissions each sees only their own, and a one-click full backup of your salon data."],
    ],
    reminderHonest: "Manual, one tap — not automatic",
    howKicker: "From sign-up to first booking",
    howTitle: "Start it yourself, or let us set it all up",
    steps: [
      ["Create your account", `Start your ${TRIAL_DAYS}-day free trial with no card, and add your salon's basic details.`],
      ["Set up services & team", "Enter services, prices, durations, specialist schedules and opening hours."],
      ["Choose a template & publish", "Pick one of the four templates, add your photos and logo, then publish and share your link and QR code."],
      ["Receive bookings", "Follow requests in your calendar, send reminders in one tap, and let clients manage their appointments via their own link."],
    ],
    managedTitle: "Managed setup: your salon ready within 48 hours",
    managedText:
      "Send us your salon details, services and photos, and we build your page and configure services, team and template — ready within 48 hours of receiving complete data. An optional service, priced and agreed before we start.",
    templatesKicker: "Four live design directions",
    templatesTitle: "Choose a look that feels like your salon",
    templatesLead:
      "All four templates live in the owner workspace, and switching never changes your services or appointments. Three are included on every plan; The Majlis Edit premium template is free to preview and saves on the Growth plan. The live example below uses one template for now — switch templates in the studio to see the rest on your own data.",
    templateCards: [
      ["The Blade — النصل", "A luxury industrial workshop in charcoal, steel and burnt copper — designed specifically for barbershops.", "Built on precision"],
      ["Lulua — لؤلؤة", "Pearl, champagne and soft arches with a spa feel — a template dedicated to women's salons only.", "Women only"],
      ["The Stage — المسرح", "A black-and-white fashion magazine with giant type — a bold presence for salons that stand out.", "Unforgettable"],
      ["The Majlis Edit", "Quiet Saudi hospitality — stone ivory, deep palm green and matte copper, with a documentary service menu showing price and minutes. Premium on Growth; preview open to everyone.", "Hospitality, time respected"],
    ],
    liveExample: "Live example: Atelier 09 — a demo salon, not a paying customer",
    templateExampleBadge: "Live example in one template — switch it in the studio",
    templatesNote:
      "The live example “Atelier 09” is a demo salon we created to show the product as it is, shown in one template for now; try booking there, and switch templates in the studio to see the others on your own salon data.",
    pricingKicker: "Published pricing, no surprises",
    pricingTitle: "One clear plan, sized to your team",
    pricingLead:
      "Every plan includes the full core feature set; plans differ in specialist, service and salon limits — and Growth alone adds The Majlis Edit premium template. Prices are monthly and final: the published amount is what you transfer, with nothing added on top.",
    trialBanner: `A ${TRIAL_DAYS}-day free trial on any plan — no card required, no commitment.`,
    planFor: {
      solo: "For the barber or specialist working alone who wants a professional booking page.",
      small: "For a small salon with a growing team that needs one shared calendar.",
      growth: "For a larger salon with a wide team and busy daily bookings.",
    } as Record<string, string>,
    featuredTag: "Best fit for small teams",
    perMonth: "SAR / month",
    vatIncluded: "final price",
    specialistLine: (limit: number) =>
      limit === 1 ? "1 specialist" : `Up to ${limit} specialists`,
    servicesLine: (limit: number, unlimited: boolean) =>
      unlimited ? "Unlimited active services" : `Up to ${limit} active services`,
    salonsLine: (limit: number) =>
      limit === 1 ? "1 salon per account" : `Up to ${limit} salons per account`,
    sharedFeaturesTitle: "And every plan includes the full core feature set:",
    premiumTemplateLine: "The Majlis Edit premium template (preview open to all)",
    planCta: "Start the free trial",
    activationTitle: "Activation, simply: bank transfer, then we activate via WhatsApp",
    activationText:
      "When your trial ends, choose your plan and transfer the subscription amount by bank transfer, then send us the transfer notice on WhatsApp and we activate your subscription as soon as it is confirmed. No complex contracts, no hidden fees — you pay only for the plan you chose.",
    activationHonest:
      "In full transparency: There is no online payment gateway at present, which is why activation happens by bank transfer and WhatsApp.",
    activationCta: "Activate via WhatsApp",
    activationFallbackCta: "Start your trial first",
    activationFallbackNote:
      "Our WhatsApp number is not published yet. Start your trial now, and we will arrange activation when you choose a plan.",
    faqKicker: "Clear answers before you begin",
    faqTitle: "Questions salon owners ask",
    faqs: [
      ["Does the free trial need a card?", `No. Your ${TRIAL_DAYS}-day trial starts with no card and no commitment, and you can try the full platform: page, booking, calendar and client record.`],
      ["How do I pay after the trial?", "By bank transfer for your published monthly plan price (the final amount, nothing added); send the transfer notice on WhatsApp and we activate your subscription once confirmed. There is no online payment gateway at present."],
      ["Is Menuun only for barbershops?", "We started with barbershops first — The Blade template is designed for them — and the platform works fully for women's salons too, with Lulua dedicated to them only."],
      ["What is managed setup, and how long does it take?", "An optional service where we build your page and configure your services, team and template for you, ready within 48 hours of receiving your complete data. Request a quote and we agree the price before starting."],
      ["Are WhatsApp reminders automatic?", "No — honestly: a reminder is a ready-written message that appears when due; you tap once to open it in WhatsApp and send it yourself from your salon's number. Your client relationship stays personal and direct."],
      ["How does a client cancel or reschedule?", "Through a secure manage link for their own appointment, sent at booking; they cancel or reschedule themselves within the cancellation policy and notice period you set."],
      ["Who can see my client data?", "Only you and the team members you invite, according to their role — owner, manager, receptionist and specialist each have their own permissions, and the client record is protected by them."],
      ["Does the platform support Arabic and English?", "Yes — a full Arabic RTL experience and an English LTR experience across your salon page and workspace."],
    ],
    finalTitle: "Your salon deserves a page that fits it — and a calmer day running it.",
    finalText: `Start your ${TRIAL_DAYS}-day free trial with no card, or see the live example first to view what your customers will see.`,
    finalPrimary: "Start the free trial",
    finalSecondary: "See the live example",
    footerText: "A platform for appointment-led service businesses, starting with barbershops and women's salons.",
    footerNav: [
      ["Features", "#features"],
      ["Templates", "#templates"],
      ["Pricing", "#pricing"],
      ["FAQs", "#faq"],
      ["Sign in", "/login/"],
    ],
    skip: "Skip to content",
    menuOpen: "Open menu",
    menuClose: "Close menu",
    langLabel: "التبديل إلى العربية",
    signInTitle: "Welcome back",
    signUpTitle: "Get started with Menuun",
    backHome: "Back to the homepage",
    whatsappManagedMessage: "Hello Menuun, I would like a quote for managed setup for my salon.",
  },
} as const;

const featureIcons = [Scissors, CalendarDays, Users, ShieldCheck, Link2, BellRing, BadgeCheck, Sparkles, Star, BarChart3];
const proofIcons = [Globe2, CalendarDays, QrCode, MessageCircle];
const templateArtClasses = [styles.artForge, styles.artOasis, styles.artAtelier, styles.artMajlis];

function Logo({ lang }: { lang: Language }) {
  const isArabic = lang === "ar";
  return (
    <a className={styles.brand} href="/" aria-label={isArabic ? "الصفحة الرئيسية Menuun" : "Menuun home"}>
      <img
        src={isArabic ? "/assets/brand/menuun/final/menuun-logo-ar.svg" : "/assets/brand/menuun/final/menuun-logo-en.svg"}
        alt={isArabic ? "شعار Menuun" : "Menuun"}
        width={176}
        height={66}
      />
    </a>
  );
}

/* Slim account entry kept for /login and /signup path handling. */
function AccountPage({ lang, mode }: { lang: Language; mode: "login" | "signup" }) {
  const t = copy[lang];
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [client, setClient] = useState<SupabaseClient | null>(null);
  const nextPath = params.get("next") || "/owner/";
  const safeNext = nextPath.startsWith("/") && !nextPath.startsWith("//") ? nextPath : "/owner/";

  useEffect(() => {
    try {
      setClient(createSupabaseBrowserClient());
    } catch {
      setNotice(lang === "ar" ? "تعذر تهيئة الاتصال الآمن. تحقق من إعدادات Supabase." : "Supabase is not configured.");
    }
  }, [lang]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!client) return;
    setBusy(true);
    setNotice("");
    try {
      if (mode === "login") {
        const { error } = await client.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
        router.replace(safeNext);
        router.refresh();
      } else {
        const { data, error } = await client.auth.signUp({
          email: email.trim(),
          password,
          options: { emailRedirectTo: window.location.origin + "/login/" },
        });
        if (error) throw error;
        setNotice(
          data.session
            ? lang === "ar" ? "تم إنشاء الحساب بنجاح. يمكنك الآن تسجيل الدخول." : "Account created successfully. You can now sign in."
            : lang === "ar" ? "تم إرسال رسالة تأكيد إلى بريدك الإلكتروني. أكّد البريد ثم سجّل الدخول." : "A confirmation email was sent. Confirm your email, then sign in.",
        );
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      setNotice(
        lang === "ar"
          ? message.includes("Invalid login credentials")
            ? "البريد الإلكتروني أو كلمة المرور غير صحيحة."
            : "تعذر إكمال العملية. تحقق من بيانات الدخول ثم أعد المحاولة."
          : message || "Authentication failed.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="account-stage">
      <Logo lang={lang} />
      <div className="account-card">
        <div className="account-icon"><Sparkles size={22} /></div>
        <p className="eyebrow">{lang === "ar" ? "حسابك في Menuun" : "YOUR MENUUN ACCOUNT"}</p>
        <h1>{mode === "login" ? t.signInTitle : t.signUpTitle}</h1>
        <form onSubmit={submit} className="account-form">
          <label htmlFor="account-email">{lang === "ar" ? "البريد الإلكتروني" : "Email address"}</label>
          <input id="account-email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" />
          <label htmlFor="account-password">{lang === "ar" ? "كلمة المرور" : "Password"}</label>
          <input id="account-password" type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} minLength={6} required value={password} onChange={(e) => setPassword(e.target.value)} />
          <button className="button button-dark" type="submit" disabled={busy || !client}>
            {busy
              ? lang === "ar" ? "جارٍ المعالجة..." : "Please wait..."
              : mode === "login" ? (lang === "ar" ? "تسجيل الدخول" : "Sign in") : (lang === "ar" ? "إنشاء حساب" : "Create account")}
          </button>
        </form>
        {notice && <p role="status" aria-live="polite" className="muted account-notice">{notice}</p>}
        <p className="muted">
          {mode === "signup"
            ? lang === "ar" ? "لم يتم إنشاء حساب أو إرسال بيانات حتى تضغط زر إنشاء الحساب." : "No account has been created and no data sent until you submit this form."
            : lang === "ar" ? "ليس لديك حساب؟" : "New to Menuun?"}{" "}
          <a href={mode === "login" ? "/signup/" : "/login/"}>
            {mode === "login" ? (lang === "ar" ? "إنشاء حساب" : "Create account") : (lang === "ar" ? "تسجيل الدخول" : "Sign in")}
          </a>
        </p>
        <a className="button button-dark" href="/">{t.backHome}</a>
      </div>
    </main>
  );
}

function AppContent() {
  const [lang, setLang] = useState<Language>("ar");
  const [menuOpen, setMenuOpen] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const path = (usePathname() || "/").replace(/\/+$/, "") || "/";
  const isAccount = path === "/login" || path === "/signup";
  const mode = path === "/signup" ? "signup" : "login";
  const t = copy[lang];
  const isArabic = lang === "ar";

  // Initial language from the project-wide locale cookie (set by owner/public pages).
  useEffect(() => {
    const cookie = document.cookie.split("; ").find((entry) => entry.startsWith("menuun-locale="));
    if (cookie?.split("=")[1] === "en") setLang("en");
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
    document.title = isAccount
      ? (mode === "login" ? t.signInTitle : t.signUpTitle) + " — Menuun"
      : isArabic
        ? "Menuun — صفحة حجز وتقويم مواعيد لصالونات الحلاقة والصالونات النسائية"
        : "Menuun — Booking page and appointment calendar for barbershops and salons";
    const description = isArabic
      ? `صفحة صالون بهويتك وحجز مباشر وتقويم مواعيد وجدولة مختصين وسجل عملاء محمي. تجربة مجانية ${TRIAL_DAYS} يوماً بلا بطاقة، وأسعار معلنة شاملة الضريبة.`
      : `A branded salon page with direct booking, an appointment calendar, specialist scheduling and a protected client record. ${TRIAL_DAYS}-day free trial, no card, published final pricing.`;
    document.querySelector('meta[name="description"]')?.setAttribute("content", description);
    document.querySelector('meta[property="og:title"]')?.setAttribute("content", document.title);
    document.querySelector('meta[property="og:description"]')?.setAttribute("content", description);
    document.querySelector('meta[property="og:locale"]')?.setAttribute("content", isArabic ? "ar_SA" : "en_US");
  }, [lang, isAccount, mode, t.signInTitle, t.signUpTitle, isArabic]);

  useEffect(() => {
    if (!menuOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [menuOpen]);

  if (isAccount) return <AccountPage lang={lang} mode={mode} />;

  const toggleLang = () => {
    const next: Language = lang === "ar" ? "en" : "ar";
    setLang(next);
    document.cookie = "menuun-locale=" + next + "; Path=/; Max-Age=31536000; SameSite=Lax";
  };

  const activationHref = buildPlatformWhatsAppUrl(
    buildActivationWhatsAppMessage({ locale: lang }),
  );
  const managedHref = buildPlatformWhatsAppUrl(t.whatsappManagedMessage);
  const managedLabel = isArabic ? MANAGED_SETUP.label_ar : MANAGED_SETUP.label_en;
  const featuredKey = PLANS.length > 1 ? PLANS[1].key : null;

  return (
    <div className={styles.shell}>
      <a className={styles.skip} href="#main">{t.skip}</a>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <Logo lang={lang} />
          <nav
            id="homepage-navigation"
            className={menuOpen ? `${styles.nav} ${styles.navOpen}` : styles.nav}
            aria-label={isArabic ? "التنقل الرئيسي" : "Main navigation"}
          >
            {t.nav.map(([label, href]) => (
              <a key={href} href={href} onClick={() => setMenuOpen(false)}>{label}</a>
            ))}
          </nav>
          <div className={styles.actions}>
            <button type="button" className={styles.langToggle} onClick={toggleLang} aria-label={t.langLabel}>
              {isArabic ? "EN" : "عربي"}
            </button>
            <a className={styles.loginLink} href="/login/">{t.login}</a>
            <a className={`${styles.btnPrimary} ${styles.btnSmall} ${styles.headerCta}`} href="/signup/">
              {t.headerCta}
            </a>
            <button
              type="button"
              className={styles.menuButton}
              aria-label={menuOpen ? t.menuClose : t.menuOpen}
              aria-expanded={menuOpen}
              aria-controls="homepage-navigation"
              onClick={() => setMenuOpen(!menuOpen)}
            >
              {menuOpen ? <X size={22} /> : <Menu size={22} />}
            </button>
          </div>
        </div>
      </header>

      <main id="main">
        {/* Hero — value in five seconds */}
        <section className={styles.hero} aria-labelledby="homepage-title" data-section="hero">
          <div className={`${styles.wrap} ${styles.heroInner}`}>
            <div className={styles.heroCopy}>
              <p className={styles.eyebrow}><i aria-hidden="true" />{t.badge}</p>
              <h1 id="homepage-title">{t.heroA}<br /><em>{t.heroB}</em></h1>
              <p className={styles.lead}>{t.lead}</p>
              <div className={styles.heroCtas}>
                <a className={styles.btnPrimary} href="/signup/">{t.primaryCta}<ArrowUpLeft size={18} aria-hidden="true" /></a>
                <a className={styles.btnGhost} href="/s/atelier-09" target="_blank" rel="noreferrer">
                  <CirclePlay size={19} aria-hidden="true" />{t.demoCta}
                </a>
              </div>
              <ul className={styles.microTrust}>
                {t.trust.map((item) => (
                  <li key={item}><Check size={16} aria-hidden="true" />{item}</li>
                ))}
              </ul>
            </div>

            <div className={styles.stage} role="group" aria-label={t.stageLabel}>
              <span className={styles.stageLabel}><Sparkles size={15} aria-hidden="true" />{t.stageLabel}</span>
              <article className={`${styles.studioCard} owner-workspace`} aria-label={t.studio}>
                <div className={styles.studioBar}><b>menuun</b><span>{t.studio}</span></div>
                <div className={styles.studioBody}>
                  <aside className={styles.studioRail} aria-hidden="true">
                    <b dir="ltr">m.</b><span className={styles.on}>▦</span><span>◷</span><span>◇</span><span>⚙</span>
                  </aside>
                  <div className={styles.studioMain}>
                    <small>{t.studio}</small>
                    <h3>{t.studioTitle}</h3>
                    <div className={styles.studioTabs}>
                      {t.tabs.map((tab, index) => (
                        <span key={tab} className={index === 0 ? styles.on : undefined}>{tab}</span>
                      ))}
                    </div>
                    {t.appts.map(([name, status, ok]) => (
                      <div className={styles.appt} key={name}>
                        <span className={ok ? `${styles.dot} ${styles.dotOk}` : styles.dot} aria-hidden="true" />
                        {name}
                        <small className={ok ? styles.chipOk : styles.chipWait}>{status}</small>
                      </div>
                    ))}
                  </div>
                </div>
              </article>
              <article className={`${styles.phone} public-salon-preview`} aria-label={t.liveExample} data-capability="opening-hours">
                <div className={styles.phoneScreen}>
                  <div className={styles.phoneTop}>
                    <span className="homepage-public-monogram" dir="ltr">A.</span>
                    <span dir="ltr">ATELIER 09</span>
                    <span aria-hidden="true">☰</span>
                  </div>
                  <div className={styles.phoneHero}>
                    <small>{t.phoneKicker}</small>
                    <h3>{t.phoneTitle}</h3>
                    <p>{t.phoneText}</p>
                    <span className={styles.phoneCta}>{t.phoneCta}</span>
                  </div>
                  <div className={styles.phoneServices}>
                    <small>{t.phoneServices}</small>
                    {t.phoneRows.map(([name, duration]) => (
                      <div key={name}>{name}<span>{duration}</span></div>
                    ))}
                  </div>
                </div>
              </article>
              <p className={styles.stageNote}>{t.stageNote}</p>
            </div>
          </div>
        </section>

        {/* Honest proof strip — capabilities, not invented numbers */}
        <section className={styles.proof} aria-label={isArabic ? "قدرات المنصة" : "Platform capabilities"}>
          <div className={`${styles.wrap} ${styles.proofInner}`}>
            {t.proof.map((item, index) => {
              const Icon = proofIcons[index] ?? BadgeCheck;
              return <span key={item}><Icon size={19} aria-hidden="true" />{item}</span>;
            })}
          </div>
        </section>

        {/* Features */}
        <section className={styles.section} id="features" data-section="benefits">
          <div className={styles.wrap}>
            <div className={styles.head}>
              <p className={styles.kicker}>{t.featuresKicker}</p>
              <h2>{t.featuresTitle}</h2>
              <p>{t.featuresLead}</p>
            </div>
            <div className={styles.featureGrid}>
              {t.features.map(([title, text], index) => {
                const Icon = featureIcons[index] ?? BadgeCheck;
                return (
                  <article className={styles.feature} key={title}>
                    <div className={styles.featureIcon}><Icon size={25} aria-hidden="true" /></div>
                    <h3>{title}</h3>
                    <p>{text}</p>
                    {index === 5 && <span className={styles.honest}>{t.reminderHonest}</span>}
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        {/* How it works + managed setup */}
        <section className={`${styles.section} ${styles.sectionAlt}`} id="how-it-works">
          <div className={styles.wrap}>
            <div className={styles.head}>
              <p className={styles.kicker}>{t.howKicker}</p>
              <h2>{t.howTitle}</h2>
            </div>
            <div className={styles.steps}>
              {t.steps.map(([title, text], index) => (
                <article className={styles.step} key={title}>
                  <span className={styles.stepNum} aria-hidden="true">{index + 1}</span>
                  <h3>{title}</h3>
                  <p>{text}</p>
                </article>
              ))}
            </div>
            <div className={styles.managed}>
              <div className={styles.managedText}>
                <h3>{t.managedTitle}</h3>
                <p>{t.managedText}</p>
              </div>
              {managedHref ? (
                <a className={styles.btnLime} href={managedHref} target="_blank" rel="noreferrer">
                  <MessageCircle size={19} aria-hidden="true" />{managedLabel}
                </a>
              ) : (
                <a className={styles.btnLime} href="/signup/">
                  {managedLabel}<ArrowUpLeft size={18} aria-hidden="true" />
                </a>
              )}
            </div>
          </div>
        </section>

        {/* Templates — every card opens the honest live demo */}
        <section className={styles.section} id="templates">
          <div className={styles.wrap}>
            <div className={`${styles.head} ${styles.headCenter}`}>
              <p className={styles.kicker}>{t.templatesKicker}</p>
              <h2>{t.templatesTitle}</h2>
              <p>{t.templatesLead}</p>
            </div>
            <div className={styles.templateGrid}>
              {t.templateCards.map(([name, text, artLine], index) => (
                <a
                  className={styles.templateCard}
                  key={name}
                  href="/s/atelier-09"
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`${name} — ${t.liveExample}`}
                >
                  <div className={`${styles.templateArt} ${templateArtClasses[index]}`} aria-hidden="true">
                    <small dir="ltr">{name.toUpperCase()}</small>
                    <b>{artLine}</b>
                  </div>
                  <div className={styles.templateBody}>
                    <h3>{name}</h3>
                    <p>{text}</p>
                    <span className={styles.liveBadge}><i aria-hidden="true" />{t.templateExampleBadge}</span>
                  </div>
                </a>
              ))}
            </div>
            <p className={styles.templateNote}>{t.templatesNote}</p>
          </div>
        </section>

        {/* Pricing — every number from lib/plans.mjs */}
        <section className={`${styles.section} ${styles.sectionSage}`} id="pricing">
          <div className={styles.wrap}>
            <div className={`${styles.head} ${styles.headCenter}`}>
              <p className={styles.kicker}>{t.pricingKicker}</p>
              <h2>{t.pricingTitle}</h2>
              <p>{t.pricingLead}</p>
            </div>
            <p className={styles.trialBanner}>
              <BadgeCheck size={21} aria-hidden="true" />{t.trialBanner}
            </p>
            <div className={styles.planGrid}>
              {PLANS.map((plan) => {
                const featured = plan.key === featuredKey;
                return (
                  <article
                    className={featured ? `${styles.plan} ${styles.planFeatured}` : styles.plan}
                    key={plan.key}
                  >
                    {featured && <span className={styles.planTag}>{t.featuredTag}</span>}
                    <h3>{isArabic ? plan.name_ar : plan.name_en}</h3>
                    <p className={styles.planFor}>{t.planFor[plan.key] ?? ""}</p>
                    <div className={styles.price}>
                      <b>{plan.price_sar_monthly}</b>
                      <span>{t.perMonth}</span>
                    </div>
                    <p className={styles.vat}>{t.vatIncluded}</p>
                    <ul>
                      <li>
                        <Users size={18} aria-hidden="true" />
                        <span><b>{t.specialistLine(plan.max_specialists)}</b></span>
                      </li>
                      <li>
                        <Scissors size={18} aria-hidden="true" />
                        <span>{t.servicesLine(plan.max_active_services, plan.services_unlimited)}</span>
                      </li>
                      <li>
                        <Globe2 size={18} aria-hidden="true" />
                        <span>{t.salonsLine(plan.max_salons)}</span>
                      </li>
                      {plan.premium_templates && (
                        <li>
                          <Sparkles size={18} aria-hidden="true" />
                          <span>{t.premiumTemplateLine}</span>
                        </li>
                      )}
                    </ul>
                    <a className={featured ? styles.btnPrimary : styles.btnGhost} href="/signup/">
                      {t.planCta}
                    </a>
                  </article>
                );
              })}
            </div>

            <div className={styles.sharedFeatures}>
              <h3>{t.sharedFeaturesTitle}</h3>
              <ul>
                {(PLANS[0]?.features ?? []).map((feature) => (
                  <li key={feature.en}>
                    <Check size={18} aria-hidden="true" />
                    {isArabic ? feature.ar : feature.en}
                  </li>
                ))}
              </ul>
            </div>

            <div className={styles.activation}>
              <div className={styles.activationIcon}><Wallet size={27} aria-hidden="true" /></div>
              <div className={styles.activationText}>
                <h3>{t.activationTitle}</h3>
                <p>{t.activationText}</p>
                <p>{activationHref ? t.activationHonest : `${t.activationHonest} ${t.activationFallbackNote}`}</p>
              </div>
              {activationHref ? (
                <a className={styles.btnPrimary} href={activationHref} target="_blank" rel="noreferrer">
                  <MessageCircle size={19} aria-hidden="true" />{t.activationCta}
                </a>
              ) : (
                <a className={styles.btnPrimary} href="/signup/">
                  {t.activationFallbackCta}<ArrowUpLeft size={18} aria-hidden="true" />
                </a>
              )}
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section className={styles.section} id="faq">
          <div className={`${styles.wrap} ${styles.faqLayout}`}>
            <div className={styles.head}>
              <p className={styles.kicker}>{t.faqKicker}</p>
              <h2>{t.faqTitle}</h2>
            </div>
            <div className={styles.faqList}>
              {t.faqs.map(([question, answer], index) => (
                <article className={styles.faqItem} key={question}>
                  <h3>
                    <button
                      type="button"
                      aria-expanded={openFaq === index}
                      aria-controls={"homepage-faq-answer-" + index}
                      onClick={() => setOpenFaq(openFaq === index ? null : index)}
                    >
                      {question}
                      <ChevronDown size={20} aria-hidden="true" />
                    </button>
                  </h3>
                  {openFaq === index && <p id={"homepage-faq-answer-" + index}>{answer}</p>}
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Final CTA */}
        <section className={styles.wrap} data-section="final-cta" aria-labelledby="final-cta-title">
          <div className={styles.finalCta}>
            <h2 id="final-cta-title">{t.finalTitle}</h2>
            <p>{t.finalText}</p>
            <div className={styles.finalCtas}>
              <a className={styles.btnLime} href="/signup/">{t.finalPrimary}<ArrowUpLeft size={18} aria-hidden="true" /></a>
              <a className={styles.finalGhost} href="/s/atelier-09" target="_blank" rel="noreferrer">
                <CirclePlay size={19} aria-hidden="true" />{t.finalSecondary}
              </a>
            </div>
          </div>
        </section>
      </main>

      <footer className={styles.footer}>
        <div className={`${styles.wrap} ${styles.footerInner}`}>
          <div>
            <Logo lang={lang} />
            <p>{t.footerText}</p>
            <p>
              {isArabic ? "الدعم عبر واتساب: " : "WhatsApp support: "}
              <a href={supportWhatsAppUrl(supportMessage(lang))} target="_blank" rel="noopener noreferrer">
                <bdi dir="ltr">{SUPPORT_WHATSAPP_DISPLAY}</bdi>
              </a>
              {" — "}{isArabic ? SUPPORT_HOURS.ar : SUPPORT_HOURS.en}
            </p>
          </div>
          <nav className={styles.footerNav} aria-label={isArabic ? "روابط الصفحة" : "Page links"}>
            {t.footerNav.map(([label, href]) => (
              <a key={href + label} href={href}>{label}</a>
            ))}
            {LEGAL_LINKS.map((link) => (
              <a key={link.href} href={isArabic ? link.href : `${link.href}?lang=en`}>
                {isArabic ? link.ar : link.en}
              </a>
            ))}
          </nav>
          <small className={styles.copyright}>© {new Date().getFullYear()} Menuun</small>
        </div>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <Suspense fallback={<main className="account-stage"><div className="account-card" role="status">Loading Menuun…</div></main>}>
      <AppContent />
    </Suspense>
  );
}
