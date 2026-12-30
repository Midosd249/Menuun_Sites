import type { LegalDoc } from "./legal-page";

// Operational legal drafts (readiness close, 2026-12-30). Written to
// describe what the product actually does today: manual bank-transfer
// activation, no payment gateway, prices are final published amounts
// with no tax added on top and no VAT/ZATCA claim. Not legal advice;
// review with a lawyer before scaling beyond the first customers.

const UPDATED_AR = "آخر تحديث: 30 ديسمبر 2026";
const UPDATED_EN = "Last updated: 30 December 2026";

export const PRIVACY: { ar: LegalDoc; en: LegalDoc } = {
  ar: {
    title: "سياسة الخصوصية",
    updated: UPDATED_AR,
    intro:
      "تشرح هذه السياسة ما تجمعه منصة Menuun من بيانات، ولماذا، وكيف تحميها، وما حقوقك. تنطبق على أصحاب الصالونات وفرقهم وعلى عملاء الصالونات الذين يحجزون عبر صفحات الصالونات على المنصة.",
    sections: [
      {
        heading: "من نحن ودورنا",
        body: [
          "Menuun منصة سعودية لصفحات حجز الصالونات وإدارة المواعيد. بالنسبة لبيانات عملاء الصالون (الاسم ورقم الجوال وتفاصيل الموعد)، الصالون هو المتحكم في البيانات ونحن نعالجها نيابة عنه لتشغيل الحجز والتقويم وسجل العملاء. وبالنسبة لبيانات حساب صاحب الصالون، نحن المتحكم فيها.",
        ],
      },
      {
        heading: "ما البيانات التي نجمعها",
        body: [
          "بيانات حساب الصالون: البريد الإلكتروني وكلمة المرور (محفوظة مشفرة لدى مزود المصادقة، لا نراها)، وبيانات الصالون والخدمات والفريق وساعات العمل والصور التي يرفعها صاحب الصالون.",
          "بيانات حجز عميل الصالون: الاسم ورقم الجوال والخدمة والمختص والوقت، وأي ملاحظة يكتبها العميل عند الحجز. ملاحظات التفضيل أو الحساسية لا تُحفظ في سجل العميل إلا بموافقة صريحة مسجلة من العميل.",
          "بيانات تشغيلية محدودة: سجلات أخطاء تقنية بلا محتوى رسائل، وبيانات اشتراك الصالون ودفعاته اليدوية (المبلغ والتاريخ وطريقة الدفع) لتفعيل الاشتراك وإصدار إيصال بسيط.",
          "لا نجمع بيانات بطاقات دفع، ولا نطلب رقم هوية أو إقامة من عملاء الصالونات.",
        ],
      },
      {
        heading: "لماذا نستخدمها",
        body: [
          "لتشغيل الحجز والتقويم ورابط إدارة الموعد، ولتمكين الصالون من تأكيد المواعيد وإرسال التذكيرات بنفسه عبر واتساب، ولإدارة الاشتراكات والدعم، ولحماية المنصة من الإساءة (حدود على الحجوزات المتكررة).",
          "لا نبيع البيانات الشخصية ولا نؤجرها ولا نشاركها لأغراض تسويقية لأطراف ثالثة.",
        ],
      },
      {
        heading: "من يرى البيانات",
        body: [
          "بيانات عملاء صالون ما يراها فقط صاحب الصالون ومن يدعوه من فريقه بحسب دوره (مالك، مدير، استقبال، مختص)، وتُفرض هذه الصلاحيات في قاعدة البيانات نفسها. رابط إدارة الموعد خاص بالعميل: من يملكه يستطيع إدارة ذلك الموعد فقط.",
          "نستخدم مزودي بنية تحتية لتشغيل الخدمة (استضافة وقاعدة بيانات وبريد إلكتروني) يعالجون البيانات نيابة عنا لتشغيل المنصة فقط.",
        ],
      },
      {
        heading: "مدة الاحتفاظ",
        body: [
          "نحتفظ ببيانات الصالون وعملائه ما دام حساب الصالون قائماً. عند إغلاق الحساب أو طلب الحذف، نحذف البيانات أو نخفي هويتها خلال 30 يوماً، باستثناء ما يلزم الاحتفاظ به للسجلات المالية أو الالتزامات النظامية. النسخ الاحتياطية التشغيلية تُستبدل دورياً ولا تُستخدم إلا للاسترجاع عند عطل.",
        ],
      },
      {
        heading: "حقوقك",
        body: [
          "وفق نظام حماية البيانات الشخصية السعودي (PDPL) يحق لك طلب الاطلاع على بياناتك وتصحيحها وتصديرها وطلب حذفها أو تقييد معالجتها. عميل الصالون يطلب ذلك من الصالون مباشرة أو عبر قناة الدعم أدناه وسننسق مع الصالون؛ وصاحب الصالون يستطيع تصدير بيانات صالونه كاملة من الاستوديو في أي وقت، وطلب حذف حسابه عبر الدعم.",
          "نرد على طلبات الحقوق خلال 30 يوماً كحد أقصى بعد التحقق من الهوية بما يتناسب مع الطلب.",
        ],
      },
      {
        heading: "الحماية",
        body: [
          "صلاحيات وصول على مستوى الصفوف في قاعدة البيانات، روابط إدارة وتقييم مؤقتة وغير قابلة للتخمين، حدود إغراق على الحجز، وتشفير النقل (HTTPS). لا نظام آمن تماماً، لكننا لا نجمع ما لا نحتاجه أصلاً.",
        ],
      },
      {
        heading: "تعديلات هذه السياسة",
        body: [
          "عند تعديل جوهري سنحدّث تاريخ هذه الصفحة ونُعلم أصحاب الصالونات عبر المنصة أو واتساب قبل سريان التعديل بوقت معقول.",
        ],
      },
    ],
  },
  en: {
    title: "Privacy policy",
    updated: UPDATED_EN,
    intro:
      "This policy explains what data Menuun collects, why, how it is protected, and what your rights are. It applies to salon owners and their teams, and to salon clients who book through salon pages on the platform.",
    sections: [
      {
        heading: "Who we are and our role",
        body: [
          "Menuun is a Saudi platform for salon booking pages and appointment management. For salon client data (name, mobile number, appointment details), the salon is the data controller and we process it on the salon's behalf to run booking, the calendar and the client record. For salon owner account data, we are the controller.",
        ],
      },
      {
        heading: "What we collect",
        body: [
          "Salon account data: email and password (stored hashed by our auth provider; we never see it), plus the salon, services, team, opening hours and photos the owner enters.",
          "Salon client booking data: name, mobile number, service, specialist and time, and any note the client writes when booking. Preference or sensitivity notes are saved to the client record only with the client's recorded explicit consent.",
          "Limited operational data: technical error logs without message content, and salon subscription and manual payment records (amount, date, method) to activate subscriptions and issue a simple receipt.",
          "We do not collect payment card data, and we do not ask salon clients for national ID or iqama numbers.",
        ],
      },
      {
        heading: "Why we use it",
        body: [
          "To run booking, the calendar and the appointment manage link; to let the salon confirm appointments and send reminders itself via WhatsApp; to manage subscriptions and support; and to protect the platform from abuse (booking rate limits).",
          "We do not sell or rent personal data, and we do not share it for third-party marketing.",
        ],
      },
      {
        heading: "Who can see it",
        body: [
          "A salon's client data is visible only to the salon owner and team members they invite, according to role (owner, manager, receptionist, specialist), enforced in the database itself. An appointment manage link is private to that client: whoever holds it can manage that appointment only.",
          "We use infrastructure providers (hosting, database, email) who process data on our behalf solely to operate the platform.",
        ],
      },
      {
        heading: "Retention",
        body: [
          "We keep salon and client data while the salon account exists. On account closure or a deletion request, we delete or anonymise data within 30 days, except what must be kept for financial records or legal obligations. Operational backups rotate and are used only for recovery after a failure.",
        ],
      },
      {
        heading: "Your rights",
        body: [
          "Under the Saudi Personal Data Protection Law (PDPL) you may request access to, correction of, export of, deletion of, or restriction of processing of your data. Salon clients should ask the salon directly or use the support channel below and we will coordinate with the salon; salon owners can export their full salon data from the studio at any time and request account deletion via support.",
          "We respond to rights requests within 30 days at most, after proportionate identity verification.",
        ],
      },
      {
        heading: "Security",
        body: [
          "Row-level access policies in the database, unguessable expiring manage and review links, booking rate limits, and encrypted transport (HTTPS). No system is perfectly secure, but we do not collect what we do not need.",
        ],
      },
      {
        heading: "Changes to this policy",
        body: [
          "For material changes we will update this page's date and notify salon owners via the platform or WhatsApp a reasonable time before the change takes effect.",
        ],
      },
    ],
  },
};

