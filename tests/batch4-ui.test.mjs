import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const exists = (path) => existsSync(new URL(`../${path}`, import.meta.url));

const PAGE = "app/booking/[token]/page.tsx";
const MANAGE = "app/booking/[token]/manage-booking.tsx";
const MANAGE_DATA = "app/booking/[token]/manage-data.tsx";
const MANAGE_CSS = "app/booking/[token]/manage.module.css";
const REMINDERS = "app/owner/reminders.tsx";
const REMINDERS_DATA = "app/owner/reminders-data.tsx";
const BOOKING_FORM = "app/s/[slug]/booking-form.tsx";

test("batch 4 client page files exist; token page is private by construction", () => {
  for (const f of [PAGE, MANAGE, MANAGE_DATA, MANAGE_CSS, REMINDERS, REMINDERS_DATA]) {
    assert.ok(exists(f), `missing ${f}`);
  }
  const page = read(PAGE);
  // No indexing, no caching, no Referer leak of the token.
  assert.match(page, /index:\s*false/);
  assert.match(page, /follow:\s*false/);
  assert.match(page, /nocache:\s*true/);
  assert.match(page, /referrer:\s*"no-referrer"/);
  assert.match(page, /force-dynamic/);
  // robots.txt also keeps crawlers away from manage links.
  assert.ok(read("app/robots.ts").includes('"/booking/"'));
  // The token is never echoed into markup or storage by the UI.
  const manage = read(MANAGE);
  assert.ok(!/localStorage|sessionStorage/.test(manage), "token must not be stored");
  assert.ok(manage.includes('rel="noreferrer'), "external links must not leak the token");
});

test("manage adapter speaks the fixed RPC contract and degrades honestly", () => {
  const data = read(MANAGE_DATA);
  for (const rpc of [
    "get_managed_appointment",
    "get_managed_slots",
    "cancel_managed_appointment",
    "reschedule_managed_appointment",
  ]) assert.ok(data.includes(rpc), `adapter must call ${rpc}`);
  assert.match(data, /p_token/);
  assert.match(data, /p_reason/);
  assert.match(data, /p_starts_at/);
  assert.match(data, /p_date/);
  // { ok:false, error } payloads surface as classified errors.
  assert.match(data, /row\.ok === false/);
  for (const code of [
    "MANAGE_LINK_INVALID", "MANAGE_LINK_RATE_LIMITED",
    "NOTICE_PERIOD_PASSED", "APPOINTMENT_CONFLICT",
  ]) assert.ok(data.includes(code), `missing error code ${code}`);
  assert.match(data, /isMissingBackend/);
  assert.match(data, /"unavailable"/);
  // Link building delegates to the shared backend lib.
  assert.ok(data.includes('from "@/lib/manage-link.mjs"'));
  assert.match(data, /buildManageLink/);
  // Policy math: self-service only outside the notice window.
  assert.match(data, /canSelfCancel/);
  assert.match(data, /canSelfReschedule/);
});

test("client page covers every state in Arabic and English, no data on bad token", () => {
  const manage = read(MANAGE);
  for (const label of [
    "موعدي · إدارة الحجز", "رقم الحجز", "إعادة الجدولة", "إلغاء الموعد",
    "سبب الإلغاء (اختياري)", "تأكيد الإلغاء", "اختر وقتاً جديداً",
    "الأوقات المعروضة متاحة فعلياً", "تم إلغاء موعدك", "تم تغيير موعدك",
    "موعد مكتمل", "انتهى هذا الموعد", "هذا الموعد ملغي",
    "الرابط غير صالح أو منتهٍ", "استُبدل هذا الرابط",
    "الخدمة غير مفعّلة بعد", "جارٍ تحميل موعدك",
    "My appointment · Manage booking", "Booking code", "Reschedule",
    "Cancel appointment", "Cancellation reason (optional)",
    "Confirm cancellation", "Choose a new time",
    "Your appointment is cancelled", "Your appointment was moved",
    "Appointment completed", "This appointment has passed",
    "This link is invalid or expired", "Not activated yet",
    "Loading your appointment",
  ]) assert.ok(manage.includes(label), `manage page missing ${label}`);
  // Outside the policy window: honest explanation + direct contact.
  assert.ok(manage.includes("outsideWindow"));
  assert.ok(manage.includes("اتصال بالصالون") && manage.includes("Call the salon"));
  // Slots come from the real RPC, chosen from a day strip.
  assert.match(manage, /loadSlots/);
  assert.match(manage, /dayStrip/);
  // Privacy warning is part of the page.
  assert.ok(manage.includes("لا تشاركه مع أحد"));
});

