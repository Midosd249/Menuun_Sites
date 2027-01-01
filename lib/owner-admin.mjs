// Owner command-center logic (pure, unit-tested): customer stage
// evaluation, stage-appropriate WhatsApp outreach copy, salon health,
// and phone masking for support mode. The database RPCs return raw
// facts; every judgement the admin sees is computed here so it can be
// tested without a database.

export const STAGES = [
  { key: "registered", ar: "سجّل ولم يؤكد بريده", en: "Registered, email unconfirmed" },
  { key: "confirmed", ar: "أكّد بريده ولم ينشئ صالوناً", en: "Confirmed, no salon yet" },
  { key: "salon_created", ar: "أنشأ صالوناً ولم يكمل الإعداد", en: "Salon created, setup incomplete" },
  { key: "setup_done", ar: "أكمل الخدمات والفريق ولم ينشر", en: "Services & team done, unpublished" },
  { key: "published", ar: "نشر ولم يصله حجز بعد", en: "Published, no booking yet" },
  { key: "first_booking", ar: "وصله أول حجز (تجربة)", en: "First booking received (trial)" },
  { key: "paid", ar: "عميل مدفوع", en: "Paying customer" },
  { key: "expired", ar: "انتهت تجربته/اشتراكه", en: "Trial/subscription expired" },
  { key: "frozen", ar: "مجمّد", en: "Frozen" },
  { key: "stale", ar: "راكد", en: "Stale" },
];

const DAY = 86400000;

// facts: { email_confirmed_at, salon_id, services_count, specialists_count,
// is_published, bookings_count, subscription_status, frozen,
// created_at, last_activity_at }
export function customerStage(facts, now = Date.now()) {
  const f = facts || {};
  if (f.frozen) return "frozen";
  const status = f.subscription_status || null;
  if (status === "active") return "paid";
  if (status === "expired" || status === "suspended") return "expired";
  if (!f.salon_id) return f.email_confirmed_at ? "confirmed" : "registered";
  const last = f.last_activity_at ? Date.parse(f.last_activity_at) : NaN;
  const stale = Number.isFinite(last) && now - last > 7 * DAY
    && !(f.bookings_count > 0);
  if (f.bookings_count > 0) return "first_booking";
  if (f.is_published) return stale ? "stale" : "published";
  if ((f.services_count || 0) > 0 && (f.specialists_count || 0) > 0) {
    return stale ? "stale" : "setup_done";
  }
  return stale ? "stale" : "salon_created";
}

export function stageLabel(key, ar = true) {
  const s = STAGES.find((x) => x.key === key);
  return s ? (ar ? s.ar : s.en) : key;
}

// Next helpful action for Ahmed per stage (what to say/do).
export function stageNextAction(key, ar = true) {
  const map = {
    registered: ["ذكّره بتأكيد بريده واعرض المساعدة", "Remind them to confirm email; offer help"],
    confirmed: ["شجّعه على إنشاء صالونه واعرض الإعداد المُدار", "Encourage salon creation; offer managed setup"],
    salon_created: ["ساعده يكمل الخدمات والفريق أو اعرض الإعداد المُدار", "Help finish services/team or offer managed setup"],
    setup_done: ["شجّعه على النشر ومشاركة رابط الحجز", "Encourage publishing and sharing the booking link"],
    published: ["اقترح مشاركة الرابط في إنستغرام/واتساب الصالون", "Suggest sharing the link on Instagram/WhatsApp"],
    first_booking: ["هنّئه بأول حجز وذكّره بموعد انتهاء التجربة", "Congratulate first booking; note trial end"],
    paid: ["اطمئن عليه قبل التجديد", "Check in before renewal"],
    expired: ["اعرض التجديد أو تمديداً قصيراً للتجربة", "Offer renewal or a short trial extension"],
    frozen: ["لا تواصل تسويقي — راجع سبب التجميد", "No marketing contact — review freeze reason"],
    stale: ["رسالة إعادة تنشيط ودودة مع عرض مساعدة", "Friendly reactivation message with help offer"],
  };
  const v = map[key] || ["تواصل ودود", "Friendly check-in"];
  return ar ? v[0] : v[1];
}

