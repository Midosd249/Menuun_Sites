"use client";

// Menuun marketing page (batch 5 — activation & selling).
// Pricing, trial length, managed-setup label and the platform WhatsApp
// contact come from lib/plans.mjs (the single source of truth owned by the
// plans module). No price or limit numbers are duplicated here; if the
// WhatsApp number is absent the activation CTA degrades honestly to signup
// instead of linking to a fabricated number.

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  PLANS, TRIAL_DAYS, MANAGED_SETUP,
  buildActivationWhatsAppMessage, buildPlatformWhatsAppUrl,
} from "@/lib/plans.mjs";
import {
  LEGAL_LINKS, SUPPORT_HOURS, SUPPORT_WHATSAPP_DISPLAY,
  supportMessage, supportWhatsAppUrl,
} from "@/lib/support.mjs";
import {
  ArrowUpLeft, BadgeCheck, BellRing, CalendarDays, Check,
  Link2, MessageCircle, Scissors,
  Sparkles, Users,
} from "lucide-react";
import dynamic from "next/dynamic";
import styles from "./marketing.module.css";

// Below-the-fold interactive sections load as a separate client chunk
// (ssr: false) so the marketing first load stays lean; headings, copy
// and CTAs around them still server-render, and fixed-height
// placeholders prevent layout shift while the chunk arrives.
const BookingSimulation = dynamic(
  () => import("./home-lazy").then((m) => m.BookingSimulation),
  { ssr: false, loading: () => <div style={{ minHeight: 560 }} aria-hidden="true" /> },
);
const TemplateShowcase = dynamic(
  () => import("./home-lazy").then((m) => m.TemplateShowcase),
  { ssr: false, loading: () => <div style={{ minHeight: 640 }} aria-hidden="true" /> },
);

type Language = "ar" | "en";

/* ------------------------------------------------------------------ */
/* Copy                                                                */
/* ------------------------------------------------------------------ */