test("public booking confirmation shows the manage link with copy/WhatsApp/save", () => {
  const form = read(BOOKING_FORM);
  // New RPC first, legacy fallback only when it does not exist yet.
  assert.ok(form.includes("request_salon_appointment_with_manage_link"));
  assert.ok(form.includes('"request_salon_appointment"'));
  assert.match(form, /PGRST202/);
  for (const label of [
    "رابط إدارة موعدك الخاص", "فتح موعدي", "نسخ الرابط", "نُسخ الرابط",
    "حفظ لنفسك عبر واتساب", "حفظ لنفسك…", "إضافة إلى التقويم",
    "من ترسل إليه هذا الرابط يستطيع عرض موعدك",
    "Your private manage link", "Open my appointment", "Copy link",
    "Save for yourself on WhatsApp", "Save for yourself…", "Add to calendar",
    "anyone you forward it to can view, reschedule or cancel",
  ]) assert.ok(form.includes(label), `booking form missing ${label}`);
  assert.ok(form.includes("https://wa.me/?text="), "WhatsApp share link");
  assert.ok(form.includes("navigator.clipboard"), "copy button");
  assert.ok(form.includes("text/calendar"), ".ics save");
  // Price + duration visible at selection time, not only after booking.
  assert.match(form, /selectionSummary/);
  assert.match(form, /selectedService\.duration_minutes/);
  // Announced cancellation policy before booking (when known).
  assert.match(form, /policyLine/);
  assert.ok(form.includes("سياسة الإلغاء والتغيير"));
  assert.ok(form.includes("Cancellation policy"));
  // The public page reads the dedicated policy RPC (never phantom
  // salons columns), degrading pre-migration.
  const salonPage = (read("app/s/[slug]/page.tsx") + read("app/s/[slug]/public-salon-view.tsx"));
  assert.ok(salonPage.includes("get_public_salon_policy"));
  assert.ok(!salonPage.includes('.select("cancel_notice_hours'));
  assert.ok(salonPage.includes("cancelNoticeHours={policy.cancel_notice_hours}"));
  // .ics comes from the lib (escaping/folding, no manage link inside).
  assert.ok(form.includes("buildAppointmentIcs"));
  assert.ok(!form.includes("DESCRIPTION:${"), "no hand-built .ics lines");
  // No link/token aliases are trusted from the booking response.
  assert.ok(!form.includes('"manage_url"'));
  assert.ok(!form.includes("manageLink:"));
});

test("studio: due reminders queue is manual-only, rotate-then-send, with sent log", () => {
  const ui = read(REMINDERS);
  const data = read(REMINDERS_DATA);
  for (const rpc of [
    "list_due_reminders", "mark_reminder_sent",
    "rotate_appointment_manage_token",
    "get_salon_client_policy", "update_salon_client_policy",
  ]) assert.ok(data.includes(rpc), `reminders adapter must call ${rpc}`);
  for (const label of [
    "تذكيرات مستحقة", "قبل ٢٤ ساعة", "قبل ساعتين",
    "تجهيز رسالة واتساب", "إرسال عبر واتساب", "تعليم كأُرسل",
    "سجل التذكيرات المُرسلة",
    "Due reminders", "24 hours before", "2 hours before",
    "Prepare WhatsApp message", "Send on WhatsApp", "Mark as sent",
    "Sent reminders log",
  ]) assert.ok(ui.includes(label), `reminders UI missing ${label}`);
  // Never claim automatic sending anywhere in batch-4 UI copy.
  for (const f of [REMINDERS, MANAGE, BOOKING_FORM]) {
    const src = read(f);
    assert.ok(!/تُرسل تلقائياً(?! أبداً)|يرسل تلقائياً|sent automatically(?!.*never)/.test(src)
      || src.includes("لا تُرسل التذكيرات تلقائياً أبداً"), `${f} must not claim auto-send`);
    assert.ok(!/automatic(ally)? (reminder|message|sending) (is|are) (on|enabled)/i.test(src));
  }
  assert.ok(ui.includes("لا تُرسل التذكيرات تلقائياً أبداً"));
  assert.ok(ui.includes("never sent automatically"));
  // H6 (batch 8): reminder link is separate; original keeps working.
  assert.ok(ui.includes("رابط العميل الأصلي يبقى يعمل"));
  // Mounted in the overview action queues.
  const page = read("app/owner/page.tsx");
  assert.match(page, /<DueRemindersPanel/);
});