// WhatsApp deep link with a stage-appropriate ready message. Ahmed
// opens it himself — nothing is ever sent automatically.
export function whatsappOutreach({ phone, name, salonName, stage, ar = true }) {
  const digits = String(phone || "").replace(/\D/g, "");
  const intl = digits.startsWith("966") ? digits
    : digits.startsWith("0") ? "966" + digits.slice(1) : digits;
  if (intl.length < 11) return null;
  const who = (name || "").trim().split(/\s+/)[0] || "";
  const salon = (salonName || "").trim();
  const hello = ar
    ? `مرحباً${who ? " " + who : ""}، معك أحمد من Menuun للصالونات.`
    : `Hello${who ? " " + who : ""}, this is Ahmed from Menuun for Salons.`;
  const bodyAr = {
    registered: "رأيت أنك بدأت إنشاء حسابك ولم تؤكد بريدك بعد. هل واجهتك مشكلة؟ يسعدني أساعدك خطوة بخطوة حتى يجهز صالونك.",
    confirmed: "أهلاً بك في Menuun. خطوتك التالية إنشاء صالونك وإضافة خدماتك وفريقك — وإن رغبت نجهّزه لك بإعداد مُدار خلال 48 ساعة من اكتمال بياناتك.",
    salon_created: `بدأت إعداد ${salon || "صالونك"} ولم تكمله بعد. هل أساعدك في إضافة الخدمات والفريق؟ أو نجهّزه لك كاملاً بإعداد مُدار.`,
    setup_done: `${salon || "صالونك"} جاهز تقريباً — تبقّى النشر فقط ليبدأ استقبال الحجوزات. هل تريد أن أراجع معك قبل النشر؟`,
    published: `مبروك نشر ${salon || "صالونك"}! شارك رابط الحجز في إنستغرام وحالة واتساب ليصلك أول حجز. أي ملاحظة أنا جاهز.`,
    first_booking: `مبروك أول حجز في ${salon || "صالونك"}! كيف كانت التجربة؟ يسعدني أسمع ملاحظاتك قبل انتهاء التجربة.`,
    paid: `أهلاً بك، أطمئن على تجربتك مع Menuun في ${salon || "صالونك"}. أي شيء تحتاجه أنا جاهز.`,
    expired: `انتهت فترة تجربة ${salon || "صالونك"} في Menuun. هل تريد التجديد، أو تمديداً قصيراً لتكمل تقييمك؟`,
    stale: `اشتقنا لك في Menuun. هل توقفت عند خطوة معينة في إعداد ${salon || "صالونك"}؟ أقدر أكمل معك من حيث وقفت.`,
    frozen: "مرحباً، بخصوص حساب صالونك في Menuun — تواصل معي لنراجع وضعه معاً.",
  };
  const bodyEn = {
    registered: "I saw you started creating your account but have not confirmed your email yet. Happy to help step by step.",
    confirmed: "Welcome to Menuun. Next step is creating your salon — or we can set it up for you within 48 hours of complete details.",
    salon_created: `You started setting up ${salon || "your salon"} but have not finished. Shall I help with services and team?`,
    setup_done: `${salon || "Your salon"} is almost ready — only publishing remains to start receiving bookings.`,
    published: `Congrats on publishing ${salon || "your salon"}! Share the booking link to get your first booking.`,
    first_booking: `Congrats on the first booking at ${salon || "your salon"}! How was the experience?`,
    paid: `Checking in on your Menuun experience at ${salon || "your salon"}. Anything you need, I am here.`,
    expired: `Your Menuun trial for ${salon || "your salon"} has ended. Renew, or a short extension to finish evaluating?`,
    stale: `We miss you on Menuun. Stuck at a setup step for ${salon || "your salon"}? I can continue with you.`,
    frozen: "Hello, regarding your salon account on Menuun — let us review it together.",
  };
  const text = `${hello} ${(ar ? bodyAr : bodyEn)[stage] || (ar ? bodyAr.stale : bodyEn.stale)}`;
  return `https://wa.me/${intl}?text=${encodeURIComponent(text)}`;
}

// Salon health: alive / needs_push / stale with reasons.
export function salonHealth(facts, now = Date.now()) {
  const f = facts || {};
  const reasons = [];
  if (!f.is_published) reasons.push("unpublished");
  if (!(f.services_count > 0)) reasons.push("no_services");
  if (!(f.specialists_count > 0)) reasons.push("no_team");
  const last = f.last_activity_at ? Date.parse(f.last_activity_at) : NaN;
  const idleDays = Number.isFinite(last) ? Math.floor((now - last) / DAY) : null;
  if ((f.bookings_7d || 0) > 0) return { level: "alive", idleDays, reasons };
  if (idleDays != null && idleDays >= 7) return { level: "stale", idleDays, reasons };
  return { level: "needs_push", idleDays, reasons };
}

