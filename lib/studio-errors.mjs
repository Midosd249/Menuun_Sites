// One Arabic/English translation layer for database/RPC errors shown in
// the studio (audit M5). Raw Postgres text (table/constraint names,
// English internals) never reaches the owner; unknown errors get a
// generic message plus the stable code as a support reference.
const MESSAGES = {
  LOYALTY_NOT_ENABLED: ["برنامج الولاء غير مفعّل في صالونك بعد.", "Loyalty is not enabled for your salon yet."],
  LOYALTY_BELOW_REDEMPTION_MINIMUM: ["رصيد النقاط أقل من الحد الأدنى للاستبدال.", "The points balance is below the redemption minimum."],
  LOYALTY_INSUFFICIENT_BALANCE: ["رصيد النقاط لا يكفي لهذا الاستبدال.", "The points balance is not enough for this redemption."],
  LOYALTY_EARN_RULE_REQUIRED: ["فعّل قاعدة كسب واحدة على الأقل (لكل زيارة أو لكل ريال).", "Enable at least one earn rule (per visit or per SAR)."],
  INVALID_LOYALTY_SETTINGS: ["تحقق من إعدادات الولاء: القيم خارج النطاق المسموح.", "Check the loyalty settings: a value is out of range."],
  CLIENT_NOT_FOUND: ["لم نجد هذا العميل في صالونك.", "That client was not found in your salon."],
  SALON_ROLE_REQUIRED: ["دورك الحالي لا يسمح بهذا الإجراء.", "Your current role does not allow this action."],
  REVIEW_REQUIRES_COMPLETED_APPOINTMENT: ["رابط التقييم يُصدر لموعد مكتمل فقط.", "A review link can only be issued for a completed appointment."],
  REVIEW_ALREADY_SUBMITTED: ["هذا الموعد قُيّم من قبل.", "This appointment was already reviewed."],
  REVIEW_LINK_INVALID_OR_EXPIRED: ["رابط التقييم غير صالح أو منتهٍ. اطلب رابطاً جديداً من الصالون.", "This review link is invalid or expired. Ask the salon for a new one."],
  SELF_REVIEW_NOT_ALLOWED: ["لا يستطيع فريق الصالون تقييم صالونه.", "Salon team members cannot review their own salon."],
  REVIEW_HIDE_REASON_REQUIRED: ["إخفاء التقييم يتطلب سبباً موثقاً.", "Hiding a review requires a documented reason."],
  INVALID_REVIEW: ["تحقق من التقييم: النجوم بين 1 و5 والتعليق حتى 1000 حرف.", "Check the review: 1–5 stars, comment up to 1000 characters."],
  INVALID_REVIEW_REPLY: ["الرد يجب أن يكون بين 1 و1000 حرف.", "The reply must be 1–1000 characters."],
  REVIEW_NOT_FOUND: ["لم نجد هذا التقييم.", "That review was not found."],
  SALON_NOT_FOUND: ["لم نجد هذا الصالون.", "That salon was not found."],
  INVALID_REPORT_PERIOD: ["فترة التقرير غير صالحة (حتى 366 يوماً، والبداية قبل النهاية).", "The report period is invalid (up to 366 days, start before end)."],
  INVALID_COMMISSION_RULE: ["تحقق من قاعدة العمولة: النسبة بين 0 و100 أو مبلغ ثابت موجب.", "Check the commission rule: percent 0–100 or a positive fixed amount."],
  BARBER_NOT_FOUND: ["لم نجد هذا المختص.", "That specialist was not found."],
  SERVICE_NOT_FOUND: ["لم نجد هذه الخدمة.", "That service was not found."],
  COMMISSION_ENTRY_NOT_VOIDABLE: ["هذا البند لا يمكن إلغاؤه (مدفوع أو ملغي أصلاً).", "This entry cannot be voided (already paid or void)."],
  COMMISSION_VOID_REASON_REQUIRED: ["إلغاء بند العمولة يتطلب سبباً.", "Voiding a commission entry requires a reason."],
  BOOKING_RATE_LIMITED: ["طلبات كثيرة في وقت قصير. حاول بعد قليل.", "Too many requests in a short time. Try again shortly."],
  SALON_SUBSCRIPTION_INACTIVE: ["الحجز الإلكتروني متوقف لأن اشتراك الصالون غير نشط.", "Online booking is paused because the salon subscription is inactive."],
  MANAGE_LINK_INVALID: ["رابط إدارة الموعد غير صالح أو منتهٍ.", "This appointment manage link is invalid or expired."],
  APPOINTMENT_NOT_FOUND: ["لم نجد هذا الموعد.", "That appointment was not found."],
  INVALID_TIMEZONE: ["المنطقة الزمنية غير معروفة. اختر منطقة صحيحة مثل Asia/Riyadh.", "Unknown timezone. Pick a valid one such as Asia/Riyadh."],
};
export function studioErrorMessage(error, lang = "ar") {
  const raw = String(error?.message || error || "");
  const code = (raw.match(/[A-Z][A-Z0-9_]{3,}/) || [])[0] || "";
  const hit = MESSAGES[code];
  if (hit) return lang === "en" ? hit[1] : hit[0];
  if (/permission denied|row-level security|42501/i.test(raw) || error?.code === "42501") {
    return lang === "en" ? "Your current role does not allow this action." : "دورك الحالي لا يسمح بهذا الإجراء.";
  }
  if (/duplicate key|unique constraint|23505/i.test(raw) || error?.code === "23505") {
    return lang === "en" ? "This already exists — refresh and check before retrying." : "هذا موجود أصلاً — حدّث الصفحة وتحقق قبل إعادة المحاولة.";
  }
  if (/foreign key|23503/i.test(raw) || error?.code === "23503") {
    return lang === "en" ? "A linked record is missing or was removed. Refresh and try again." : "سجل مرتبط مفقود أو حُذف. حدّث الصفحة وحاول مجدداً.";
  }
  if (/check constraint|23514/i.test(raw) || error?.code === "23514") {
    return lang === "en" ? "A value is outside the allowed range. Check the fields and retry." : "قيمة خارج النطاق المسموح. تحقق من الحقول وحاول مجدداً.";
  }
  if (/failed to fetch|network|fetch failed/i.test(raw)) {
    return lang === "en" ? "Connection problem. Check your internet and retry." : "مشكلة اتصال. تحقق من الإنترنت وحاول مجدداً.";
  }
  const generic = lang === "en"
    ? "Something went wrong. Nothing was saved; please retry."
    : "حدث خطأ. لم يُحفظ شيء؛ حاول مجدداً.";
  return code ? `${generic} (${code})` : generic;
}
export const STUDIO_ERROR_CODES = Object.keys(MESSAGES);