test("studio: policy settings with template preview and validation", () => {
  const ui = read(REMINDERS);
  for (const label of [
    "سياسات الحجز والتذكيرات", "مهلة الإلغاء", "مهلة إعادة الجدولة",
    "تفعيل التذكيرات المستحقة", "نص رسالة التذكير", "معاينة حية",
    "حفظ السياسات",
    "Booking & reminder policies", "Cancellation notice",
    "Reschedule notice", "Enable due reminders",
    "Reminder message text", "Live preview", "Save policies",
  ]) assert.ok(ui.includes(label), `policy settings missing ${label}`);
  for (const ph of ["{client_name}", "{salon_name}", "{service}", "{date}", "{time}", "{manage_link}"]) {
    // Placeholders come from the shared lib; the UI renders them as chips.
    assert.ok(read(REMINDERS_DATA).includes("TEMPLATE_PLACEHOLDERS"));
    assert.ok(ui.includes("TEMPLATE_PLACEHOLDERS"), `placeholder chips missing (${ph})`);
  }
  assert.match(ui, /validatePolicies/);
  // Settings tab section exists end-to-end (nav lib + page).
  assert.ok(read("lib/owner-tabs.mjs").includes('"policies"'));
  const page = read("app/owner/page.tsx");
  assert.match(page, /<BookingPolicySettings/);
  assert.ok(page.includes("السياسات والتذكيرات"));
  assert.ok(page.includes("Policies & reminders"));
});

test("studio: manage-link copy/rotate inside the appointment sheet", () => {
  const ui = read(REMINDERS);
  for (const label of [
    "رابط إدارة الموعد", "إصدار رابط جديد (تدوير)", "نسخ الرابط",
    "إرسال للعميل عبر واتساب", "سيتوقف الرابط الحالي عن العمل فوراً",
    "Appointment manage link", "Issue a new link (rotate)", "Copy link",
    "Send to client on WhatsApp",
  ]) assert.ok(ui.includes(label), `manage-link section missing ${label}`);
  const sheet = read("app/owner/appointments-sheet.tsx");
  assert.match(sheet, /<ManageLinkSection/);
  // Specialists never see the manage link (masked-phone role).
  assert.match(sheet, /role !== "specialist"/);
});

test("batch 4 CSS: ticket + studio layers, 44px targets, contrast pairs", () => {
  const css = read(MANAGE_CSS);
  assert.match(css, /\.ticketHead/);
  assert.match(css, /--brand-800/);
  assert.match(css, /--brass/);
  assert.match(css, /\.btnPrimary[\s\S]*?min-height:\s*52px/);
  assert.match(css, /\.slotBtn\s*\{[^}]*min-height:\s*56px/);
  assert.match(css, /\.dayChip\s*\{[^}]*min-height:\s*64px/);
  const globals = read("app/globals.css");
  assert.ok(globals.includes("BATCH 4 REMINDERS"), "batch 4 CSS layer marker");
  const layer = globals.slice(globals.indexOf("BATCH 4 REMINDERS"));
  assert.match(layer, /\.rem-card\{/);
  assert.match(layer, /min-height:48px/);
  assert.match(layer, /@media\(max-width:760px\)/);
  // Status pill text/background pairs meet 4.5:1 (batch-2 tokens).
  const pairs = [
    ["#7A4D0E", "#FBECD0"], // pending
    ["#1F5C3D", "#E2F0E4"], // confirmed
    ["#9C3427", "#FBE9E4"], // cancelled
    ["#2A5678", "#E4EEF4"], // completed
    ["#3E4A41", "#EFE9DC"], // expired
  ];
  const lum = (hex) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  for (const [fg, bg] of pairs) {
    const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a);
    assert.ok((hi + 0.05) / (lo + 0.05) >= 4.5, `${fg} on ${bg} below 4.5:1`);
  }
});