// Mask a client phone for support mode: keep country + last 2 digits.
export function maskPhone(phone) {
  const d = String(phone || "").replace(/\D/g, "");
  if (d.length < 4) return "•••";
  return `${d.slice(0, 3)}•••••${d.slice(-2)}`;
}

export function supportGrantState(grant, now = Date.now()) {
  if (!grant) return "none";
  if (grant.revoked_at) return "revoked";
  if (grant.expires_at && Date.parse(grant.expires_at) <= now) return "expired";
  return "active";
}

// CSV export (Excel-safe quoting; UI adds BOM for Arabic).
function csvCell(v) {
  const s = v == null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export function customersCsv(rows, ar = true) {
  const head = ar
    ? ["العميل", "البريد", "الجوال", "الصالون", "الرابط", "المدينة", "المرحلة", "الباقة", "حالة الاشتراك", "انتهاء التجربة", "انتهاء الفترة", "خدمات", "فريق", "حجوزات", "حجوزات 7 أيام", "حجوزات 30 يوماً", "تقييمات", "سجّل", "آخر نشاط", "آخر تواصل", "عدد التواصل", "ملاحظة"]
    : ["Customer", "Email", "Phone", "Salon", "Slug", "City", "Stage", "Plan", "Subscription", "Trial ends", "Period ends", "Services", "Team", "Bookings", "Bookings 7d", "Bookings 30d", "Reviews", "Joined", "Last activity", "Last contacted", "Contacts", "Note"];
  const lines = [head.join(",")];
  for (const c of rows || []) {
    lines.push([
      c.name, c.email, c.phone, c.salon_name, c.slug, c.city,
      stageLabel(c.stage || customerStage(c), ar), c.plan_key,
      c.subscription_status, c.trial_ends_at, c.current_period_end,
      c.services_count, c.specialists_count, c.bookings_count,
      c.bookings_7d, c.bookings_30d, c.reviews_count, c.created_at,
      c.last_activity_at, c.last_contacted_at, c.contact_count, c.note,
    ].map(csvCell).join(","));
  }
  return lines.join("\n");
}
export function paymentsCsv(rows, ar = true) {
  const head = ar
    ? ["رقم الفاتورة", "الباقة", "الأشهر", "المبلغ ر.س", "مرجع التحويل", "بداية الفترة", "نهاية الفترة", "مبطلة", "التاريخ"]
    : ["Invoice", "Plan", "Months", "Amount SAR", "Reference", "Period start", "Period end", "Voided", "Created"];
  const lines = [head.join(",")];
  for (const p of rows || []) {
    lines.push([p.invoice_number, p.plan_key, p.months, p.amount_sar,
      p.reference, p.period_start, p.period_end,
      p.voided_at ? (ar ? "نعم" : "yes") : "", p.created_at,
    ].map(csvCell).join(","));
  }
  return lines.join("\n");
}

// Why a customer needs attention (null = fine), for the action list.
export function attentionReason(c, now = Date.now()) {
  if (!c) return null;
  if (c.support_active) return "support";
  if (["registered", "confirmed", "salon_created", "setup_done"].includes(c.stage)) return "incomplete";
  if (c.stage === "stale") return "stale";
  if (c.stage === "expired") return "expired";
  const end = c.trial_ends_at ? Date.parse(c.trial_ends_at) : NaN;
  if (Number.isFinite(end) && end > now && end - now < 3 * DAY && c.stage !== "paid") return "trial_ending";
  return null;
}

// Platform-owner shortcut visibility: only Ahmed's admin account sees
// the «إدارة المنصة» link inside his salon studio. This is a display
// convenience only — /admin itself stays guarded server-side by the
// is_platform_admin RPC, so hiding/showing the link grants nothing.
export const PLATFORM_OWNER_EMAIL = "ahmed16060080@gmail.com";
export function isPlatformOwnerEmail(email) {
  return String(email || "").trim().toLowerCase() === PLATFORM_OWNER_EMAIL;
}