export const TERMS: { ar: LegalDoc; en: LegalDoc } = {
  ar: {
    title: "شروط الاستخدام",
    updated: UPDATED_AR,
    intro:
      "باستخدامك منصة Menuun — بإنشاء حساب صالون أو الحجز عبر صفحة صالون — توافق على هذه الشروط وعلى سياسة الخصوصية وسياسة الاسترداد والإلغاء.",
    sections: [
      {
        heading: "الخدمة",
        body: [
          "توفر Menuun صفحة حجز عامة للصالون، وتقويم مواعيد وجدولة مختصين، وسجل عملاء، ورابط إدارة موعد للعميل، وأدوات تذكير يدوية عبر واتساب يرسلها الصالون بنفسه. المنصة لا تقدم خدمات الصالون نفسها؛ العلاقة التعاقدية لخدمة الصالون بين العميل والصالون.",
          "لا توجد بوابة دفع إلكتروني حالياً: اشتراك الصالون يُفعَّل بتحويل بنكي يدوي، وأي عربون يطلبه صالون من عملائه يُحوَّل إلى الصالون نفسه مباشرة وليس إلى المنصة، والمنصة ليست طرفاً في ذلك التحويل.",
        ],
      },
      {
        heading: "الحساب والمسؤولية",
        body: [
          "صاحب الصالون مسؤول عن صحة بيانات صالونه وخدماته وأسعاره وساعاته، وعن من يدعوه إلى فريقه وصلاحياتهم، وعن حماية كلمة مروره. الصور والمحتوى الذي ينشره الصالون مسؤوليته، ويقر بأن لديه حق نشره وموافقة من يظهر فيه عند الحاجة.",
          "يُمنع استخدام المنصة لحجوزات وهمية أو إغراق أو انتحال أو محتوى مخالف للأنظمة السعودية.",
        ],
      },
      {
        heading: "التجربة والاشتراك والأسعار",
        body: [
          "تبدأ الحسابات الجديدة بتجربة مجانية 14 يوماً بلا بطاقة. بعدها يُفعَّل الاشتراك الشهري بتحويل بنكي وإشعار عبر واتساب، ويبدأ من تأكيدنا استلام التحويل.",
          "الأسعار المعلنة بالريال السعودي هي السعر النهائي والمبلغ النهائي المطلوب تحويله؛ لا تُضاف فوقها أي مبالغ أخرى من المنصة. الإيصال الذي نصدره إيصال بسيط للاشتراك المدفوع بالتحويل، وليس فاتورة إلكترونية معتمدة من هيئة الزكاة والضريبة والجمارك (ZATCA). إن تغير وضعنا الضريبي أو الفوترة سنحدّث هذه الصياغة والأسعار المعلنة قبل أي تجديد.",
          "حدود كل خطة (المختصون والخدمات والصالونات) معلنة في صفحة الأسعار وتُطبق آلياً. عدم التجديد يوقف الحجز الإلكتروني بعد انتهاء الفترة المدفوعة، ولا يحذف بيانات الصالون فوراً.",
        ],
      },
      {
        heading: "حجوزات العملاء",
        body: [
          "حجز العميل عبر صفحة الصالون طلب موعد يخضع لتأكيد الصالون وسياساته (مهلة الإلغاء وإعادة الجدولة، وأي عربون يطلبه). رابط إدارة الموعد يتيح الإلغاء وإعادة الجدولة ضمن سياسة الصالون. نقاط الولاء مجاملة من الصالون لا مال ولا قيمة نقدية لها لدى المنصة.",
        ],
      },
      {
        heading: "التوفر وحدود المسؤولية",
        body: [
          "نسعى لتوفر عالٍ لكن الخدمة تُقدم كما هي دون ضمان خلوها من الانقطاع. لا نتحمل مسؤولية أضرار غير مباشرة أو فوات ربح ناتج عن انقطاع أو عن بيانات أدخلها الصالون أو عملاؤه، وفي كل الأحوال لا تتجاوز مسؤوليتنا تجاه صالون ما دفعه للمنصة في آخر ثلاثة أشهر، وذلك بالقدر الذي تسمح به الأنظمة.",
          "يحق لنا إيقاف حساب يخالف هذه الشروط أو يسيء استخدام المنصة، مع إشعار صاحبه متى أمكن.",
        ],
      },
      {
        heading: "الإنهاء والبيانات",
        body: [
          "يستطيع صاحب الصالون إلغاء اشتراكه في أي وقت؛ يسري الإلغاء من نهاية الفترة المدفوعة وفق سياسة الاسترداد. قبل الإغلاق يستطيع تصدير بيانات صالونه كاملة من الاستوديو. حذف البيانات بعد الإغلاق وفق سياسة الخصوصية.",
        ],
      },
      {
        heading: "القانون المطبق",
        body: [
          "تخضع هذه الشروط لأنظمة المملكة العربية السعودية، وأي نزاع يُحل ودياً أولاً عبر قناة الدعم، ثم أمام الجهات المختصة في المملكة.",
        ],
      },
    ],
  },
  en: {
    title: "Terms of use",
    updated: UPDATED_EN,
    intro:
      "By using Menuun — creating a salon account or booking through a salon page — you agree to these terms, the privacy policy, and the refund & cancellation policy.",
    sections: [
      {
        heading: "The service",
        body: [
          "Menuun provides a public salon booking page, appointment calendar and specialist scheduling, a client record, a client appointment manage link, and manual WhatsApp reminder tools the salon sends itself. The platform does not provide salon services; the contract for salon services is between the client and the salon.",
          "There is currently no online payment gateway: salon subscriptions are activated by manual bank transfer, and any deposit a salon asks its clients for is transferred directly to the salon itself, not to the platform, and the platform is not a party to that transfer.",
        ],
      },
      {
        heading: "Account and responsibility",
        body: [
          "The salon owner is responsible for the accuracy of salon, service, price and hours data, for who they invite to their team and their permissions, and for protecting their password. Photos and content a salon publishes are its responsibility; it confirms it has the right to publish them and the consent of anyone shown where needed.",
          "Fake bookings, flooding, impersonation, or content violating Saudi law are prohibited.",
        ],
      },
      {
        heading: "Trial, subscription and prices",
        body: [
          "New accounts start with a 14-day free trial, no card required. Afterwards the monthly subscription is activated by bank transfer plus a WhatsApp notice, starting when we confirm receipt.",
          "Published prices in Saudi riyals are the final amount to transfer; the platform adds nothing on top. The receipt we issue is a simple receipt for a bank-transfer subscription, not a ZATCA-certified e-invoice. If our tax or invoicing status changes, we will update this wording and the published prices before any renewal.",
          "Each plan's limits (specialists, services, salons) are published on the pricing page and enforced automatically. Non-renewal pauses online booking after the paid period ends; it does not immediately delete salon data.",
        ],
      },
      {
        heading: "Client bookings",
        body: [
          "A client booking through a salon page is an appointment request subject to the salon's confirmation and policies (cancellation and rescheduling notice, and any deposit it requires). The manage link allows cancellation and rescheduling within the salon's policy. Loyalty points are a courtesy from the salon, not money, and have no cash value with the platform.",
        ],
      },
      {
        heading: "Availability and liability",
        body: [
          "We aim for high availability but the service is provided as-is without a guarantee against interruption. We are not liable for indirect damages or lost profit arising from interruption or from data entered by the salon or its clients, and in all cases our liability to a salon does not exceed what it paid the platform in the last three months, to the extent permitted by law.",
          "We may suspend an account that violates these terms or abuses the platform, notifying the owner where possible.",
        ],
      },
      {
        heading: "Termination and data",
        body: [
          "A salon owner may cancel their subscription at any time; cancellation takes effect at the end of the paid period under the refund policy. Before closure they can export their full salon data from the studio. Data deletion after closure follows the privacy policy.",
        ],
      },
      {
        heading: "Governing law",
        body: [
          "These terms are governed by the laws of the Kingdom of Saudi Arabia. Disputes are first addressed amicably via the support channel, then before the competent authorities in the Kingdom.",
        ],
      },
    ],
  },
};

