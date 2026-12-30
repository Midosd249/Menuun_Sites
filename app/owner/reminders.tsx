"use client";

// Batch 4 studio UI — due reminders queue (overview), booking policy
// settings, and the manage-link section inside the appointment sheet.
//
// Honesty rule: reminders are NEVER sent automatically. Staff tap
// WhatsApp (message pre-filled, manage link included), then mark the
// reminder as sent. Every label here says exactly that.

import { useCallback, useEffect, useMemo, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { dayKeyInTz, dayLabel, timeLabel } from "./appointments-data";
import {
  DEFAULT_POLICIES, RemindersUnavailableError, TEMPLATE_PLACEHOLDERS,
  createRemindersAdapter, renderReminderTemplate, sanitizeTemplateValue,
  validatePolicies, whatsappUrl,
  type BookingPolicies, type DueReminder, type Lang,
} from "./reminders-data";

const copy = {
  ar: {
    dueTitle: "تذكيرات مستحقة",
    dueHint: "مواعيد حان وقت تذكيرها. الإرسال يدوي بضغطة منك عبر واتساب — لا تُرسل التذكيرات تلقائياً أبداً. تجهيز الرسالة يُصدر رابط إدارة جديداً للعميل (يتوقف رابطه السابق) وتحمله رسالة التذكير.",
    loading: "جارٍ تحميل التذكيرات المستحقة…",
    unavailable: "التذكيرات غير مفعّلة بعد — تُفعَّل مع تحديث قاعدة بيانات الدفعة 4. لم يُرسل شيء.",
    loadError: "تعذّر تحميل التذكيرات. حاول مرة أخرى.",
    retry: "حاول مرة أخرى",
    empty: "لا تذكيرات مستحقة الآن. ستظهر هنا المواعيد قبل ٢٤ ساعة وساعتين من وقتها.",
    disabledNote: "التذكيرات موقوفة من إعدادات السياسات، فلن تظهر تذكيرات جديدة هنا.",
    offsetGroup: (h: number) => h === 24 ? "قبل ٢٤ ساعة" : h === 2 ? "قبل ساعتين" : `قبل ${h} ساعة`,
    prepare: "تجهيز رسالة واتساب", preparing: "جارٍ التجهيز…",
    sendWhatsapp: "إرسال عبر واتساب",
    markSent: "تعليم كأُرسل",
    marking: "جارٍ التعليم…",
    openedHint: "فُتح واتساب بالرسالة الجاهزة — بعد الإرسال علّم التذكير كأُرسل.",
    noPhone: "لا رقم جوال لهذا العميل، فلا يمكن الإرسال عبر واتساب.",
    noLink: "سيُدرج رابط إدارة جديد في الرسالة عند التجهيز.",
    prepareError: "تعذّر تجهيز الرسالة (إصدار رابط جديد). حاول مرة أخرى.",
    prepareConfirm: "تنبيه: تجهيز هذه الرسالة يُصدر رابط إدارة جديداً لهذا العميل، وسيتوقف رابط العميل الحالي عن العمل فوراً. الرسالة ستحمل الرابط الجديد. متابعة؟",
    prepareYes: "نعم، جهّز وأوقف الرابط الحالي",
    prepareNo: "تراجع",
    preparedLink: "رابط العميل الجديد (جاهز للنسخ)",
    copyPrepared: "نسخ الرابط",
    copiedPrepared: "نُسخ الرابط",
    markNeedsWhatsapp: "يُفعَّل «تعليم كأُرسل» بعد فتح واتساب.",
    markOverride: "تعليم كأُرسل دون فتح واتساب",
    markOverrideConfirm: "هل أرسلت التذكير بطريقة أخرى فعلاً؟ سيُسجَّل كأُرسل ولن يظهر مجدداً.",
    markOverrideYes: "نعم، أرسلته — علّمه كأُرسل",
    sentLog: "سجل التذكيرات المُرسلة",
    sentAt: (when: string) => `أُرسل ${when}`,
    justSent: "أُرسل الآن",
    messagePreview: "معاينة الرسالة",
    // policies
    policiesTitle: "سياسات الحجز والتذكيرات",
    policiesHint: "تظهر مهل الإلغاء وإعادة الجدولة للعميل قبل الحجز وفي رابط إدارة موعده. التذكيرات يدوية دائماً: تظهر في «تذكيرات مستحقة» وترسلها بنفسك عبر واتساب.",
    cancelNotice: "مهلة الإلغاء (ساعات قبل الموعد)",
    rescheduleNotice: "مهلة إعادة الجدولة (ساعات قبل الموعد)",
    remindersEnabled: "تفعيل التذكيرات المستحقة",
    reminderOffsets: "أوقات التذكير",
    offset24: "قبل ٢٤ ساعة", offset2: "قبل ساعتين",
    template: "نص رسالة التذكير",
    templateHint: "اضغط أي متغير لإدراجه في النص. يُستبدل تلقائياً ببيانات الموعد عند الإرسال.",
    preview: "معاينة حية",
    save: "حفظ السياسات", saving: "جارٍ الحفظ…", saved: "حُفظت السياسات.",
    saveError: "تعذّر حفظ السياسات. حاول مرة أخرى.",
    templateInvalid: "نص التذكير يجب أن يحتوي على {manage_link} وألا يستخدم متغيرات غير معروفة، وأن يكون بين ١٠ و١٠٠٠ حرف.",
    policiesUnavailable: "إعدادات السياسات غير مفعّلة بعد — تُفعَّل مع تحديث قاعدة بيانات الدفعة 4. القيم المعروضة هي الافتراضية ولم يُحفظ شيء.",
    readonly: "دورك لا يسمح بتعديل السياسات؛ العرض فقط.",
    hoursRange: "من ٠ إلى ١٦٨ ساعة (أسبوع).",
    noticeInvalid: "أدخل مهلة صحيحة بين ٠ و١٦٨ ساعة في الحقلين — الحقل الفارغ أو الأكبر من ١٦٨ لا يُحفظ ولا يُقصّ تلقائياً.",
    offsetsInvalid: "اختر وقت تذكير واحداً على الأقل.",
    removeOffset: (h: number) => `إزالة تذكير قبل ${h} ساعة`,
    // manage link section
    manageLinkTitle: "رابط إدارة الموعد",
    manageLinkHint: "رابط خاص يتيح للعميل عرض موعده وإعادة جدولته أو إلغاءه دون حساب. من يملك الرابط يستطيع إدارة الموعد، فأرسله للعميل نفسه فقط.",
    rotate: "إصدار رابط جديد (تدوير)",
    rotateConfirm: "سيتوقف الرابط الحالي عن العمل فوراً. متابعة؟",
    rotateYes: "نعم، إصدار رابط جديد", rotateNo: "تراجع",
    rotating: "جارٍ الإصدار…",
    copyLink: "نسخ الرابط", copied: "نُسخ الرابط",
    sendToCustomer: "إرسال للعميل عبر واتساب",
    linkReady: "الرابط الجديد جاهز — انسخه أو أرسله للعميل الآن. لن يظهر مرة أخرى هنا.",
    rotateUnavailable: "روابط الإدارة غير مفعّلة بعد — تُفعَّل مع تحديث قاعدة بيانات الدفعة 4.",
    rotateError: "تعذّر إصدار الرابط. حاول مرة أخرى.",
    copyFailed: "تعذّر النسخ التلقائي؛ انسخ الرابط يدوياً من الحقل.",
  },
  en: {
    dueTitle: "Due reminders",
    dueHint: "Appointments whose reminder time has come. Sending is manual — one tap from you on WhatsApp. Reminders are never sent automatically. Preparing a message issues the client a fresh manage link (the previous one stops working) and the reminder carries the new link.",
    loading: "Loading due reminders…",
    unavailable: "Reminders are not activated yet — they turn on with the batch-4 database update. Nothing was sent.",
    loadError: "Could not load reminders. Please try again.",
    retry: "Try again",
    empty: "No reminders due right now. Appointments appear here 24 hours and 2 hours before their time.",
    disabledNote: "Reminders are switched off in policy settings, so no new reminders will appear here.",
    offsetGroup: (h: number) => h === 24 ? "24 hours before" : h === 2 ? "2 hours before" : `${h} hours before`,
    prepare: "Prepare WhatsApp message", preparing: "Preparing…",
    sendWhatsapp: "Send on WhatsApp",
    markSent: "Mark as sent",
    marking: "Marking…",
    openedHint: "WhatsApp opened with the ready message — after sending, mark the reminder as sent.",
    noPhone: "No mobile number for this client, so WhatsApp sending is not possible.",
    noLink: "A fresh manage link is added to the message when you prepare it.",
    prepareError: "Could not prepare the message (issuing a new link). Please try again.",
    prepareConfirm: "Warning: preparing this message issues this client a new manage link, and the client's current link stops working immediately. The message carries the new link. Continue?",
    prepareYes: "Yes, prepare and stop the current link",
    prepareNo: "Go back",
    preparedLink: "The client's new link (ready to copy)",
    copyPrepared: "Copy link",
    copiedPrepared: "Link copied",
    markNeedsWhatsapp: "\u201cMark as sent\u201d unlocks after you open WhatsApp.",
    markOverride: "Mark as sent without opening WhatsApp",
    markOverrideConfirm: "Did you really send this reminder another way? It will be recorded as sent and will not appear again.",
    markOverrideYes: "Yes, I sent it — mark as sent",
    sentLog: "Sent reminders log",
    sentAt: (when: string) => `Sent ${when}`,
    justSent: "Sent just now",
    messagePreview: "Message preview",
    policiesTitle: "Booking & reminder policies",
    policiesHint: "Cancel and reschedule notice windows are shown to clients before booking and on their manage link. Reminders are always manual: they appear under Due reminders and you send them yourself on WhatsApp.",
    cancelNotice: "Cancellation notice (hours before)",
    rescheduleNotice: "Reschedule notice (hours before)",
    remindersEnabled: "Enable due reminders",
    reminderOffsets: "Reminder times",
    offset24: "24 hours before", offset2: "2 hours before",
    template: "Reminder message text",
    templateHint: "Tap a variable to insert it. It is replaced with the appointment's details when sending.",
    preview: "Live preview",
    save: "Save policies", saving: "Saving…", saved: "Policies saved.",
    saveError: "Could not save policies. Please try again.",
    templateInvalid: "The reminder text must contain {manage_link}, use only known variables, and be 10–1000 characters.",
    policiesUnavailable: "Policy settings are not activated yet — they turn on with the batch-4 database update. Values shown are the defaults and nothing was saved.",
    readonly: "Your role cannot edit policies; view only.",
    hoursRange: "0 to 168 hours (one week).",
    noticeInvalid: "Enter a valid notice between 0 and 168 hours in both fields — an empty field or a value over 168 is not saved and never silently clipped.",
    offsetsInvalid: "Choose at least one reminder time.",
    removeOffset: (h: number) => `Remove the ${h}-hour reminder`,
    manageLinkTitle: "Appointment manage link",
    manageLinkHint: "A private link that lets the client view, reschedule or cancel without an account. Anyone holding the link can manage the appointment, so send it only to the client.",
    rotate: "Issue a new link (rotate)",
    rotateConfirm: "The current link stops working immediately. Continue?",
    rotateYes: "Yes, issue a new link", rotateNo: "Go back",
    rotating: "Issuing…",
    copyLink: "Copy link", copied: "Link copied",
    sendToCustomer: "Send to client on WhatsApp",
    linkReady: "The new link is ready — copy it or send it to the client now. It will not be shown here again.",
    rotateUnavailable: "Manage links are not activated yet — they turn on with the batch-4 database update.",
    rotateError: "Could not issue the link. Please try again.",
    copyFailed: "Automatic copy failed; copy the link manually from the field.",
  },
} as const;
type Copy = (typeof copy)["ar"];

function reminderMessage(
  r: DueReminder, template: string, salonName: string, lang: Lang, tz: string,
  manageLink: string,
): string {
  const service = (lang === "ar" ? r.serviceNameAr : r.serviceNameEn || r.serviceNameAr) || "—";
  return renderReminderTemplate(template, {
    clientName: r.customerName,
    salonName,
    service,
    date: dayLabel(dayKeyInTz(r.startsAt, tz), lang, tz, "short"),
    time: timeLabel(r.startsAt, lang, tz),
    manageLink,
  });
}

// --- Due reminders queue (overview) ------------------------------------

export function DueRemindersPanel({ db, salonId, salonName, lang, tz }: {
  db: SupabaseClient; salonId: string; salonName: string; lang: Lang; tz: string;
}) {
  const t = copy[lang] as unknown as Copy;
  const adapter = useMemo(() => createRemindersAdapter(db, salonId), [db, salonId]);
  const [rows, setRows] = useState<DueReminder[] | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "unavailable" | "error">("loading");
  const [template, setTemplate] = useState(DEFAULT_POLICIES.reminderTemplate);
  const [remindersEnabled, setRemindersEnabled] = useState(true);
  const [opened, setOpened] = useState<Set<string>>(new Set());
  // Fresh manage link per reminder, issued on "prepare" (rotation).
  const [prepared, setPrepared] = useState<Record<string, string>>({});
  const [preparing, setPreparing] = useState<string | null>(null);
  const [marking, setMarking] = useState<string | null>(null);
  const [markError, setMarkError] = useState("");
  const [confirmingPrepare, setConfirmingPrepare] = useState<string | null>(null);
  const [confirmingOverride, setConfirmingOverride] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    setState("loading");
    try {
      const [due, policies] = await Promise.all([
        adapter.listDue(),
        adapter.getPolicies().catch(() => null),
      ]);
      if (policies) {
        setTemplate(policies.reminderTemplate);
        setRemindersEnabled(policies.remindersEnabled);
      }
      setRows(due);
      setState("ready");
    } catch (e) {
      setState(e instanceof RemindersUnavailableError ? "unavailable" : "error");
    }
  }, [adapter]);

  useEffect(() => { void load(); }, [load]);

  const keyOf = (r: DueReminder) => `${r.appointmentId}:${r.offsetHours}`;
  const due = (rows || []).filter((r) => !r.sentAt);
  const sent = (rows || []).filter((r) => r.sentAt);
  const groups = useMemo(() => {
    const map = new Map<number, DueReminder[]>();
    for (const r of due) {
      const list = map.get(r.offsetHours) || [];
      list.push(r);
      map.set(r.offsetHours, list);
    }
    return [...map.entries()].sort((a, b) => a[0] - b[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);

  async function prepare(r: DueReminder) {
    const key = keyOf(r);
    if (preparing || prepared[key]) return;
    setPreparing(key); setMarkError("");
    try {
      const link = await adapter.rotateManageLink(r.appointmentId);
      setPrepared((prev) => ({ ...prev, [key]: link }));
      setConfirmingPrepare(null);
    } catch {
      setMarkError(t.prepareError);
    } finally { setPreparing(null); }
  }

  async function copyPrepared(key: string, link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setCopiedKey(key);
    } catch { setCopiedKey(null); }
  }

  async function markSent(r: DueReminder) {
    if (marking) return;
    setMarking(keyOf(r)); setMarkError("");
    try {
      await adapter.markSent(r.appointmentId, r.offsetHours);
      setRows((prev) => (prev || []).map((x) =>
        keyOf(x) === keyOf(r) ? { ...x, sentAt: new Date().toISOString() } : x));
    } catch {
      setMarkError(t.loadError);
    } finally { setMarking(null); }
  }

  return (
    <section className="owner-panel rem-panel" aria-label={t.dueTitle}>
      <div className="owner-section-head">
        <h2>{t.dueTitle}</h2>
        {state === "ready" && due.length > 0 && (
          <span className="owner-nav-badge">{due.length}</span>
        )}
      </div>
      <p className="appt-hint">{t.dueHint}</p>

      {state === "loading" && <p className="appt-hint" role="status">{t.loading}</p>}
      {state === "unavailable" && <p className="owner-notice" role="status">{t.unavailable}</p>}
      {state === "error" && (
        <div>
          <p className="appt-alert appt-alert-error" role="alert">{t.loadError}</p>
          <button type="button" className="owner-small-primary" onClick={() => void load()}>
            {t.retry}
          </button>
        </div>
      )}

      {state === "ready" && (
        <>
          {!remindersEnabled && <p className="owner-notice" role="status">{t.disabledNote}</p>}
          {markError && <p className="appt-alert appt-alert-error" role="alert">{markError}</p>}
          {due.length === 0 ? (
            <p className="owner-empty">{t.empty}</p>
          ) : groups.map(([offset, list]) => (
            <div key={offset} className="rem-group">
              <h3 className="rem-group-title">{t.offsetGroup(offset)}</h3>
              <div className="rem-list">
                {list.map((r) => {
                  const freshLink = prepared[keyOf(r)] || "";
                  const message = reminderMessage(
                    r, r.reminderTemplate || template, salonName, lang, tz, freshLink);
                  const wa = freshLink ? whatsappUrl(r.customerPhone, message) : null;
                  const hasPhone = !!whatsappUrl(r.customerPhone, "x");
                  const isOpened = opened.has(keyOf(r));
                  return (
                    <article key={keyOf(r)} className="rem-card">
                      <div className="rem-card-main">
                        <strong>{r.customerName}</strong>
                        <span className="rem-card-meta">
                          {(lang === "ar" ? r.serviceNameAr : r.serviceNameEn || r.serviceNameAr) || "—"}
                          {r.specialistName ? ` · ${r.specialistName}` : ""}
                        </span>
                        <span className="rem-card-meta">
                          {dayLabel(dayKeyInTz(r.startsAt, tz), lang, tz, "short")}
                          {" · "}<span dir="ltr">{timeLabel(r.startsAt, lang, tz)}</span>
                          {r.bookingCode ? ` · ${r.bookingCode}` : ""}
                        </span>
                        <details className="rem-preview">
                          <summary>{t.messagePreview}</summary>
                          <p>{message}</p>
                        </details>
                        {!hasPhone && <span className="rem-card-warn">{t.noPhone}</span>}
                        {hasPhone && !freshLink && (
                          <span className="rem-card-warn">{t.noLink}</span>
                        )}
                        {isOpened && <span className="rem-card-opened" role="status">{t.openedHint}</span>}
                        {freshLink && (
                          <div className="rem-prepared-link">
                            <label>
                              <span className="rem-field-label">{t.preparedLink}</span>
                              <span className="rem-link-row">
                                <input type="text" readOnly value={freshLink} dir="ltr"
                                  aria-label={t.preparedLink}
                                  onFocus={(e) => e.target.select()} />
                                <button type="button" className="owner-small-primary"
                                  onClick={() => void copyPrepared(keyOf(r), freshLink)}>
                                  {copiedKey === keyOf(r) ? t.copiedPrepared : t.copyPrepared}
                                </button>
                              </span>
                            </label>
                          </div>
                        )}
                        {confirmingPrepare === keyOf(r) && !freshLink && (
                          <div className="rem-confirm" role="alert">
                            <p>{t.prepareConfirm}</p>
                            <div className="rem-confirm-actions">
                              <button type="button" className="owner-small-primary"
                                disabled={preparing === keyOf(r)}
                                onClick={() => setConfirmingPrepare(null)}>
                                {t.prepareNo}
                              </button>
                              <button type="button" className="owner-primary"
                                disabled={preparing === keyOf(r)}
                                onClick={() => void prepare(r)}>
                                {preparing === keyOf(r) ? t.preparing : t.prepareYes}
                              </button>
                            </div>
                          </div>
                        )}
                        {confirmingOverride === keyOf(r) && (
                          <div className="rem-confirm" role="alert">
                            <p>{t.markOverrideConfirm}</p>
                            <div className="rem-confirm-actions">
                              <button type="button" className="owner-small-primary"
                                disabled={marking === keyOf(r)}
                                onClick={() => setConfirmingOverride(null)}>
                                {t.prepareNo}
                              </button>
                              <button type="button" className="owner-primary"
                                disabled={marking === keyOf(r)}
                                onClick={() => {
                                  setConfirmingOverride(null);
                                  void markSent(r);
                                }}>
                                {t.markOverrideYes}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                      <div className="rem-card-actions">
                        {hasPhone && !freshLink && confirmingPrepare !== keyOf(r) && (
                          <button type="button" className="owner-primary"
                            disabled={preparing === keyOf(r)}
                            onClick={() => setConfirmingPrepare(keyOf(r))}>
                            {t.prepare}
                          </button>
                        )}
                        {wa && (
                          <a className="owner-primary rem-wa" href={wa}
                            target="_blank" rel="noreferrer noopener"
                            onClick={() => setOpened((prev) => new Set(prev).add(keyOf(r)))}>
                            {t.sendWhatsapp}
                          </a>
                        )}
                        <button type="button"
                          className={isOpened ? "owner-primary" : "owner-small-primary"}
                          disabled={marking === keyOf(r) || !isOpened}
                          title={!isOpened ? t.markNeedsWhatsapp : undefined}
                          onClick={() => void markSent(r)}>
                          {marking === keyOf(r) ? t.marking : t.markSent}
                        </button>
                        {!isOpened && confirmingOverride !== keyOf(r) && (
                          <button type="button" className="rem-override-btn"
                            onClick={() => setConfirmingOverride(keyOf(r))}>
                            {t.markOverride}
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          ))}

          {sent.length > 0 && (
            <div className="rem-group">
              <h3 className="rem-group-title">{t.sentLog}</h3>
              <ul className="rem-sent-list">
                {sent.map((r) => (
                  <li key={keyOf(r)}>
                    <span>
                      <strong>{r.customerName}</strong>
                      {" · "}{t.offsetGroup(r.offsetHours)}
                      {" · "}{dayLabel(dayKeyInTz(r.startsAt, tz), lang, tz, "short")}
                      {" "}<span dir="ltr">{timeLabel(r.startsAt, lang, tz)}</span>
                    </span>
                    <small>
                      {r.sentAt && Date.now() - Date.parse(r.sentAt) < 5 * 60000
                        ? t.justSent
                        : t.sentAt(
                            `${dayLabel(dayKeyInTz(r.sentAt!, tz), lang, tz, "short")} ${timeLabel(r.sentAt!, lang, tz)}`)}
                    </small>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}

// --- Policy settings -----------------------------------------------------

export function BookingPolicySettings({ db, salonId, salonName, lang, tz, canEdit }: {
  db: SupabaseClient; salonId: string; salonName: string;
  lang: Lang; tz: string; canEdit: boolean;
}) {
  const t = copy[lang] as unknown as Copy;
  const adapter = useMemo(() => createRemindersAdapter(db, salonId), [db, salonId]);
  const [policies, setPolicies] = useState<BookingPolicies>(DEFAULT_POLICIES);
  const [state, setState] = useState<"loading" | "ready" | "unavailable" | "error">("loading");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  // Notice fields are edited as TEXT: an empty field stays empty
  // (never silently 0) and >168 is rejected, never clipped.
  const [cancelText, setCancelText] = useState(
    String(DEFAULT_POLICIES.cancelNoticeHours));
  const [rescheduleText, setRescheduleText] = useState(
    String(DEFAULT_POLICIES.rescheduleNoticeHours));

  useEffect(() => {
    let live = true;
    adapter.getPolicies()
      .then((p) => {
        if (live) {
          setPolicies(p);
          setCancelText(String(p.cancelNoticeHours));
          setRescheduleText(String(p.rescheduleNoticeHours));
          setState("ready");
        }
      })
      .catch((e) => {
        if (live) setState(e instanceof RemindersUnavailableError ? "unavailable" : "error");
      });
    return () => { live = false; };
  }, [adapter]);

  const patch = (p: Partial<BookingPolicies>) =>
    setPolicies((prev) => ({ ...prev, ...p }));

  function toggleOffset(offset: number) {
    setPolicies((prev) => {
      const has = prev.reminderOffsetsHours.includes(offset);
      const next = has
        ? prev.reminderOffsetsHours.filter((o) => o !== offset)
        : [...prev.reminderOffsetsHours, offset].sort((a, b) => b - a);
      // Empty is allowed in the editor and rejected loudly on save —
      // never silently re-add an offset the user just removed.
      return { ...prev, reminderOffsetsHours: next };
    });
  }

  async function save() {
    if (saving || !canEdit || state !== "ready") return;
    setNotice(""); setError("");
    const parseNotice = (text: string): number | null => {
      const trimmed = text.trim();
      if (!/^\d+$/.test(trimmed)) return null;
      const value = Number(trimmed);
      return value >= 0 && value <= 168 ? value : null;
    };
    const cancelNoticeHours = parseNotice(cancelText);
    const rescheduleNoticeHours = parseNotice(rescheduleText);
    if (cancelNoticeHours === null || rescheduleNoticeHours === null) {
      setError(t.noticeInvalid);
      return;
    }
    if (policies.reminderOffsetsHours.length === 0) {
      setError(t.offsetsInvalid);
      return;
    }
    const next = { ...policies, cancelNoticeHours, rescheduleNoticeHours };
    if (validatePolicies(next).length > 0) { setError(t.templateInvalid); return; }
    setSaving(true);
    try {
      await adapter.savePolicies(next);
      setPolicies(next);
      setNotice(t.saved);
    } catch (e) {
      if (e instanceof RemindersUnavailableError) setState("unavailable");
      else setError(t.saveError);
    } finally { setSaving(false); }
  }

  const sampleDate = dayLabel(dayKeyInTz(new Date(Date.now() + 86400000).toISOString(), tz), lang, tz, "short");
  const preview = renderReminderTemplate(policies.reminderTemplate, {
    clientName: lang === "ar" ? "سارة" : "Sara",
    salonName,
    service: lang === "ar" ? "قص شعر" : "Haircut",
    date: sampleDate,
    time: timeLabel(new Date(Date.now() + 86400000).toISOString(), lang, tz),
    // Full-length sample link so the preview shows exactly what the
    // client receives (a truncated "…" link failed link validation
    // and rendered as nothing).
    manageLink: `${typeof window !== "undefined" ? window.location.origin : "https://salon.menuun.com"}/booking/${"a".repeat(43)}`,
  });

  const editable = canEdit && state === "ready";
  return (
    <section className="owner-panel rem-panel" aria-label={t.policiesTitle}>
      <h2>{t.policiesTitle}</h2>
      <p className="appt-hint">{t.policiesHint}</p>
      {state === "unavailable" && <p className="owner-notice" role="status">{t.policiesUnavailable}</p>}
      {state === "error" && <p className="appt-alert appt-alert-error" role="alert">{t.loadError}</p>}
      {!canEdit && <p className="owner-readonly-reason" role="status">{t.readonly}</p>}
      {notice && <p className="owner-notice" role="status">{notice}</p>}
      {error && <p className="appt-alert appt-alert-error" role="alert">{error}</p>}

      <fieldset className="owner-fieldset" disabled={!editable || saving}>
        <div className="owner-form-grid">
          <label>{t.cancelNotice}
            <input type="number" min="0" max="168" step="1" inputMode="numeric"
              value={cancelText}
              onChange={(e) => setCancelText(e.target.value)} />
            <small className="appt-hint">{t.hoursRange}</small>
          </label>
          <label>{t.rescheduleNotice}
            <input type="number" min="0" max="168" step="1" inputMode="numeric"
              value={rescheduleText}
              onChange={(e) => setRescheduleText(e.target.value)} />
            <small className="appt-hint">{t.hoursRange}</small>
          </label>
        </div>

        <label className="rem-switch-row">
          <input type="checkbox" checked={policies.remindersEnabled}
            onChange={(e) => patch({ remindersEnabled: e.target.checked })} />
          <span>{t.remindersEnabled}</span>
        </label>

        <div className="rem-field-block">
          <span className="rem-field-label">{t.reminderOffsets}</span>
          <div className="owner-chip-row" role="group" aria-label={t.reminderOffsets}>
            {[...new Set([24, 2, ...policies.reminderOffsetsHours])]
              .sort((a, b) => b - a)
              .map((offset) => {
                const active = policies.reminderOffsetsHours.includes(offset);
                const custom = offset !== 24 && offset !== 2;
                return (
                  <button key={offset} type="button"
                    className={active ? "owner-chip is-active" : "owner-chip"}
                    aria-pressed={active}
                    aria-label={custom && active ? t.removeOffset(offset) : undefined}
                    disabled={!policies.remindersEnabled}
                    onClick={() => toggleOffset(offset)}>
                    {offset === 24 ? t.offset24
                      : offset === 2 ? t.offset2
                      : t.offsetGroup(offset)}
                    {custom && active ? " ×" : ""}
                  </button>
                );
              })}
          </div>
        </div>

        <label className="appt-field" style={{ marginTop: 16 }}>{t.template}
          <textarea rows={4} maxLength={1000} value={policies.reminderTemplate}
            onChange={(e) => patch({ reminderTemplate: e.target.value })} />
        </label>
        <p className="appt-hint">{t.templateHint}</p>
        <div className="owner-chip-row rem-placeholders" role="group" aria-label={t.template}>
          {TEMPLATE_PLACEHOLDERS.map((ph) => (
            <button key={ph} type="button" className="owner-chip" dir="ltr"
              onClick={() => patch({
                reminderTemplate: (policies.reminderTemplate + " " + ph).trimStart(),
              })}>
              {ph}
            </button>
          ))}
        </div>

        <div className="rem-preview-box" aria-label={t.preview}>
          <span className="rem-field-label">{t.preview}</span>
          <p>{preview}</p>
        </div>

        <button type="button" className="owner-primary" style={{ marginTop: 16 }}
          disabled={!editable || saving} onClick={() => void save()}>
          {saving ? t.saving : t.save}
        </button>
      </fieldset>
    </section>
  );
}

// --- Manage-link section (appointment detail sheet) ---------------------

export function ManageLinkSection({ db, salonId, appointmentId, customerName,
  customerPhone, salonName, lang }: {
  db: SupabaseClient; salonId: string; appointmentId: string;
  customerName: string; customerPhone?: string | null;
  salonName: string; lang: Lang;
}) {
  const t = copy[lang] as unknown as Copy;
  const adapter = useMemo(() => createRemindersAdapter(db, salonId), [db, salonId]);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  async function rotate() {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const fresh = await adapter.rotateManageLink(appointmentId);
      setLink(fresh);
      setConfirming(false);
      setNotice(t.linkReady);
    } catch (e) {
      setError(e instanceof RemindersUnavailableError ? t.rotateUnavailable : t.rotateError);
      setConfirming(false);
    } finally { setBusy(false); }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setNotice(t.copied);
    } catch {
      setError(t.copyFailed);
    }
  }

  const wa = link
    ? whatsappUrl(customerPhone, lang === "ar"
        ? `مرحباً ${sanitizeTemplateValue(customerName)}، هذا رابط إدارة موعدك لدى ${sanitizeTemplateValue(salonName)} — يمكنك عرض الموعد أو تغييره أو إلغاءه من هنا: ${link}`
        : `Hello ${sanitizeTemplateValue(customerName)}, here is your manage link for your appointment at ${sanitizeTemplateValue(salonName)} — view, reschedule or cancel here: ${link}`)
    : null;

  return (
    <section className="appt-section rem-manage-link" aria-label={t.manageLinkTitle}>
      <h3>{t.manageLinkTitle}</h3>
      <p className="appt-hint">{t.manageLinkHint}</p>
      {notice && <p className="owner-notice" role="status">{notice}</p>}
      {error && <p className="appt-alert appt-alert-error" role="alert">{error}</p>}

      {link && (
        <div className="rem-link-row">
          <input type="text" readOnly value={link} dir="ltr"
            aria-label={t.manageLinkTitle}
            onFocus={(e) => e.target.select()} />
          <button type="button" className="owner-small-primary" onClick={() => void copyLink()}>
            {t.copyLink}
          </button>
          {wa && (
            <a className="owner-small-primary" href={wa}
              target="_blank" rel="noreferrer noopener">
              {t.sendToCustomer}
            </a>
          )}
        </div>
      )}

      {confirming ? (
        <div className="appt-panel">
          <p className="appt-hint" role="alert">{t.rotateConfirm}</p>
          <div className="appt-action-grid">
            <button type="button" className="owner-small-primary" disabled={busy}
              onClick={() => setConfirming(false)}>{t.rotateNo}</button>
            <button type="button" className="owner-primary" disabled={busy}
              onClick={() => void rotate()}>
              {busy ? t.rotating : t.rotateYes}
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="owner-small-primary" disabled={busy}
          onClick={() => setConfirming(true)}>
          {t.rotate}
        </button>
      )}
    </section>
  );
}