const copy = {
  ar: {
    templateNames: ["المسرح", "لؤلؤة", "النصل", "المجلس"],
    nav: [
      ["جرّب الحجز", "#try-booking"],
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
      "حجز جماعي من شخصين إلى ستة",
      "رابط إدارة آمن للعميل",
      "إشعارات Push بالحجوزات الجديدة",
      "ولاء يكافئ عودة عملائك",
      "تقييمات موثقة من زيارات حقيقية",
      "تقارير وعمولات على المحصّل فعلياً",
      "لوحة دور للشاشة بلا أرقام هواتف",
      "رابط ورمز QR للمشاركة",
    ],
    heroChips: ["حجز جماعي · ٤ أشخاص", "Push: حجز جديد وصل", "لوحة الدور: التالي جاهز"],
    switchLabel: "بدّل القالب وشاهد الهاتف يتشكّل فوراً",
    previewNow: "المعاينة الحالية",
    previewTap: "اضغط لمعاينة هذا القالب",
    templatePreview: [
      ["ATELIER 09", "صالون رجالي", "احجز موعدك في دقيقة", "اختر الخدمة والمختص والوقت المناسب لك.", "احجز الآن", [["قص الشعر", "٤٥ دقيقة"], ["العناية باللحية", "٣٠ دقيقة"]]],
      ["LULUA", "صالون نسائي", "وقتكِ للعناية يبدأ هنا", "شعر وبشرة وأظافر بخصوصية كاملة.", "احجزي موعدك", [["قص وتصفيف", "٦٠ دقيقة"], ["عناية بالبشرة", "٤٥ دقيقة"]]],
      ["THE STAGE", "صالون · حضور جريء", "إطلالتك على المسرح", "قصّات عصرية وتصفيف يليق بمن يحب التميّز.", "احجز إطلالتك", [["قص عصري", "٤٠ دقيقة"], ["تصفيف مناسبات", "٥٠ دقيقة"]]],
      ["المجلس", "ضيافة ووقت يُحترم", "أهلاً بك في المجلس", "خدمات واضحة بالسعر والمدة، بلا انتظار.", "احجز موعدك", [["قص الشعر", "٤٥ دقيقة"], ["حلاقة كلاسيكية", "٣٠ دقيقة"]]],
    ],
    featuresKicker: "مميزات حقيقية، مبنية ومجرّبة",
    featuresTitle: "كل ما يحتاجه صالونك ليعمل بهدوء",
    featuresLead:
      "لا وعود مستقبلية: أدوات عاملة اليوم، من صفحة الحجز إلى تقويمك وسجل عملائك.",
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
      ["حجز جماعي من شخصين إلى ستة", "موعد واحد لمجموعة من شخصين إلى ستة، بلا مكالمات تنسيق."],
      ["إشعارات Push فورية", "إشعار على جهازك عند وصول حجز جديد، فلا يفوتك طلب."],
      ["لوحة دور لشاشة الانتظار", "ترتيب الدور على شاشة الصالون برمز أو اسم أول فقط — بلا أرقام هواتف ولا أسماء كاملة — مع نداء التالي وتقدير الانتظار."],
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
      ["هل يستطيع العملاء الحجز كمجموعة؟", "نعم، الحجز الجماعي يستوعب من شخصين إلى ستة أشخاص في موعد واحد، ويظهر في تقويمك كمجموعة واحدة بدل مواعيد متفرقة."],
      ["ماذا تعرض لوحة الدور لعملائي؟", "ترتيب الانتظار فقط، برمز قصير أو اسم أول إن فعّلت ذلك — لا أرقام هواتف ولا أسماء كاملة ولا أسعار على الشاشة العامة."],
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
} as const;

export type HomeCopy = (typeof copy)["ar"] | typeof import("./home-copy-en").copyEn;

const featureIcons = [Scissors, CalendarDays, Users, BadgeCheck, Link2, BellRing, Users, Sparkles, BadgeCheck, CalendarDays, Users, BellRing, BadgeCheck];
const proofIcons = [Users, Link2, BellRing, Sparkles, BadgeCheck, CalendarDays, BadgeCheck, Link2];


function Logo({ lang }: { lang: Language }) {
  const isArabic = lang === "ar";
  return (
    <Link className={styles.brand} href="/" aria-label={isArabic ? "الصفحة الرئيسية Menuun" : "Menuun home"}>
      <img
        src={isArabic ? "/assets/brand/menuun/final/menuun-logo-ar.svg" : "/assets/brand/menuun/final/menuun-logo-en.svg"}
        alt={isArabic ? "شعار Menuun" : "Menuun"}
        width={176}
        height={66}
      />
    </Link>
  );
}

const templateSkinClasses = [styles.skinBlade, styles.skinLulua, styles.skinStage, styles.skinMajlis];
const templateArtClasses = [styles.artForge, styles.artOasis, styles.artAtelier, styles.artMajlis];

/* Mini salon phone that reshapes itself per template skin (pure CSS). */
function TemplatePhone({ t, index, className }: { t: HomeCopy; index: number; className?: string }) {
  const [salon, kicker, title, text, cta, rows] = t.templatePreview[index];
  return (
    <article
      className={`${styles.phone} ${templateSkinClasses[index]} public-salon-preview ${className ?? ""}`}
      aria-label={t.liveExample}
      data-capability="opening-hours"
      key={index}
    >
      <div className={styles.phoneScreen}>
        <div className={styles.phoneTop}>
          <span className="homepage-public-monogram" dir="ltr">A.</span>
          <span dir="ltr">{salon}</span>
          <span aria-hidden="true">☰</span>
        </div>
        <div className={styles.phoneHero}>
          <small>{kicker}</small>
          <h3>{title}</h3>
          <p>{text}</p>
          <span className={styles.phoneCta}>{cta}</span>
        </div>
        <div className={styles.phoneServices}>
          <small>{t.phoneServices}</small>
          {rows.map(([name, duration]) => (
            <div key={name}>{name}<span>{duration}</span></div>
          ))}
        </div>
      </div>
    </article>
  );
}

function AppContent() {
  const [lang, setLang] = useState<Language>("ar");
  const [menuOpen, setMenuOpen] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [templateIdx, setTemplateIdx] = useState(0);
  const [enCopy, setEnCopy] = useState<HomeCopy | null>(null);
  const t: HomeCopy = lang === "en" && enCopy ? enCopy : copy.ar;
  const loadEnglish = () => {
    import("./home-copy-en").then((m) => setEnCopy(m.copyEn));
  };
  const isArabic = lang === "ar";

  // Initial language from the project-wide locale cookie (set by owner/public pages).
  useEffect(() => {
    const cookie = document.cookie.split("; ").find((entry) => entry.startsWith("menuun-locale="));
    if (cookie?.split("=")[1] === "en") { setLang("en"); loadEnglish(); }
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
    document.title = isArabic
      ? "Menuun — صفحة حجز وتقويم مواعيد لصالونات الحلاقة والصالونات النسائية"
      : "Menuun — Booking page and appointment calendar for barbershops and salons";
    const description = isArabic
      ? `صفحة صالون بهويتك وحجز مباشر وتقويم مواعيد وجدولة مختصين وسجل عملاء محمي. تجربة مجانية ${TRIAL_DAYS} يوماً بلا بطاقة، وأسعار معلنة نهائية.`
      : `A branded salon page with direct booking, an appointment calendar, specialist scheduling and a protected client record. ${TRIAL_DAYS}-day free trial, no card, published final pricing.`;
    document.querySelector('meta[name="description"]')?.setAttribute("content", description);
    document.querySelector('meta[property="og:title"]')?.setAttribute("content", document.title);
    document.querySelector('meta[property="og:description"]')?.setAttribute("content", description);
    document.querySelector('meta[property="og:locale"]')?.setAttribute("content", isArabic ? "ar_SA" : "en_US");
  }, [lang, isArabic]);

  useEffect(() => {
    if (!menuOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [menuOpen]);

  const toggleLang = () => {
    const next: Language = lang === "ar" ? "en" : "ar";
    if (next === "en") loadEnglish();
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
            <Link className={styles.loginLink} href="/login/">{t.login}</Link>
            <Link className={`${styles.btnPrimary} ${styles.btnSmall} ${styles.headerCta}`} href="/signup/">
              {t.headerCta}
            </Link>
            <button
              type="button"
              className={styles.menuButton}
              aria-label={menuOpen ? t.menuClose : t.menuOpen}
              aria-expanded={menuOpen}
              aria-controls="homepage-navigation"
              onClick={() => setMenuOpen(!menuOpen)}
            >
              <span aria-hidden="true" className={styles.menuGlyph}>{menuOpen ? "✕" : "☰"}</span>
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
                <Link className={styles.btnPrimary} href="/signup/">{t.primaryCta}<ArrowUpLeft size={18} aria-hidden="true" /></Link>
                <Link className={styles.btnGhost} href="/s/atelier-09" target="_blank" rel="noreferrer">
                  <Sparkles size={19} aria-hidden="true" />{t.demoCta}
                </Link>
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
              {t.heroChips.map((chip, index) => (
                <span key={chip} className={`${styles.floatChip} ${styles["floatChip" + index]}`} aria-hidden="true">
                  <i />{chip}
                </span>
              ))}
              <TemplatePhone t={t} index={templateIdx} />
              <div className={styles.switcher}>
                <span>{t.switchLabel}</span>
                <div role="group" aria-label={t.switchLabel}>
                  {t.templateCards.map(([name], index) => (
                    <button
                      key={name}
                      type="button"
                      aria-pressed={templateIdx === index}
                      className={templateIdx === index ? styles.switchOn : undefined}
                      onClick={() => setTemplateIdx(index)}
                    >
                      {name.split(" — ")[0]}
                    </button>
                  ))}
                </div>
              </div>
              <p className={styles.stageNote}>{t.stageNote}</p>
            </div>
          </div>
        </section>

        {/* Honest proof strip — capabilities, not invented numbers */}
        <section className={styles.proof} aria-label={isArabic ? "قدرات المنصة" : "Platform capabilities"}>
          <div className={styles.proofTrack}>
            {[false, true].map((duplicate) => (
              <div className={styles.proofInner} key={String(duplicate)} aria-hidden={duplicate || undefined}>
                {t.proof.map((item, index) => {
                  const Icon = proofIcons[index] ?? BadgeCheck;
                  return <span key={item}><Icon size={19} aria-hidden="true" />{item}</span>;
                })}
              </div>
            ))}
          </div>
        </section>

        <BookingSimulation lang={lang} />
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
                <Link className={styles.btnLime} href="/signup/">
                  {managedLabel}<ArrowUpLeft size={18} aria-hidden="true" />
                </Link>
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
            <TemplateShowcase t={t} templateIdx={templateIdx} onSelect={setTemplateIdx} Phone={TemplatePhone} artClasses={templateArtClasses} />
            <p className={styles.templateNote}>
              {t.templatesNote}{" "}
              <Link href="/s/atelier-09" target="_blank" rel="noreferrer">{t.demoCta}</Link>
            </p>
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
                        <BadgeCheck size={18} aria-hidden="true" />
                        <span>{t.salonsLine(plan.max_salons)}</span>
                      </li>
                      {plan.premium_templates && (
                        <li>
                          <Sparkles size={18} aria-hidden="true" />
                          <span>{t.premiumTemplateLine}</span>
                        </li>
                      )}
                    </ul>
                    <Link className={featured ? styles.btnPrimary : styles.btnGhost} href="/signup/">
                      {t.planCta}
                    </Link>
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
              <div className={styles.activationIcon}><BadgeCheck size={27} aria-hidden="true" /></div>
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
                <Link className={styles.btnPrimary} href="/signup/">
                  {t.activationFallbackCta}<ArrowUpLeft size={18} aria-hidden="true" />
                </Link>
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
                      <span aria-hidden="true" className={styles.faqChevron}>⌄</span>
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
              <Link className={styles.btnLime} href="/signup/">{t.finalPrimary}<ArrowUpLeft size={18} aria-hidden="true" /></Link>
              <Link className={styles.finalGhost} href="/s/atelier-09" target="_blank" rel="noreferrer">
                <Sparkles size={19} aria-hidden="true" />{t.finalSecondary}
              </Link>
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
              <Link key={link.href} href={isArabic ? link.href : `${link.href}?lang=en`}>
                {isArabic ? link.ar : link.en}
              </Link>
            ))}
          </nav>
          <small className={styles.copyright}>© {new Date().getFullYear()} Menuun</small>
        </div>
      </footer>
    </div>
  );
}

export default function App() {
  return <AppContent />;
}