export const REFUNDS: { ar: LegalDoc; en: LegalDoc } = {
  ar: {
    title: "سياسة الاسترداد والإلغاء",
    updated: UPDATED_AR,
    intro:
      "تنطبق هذه السياسة على اشتراكات الصالونات المدفوعة بتحويل بنكي يدوي. عربون العميل لدى الصالون — إن طلبه الصالون — تحويل بين العميل والصالون مباشرة، وتسري عليه سياسة الصالون المعلنة عند الحجز، لا هذه السياسة.",
    sections: [
      {
        heading: "قبل التفعيل",
        body: [
          "إذا حوّلت قيمة اشتراك ولم يُفعَّل حسابك بعد، تسترد المبلغ كاملاً بطلب عبر واتساب الدعم، ويُعاد إلى الحساب المحوِّل نفسه خلال 7 أيام عمل.",
        ],
      },
      {
        heading: "أول 7 أيام بعد التفعيل",
        body: [
          "إذا فُعِّل اشتراكك ولم يناسبك المنتج، اطلب الاسترداد خلال 7 أيام من التفعيل وسنعيد المبلغ كاملاً إلى الحساب المحوِّل خلال 7 أيام عمل، ويُغلق الاشتراك عندها. التجربة المجانية 14 يوماً قبل الدفع هي فرصتك الكاملة للتجربة بلا مخاطرة.",
        ],
      },
      {
        heading: "بعد 7 أيام",
        body: [
          "بعد أول 7 أيام لا يُسترد مبلغ الفترة الجارية، لكن تستطيع إلغاء التجديد في أي وقت ويستمر اشتراكك حتى نهاية الفترة المدفوعة دون أي مبلغ إضافي. لا توجد رسوم إلغاء.",
        ],
      },
      {
        heading: "أخطاء التحويل والمبالغ الزائدة",
        body: [
          "حوّلت مبلغاً زائداً أو مرتين؟ أبلغنا عبر الدعم مع إشعار التحويل، وسنعيد الفرق أو نمدد اشتراكك به — بخيارك — خلال 7 أيام عمل.",
        ],
      },
      {
        heading: "انقطاع من جهتنا",
        body: [
          "إذا تعطلت المنصة من جهتنا تعطيلاً جوهرياً متواصلاً يتجاوز 48 ساعة خلال فترة مدفوعة، نمدد اشتراكك بمدة التعطل أو نسترد لك قيمة المدة المتبقية — بخيارك.",
        ],
      },
      {
        heading: "كيف تطلب",
        body: [
          "راسل دعم واتساب من الرقم المسجل لصالونك مع اسم الصالون وتاريخ التحويل ومبلغه. نؤكد الاستلام خلال ساعات الدعم المعلنة، وننفذ الاسترداد إلى الحساب المحوِّل نفسه فقط حمايةً من الاحتيال.",
        ],
      },
    ],
  },
  en: {
    title: "Refund & cancellation policy",
    updated: UPDATED_EN,
    intro:
      "This policy applies to salon subscriptions paid by manual bank transfer. A client deposit with a salon — if the salon requires one — is a transfer between the client and the salon directly, governed by the salon's policy shown at booking, not this policy.",
    sections: [
      {
        heading: "Before activation",
        body: [
          "If you transferred a subscription amount and your account has not been activated yet, you get a full refund on request via WhatsApp support, returned to the same sending account within 7 working days.",
        ],
      },
      {
        heading: "First 7 days after activation",
        body: [
          "If your subscription was activated and the product is not right for you, request a refund within 7 days of activation and we will return the full amount to the sending account within 7 working days; the subscription then closes. The 14-day free trial before paying is your full risk-free chance to try it.",
        ],
      },
      {
        heading: "After 7 days",
        body: [
          "After the first 7 days the current period is not refundable, but you may cancel renewal at any time and your subscription continues until the end of the paid period with no extra charge. There are no cancellation fees.",
        ],
      },
      {
        heading: "Transfer mistakes and overpayment",
        body: [
          "Transferred too much, or twice? Tell support with the transfer notice and we will return the difference or extend your subscription by it — your choice — within 7 working days.",
        ],
      },
      {
        heading: "Outage on our side",
        body: [
          "If the platform is materially down on our side for a continuous period over 48 hours during a paid period, we extend your subscription by the outage length or refund the remaining period — your choice.",
        ],
      },
      {
        heading: "How to request",
        body: [
          "Message WhatsApp support from your salon's registered number with the salon name, transfer date and amount. We confirm receipt within published support hours, and refunds go only to the same sending account, as fraud protection.",
        ],
      },
    ],
  },
};