test("batch 4 security review UI: headers, token shape, role gate, B3 flow", () => {
  const config = read("next.config.ts");
  assert.ok(config.includes('source: "/booking/:token"'));
  assert.ok(config.includes('"private, no-store, max-age=0"'));
  assert.ok(config.includes('"X-Robots-Tag"'));
  assert.ok(config.includes("noindex, nofollow, noarchive"));
  const middleware = read("middleware.ts");
  assert.ok(middleware.includes("applyBookingHeaders"));
  assert.ok(middleware.includes('"X-Robots-Tag"'));
  const page = read(PAGE);
  assert.ok(page.includes("isManageTokenShape"));
  assert.ok(
    page.indexOf("isManageTokenShape") < page.indexOf("decodeURIComponent") ||
      page.includes("Validate the token shape BEFORE decoding"),
  );
  // Role gate: specialist never mounts reminders/policies panels.
  const owner = read("app/owner/page.tsx");
  assert.ok(owner.includes("canFrontDesk"));
  assert.match(owner, /canFrontDesk && \(\s*<DueRemindersPanel/);
  assert.match(owner, /settingsSection === "policies" && canFrontDesk/);
  // B3: explicit per-card confirmation, prepared link to copy,
  // mark-sent locked until WhatsApp opened or override confirmed.
  const ui = read(REMINDERS);
  for (const label of [
    "رابط العميل الأصلي يبقى يعمل كما هو",
    "نعم، جهّز الرسالة",
    "رابط العميل الجديد (جاهز للنسخ)",
    "يُفعَّل «تعليم كأُرسل» بعد فتح واتساب",
    "تعليم كأُرسل دون فتح واتساب",
    "the client's original link keeps working",
    "Mark as sent without opening WhatsApp",
  ]) assert.ok(ui.includes(label), `B3 UI missing ${label}`);
  assert.match(ui, /disabled=\{marking === keyOf\(r\) \|\| !isOpened\}/);
  assert.ok(ui.includes("confirmingPrepare"));
  assert.ok(ui.includes("confirmingOverride"));
  // Policy fields: empty never becomes 0, >168 never clipped,
  // custom offsets visible/removable, full sample preview link.
  assert.ok(ui.includes("cancelText") && ui.includes("rescheduleText"));
  assert.ok(!ui.includes("Math.min(168"), "no silent clipping");
  assert.ok(ui.includes("noticeInvalid"));
  assert.ok(ui.includes("...policies.reminderOffsetsHours"));
  assert.ok(ui.includes('"a".repeat(43)'));
  // Sheet message values are sanitized; rotation event highlighted.
  assert.ok(ui.includes("sanitizeTemplateValue(customerName)"));
  const sheet = read("app/owner/appointments-sheet.tsx");
  assert.ok(sheet.includes("manage_token_rotated"));
  assert.ok(sheet.includes("appt-event-highlight"));
  assert.ok(sheet.includes("تدوير رابط الإدارة"));
  // Notification kinds localized.
  const loc = read("app/owner/notification-localization.mjs");
  assert.ok(loc.includes("appointment_client_cancelled"));
  assert.ok(loc.includes("appointment_client_rescheduled"));
  assert.ok(loc.includes("ألغى العميل موعده عبر الرابط"));
});

test("batch 4 visual fixes: shell grid, contrast box, dead-end, launcher", () => {
  const css = read(MANAGE_CSS);
  assert.match(css, /grid-template-columns:\s*minmax\(0, 1fr\)/);
  assert.match(css, /\.shell > \* \{ min-width: 0; \}/);
  const manage = read(MANAGE);
  // Invalid link has exits, outside-window hint is conditional,
  // time range is bidi-isolated.
  assert.ok(manage.includes("حجز موعد جديد"));
  assert.ok(manage.includes("invalidContactHint"));
  assert.match(manage, /canSelfCancel\(appt\) \|\| canSelfReschedule\(appt\)\) && \(\s*<p className=\{styles\.panelHint\}>\{t\.manageHint\}/);
  // Audit 2026-12-30: the WHOLE range is one isolate in page direction
  // (per-time ltr isolates read as mixed-direction in Arabic).
  assert.ok(manage.includes('<bdi dir={lang === "ar" ? "rtl" : "ltr"}>'));
  const pub = read("app/s/[slug]/public-salon.module.css");
  assert.match(pub, /\.manageLinkBox\{[^}]*background:#FFFCF5;color:#1B211D/);
  assert.match(pub, /\.manageLinkBox h4\{[^}]*color:#1B382E/);
  assert.match(pub, /\.bookingSuccess\{padding-bottom:104px\}/);
  const globals = read("app/globals.css");
  assert.match(globals, /\.rem-switch-row input\{width:44px;height:44px/);
});
