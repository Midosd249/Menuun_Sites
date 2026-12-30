"use client";

// Client record (batch 3): searchable client list, per-client file with
// appointment history, preferred specialist, preference/allergy notes saved
// only with explicit consent, masked phones in lists, data export and a
// deletion-request path, with role-based permission notices.
//
// DATA CONTRACT (batch-3 migration section 12 — salon_clients is RPC-only,
// RLS with no policies, so masking/scoping cannot be bypassed):
// - list_clients(p_salon_id, p_search, p_include_archived, p_limit,
//   p_cursor_name, p_cursor_id) -> rows {id, display_name,
//   phone_normalized (FULL for owner/manager/receptionist, masked for
//   specialist), phone_masked boolean, has_notes, notes_consent_at,
//   archived_at, appointments_count, completed_count, no_show_count,
//   last_visit_at, next_appointment_at, total_count}. Keyset pagination
//   by (display_name, id), limit <= 100. Specialist: only clients with an
//   appointment with them; counts scoped to their appointments.
//   The UI re-masks every number in the list regardless of payload.
// - get_client(p_salon_id, p_client_id) -> jsonb {id, display_name,
//   phone_normalized (masked for specialist), phone_masked,
//   preference_notes, sensitivity_notes (null unless consent recorded),
//   notes_consent_at/source, archived_at, anonymized_at, stats
//   {appointments_count, completed_count, no_show_count,
//   cancelled_count}, recent_appointments[<=20] (appointment_summary
//   shape; specialist sees only their own, phone masked)}.
// - update_client_notes(p_salon_id, p_client_id, p_preference_notes,
//   p_sensitivity_notes, p_consent, p_consent_source) owner/manager/
//   receptionist; storing either note requires p_consent=true in the same
//   call (CLIENT_NOTES_CONSENT_REQUIRED otherwise); clearing both needs
//   no consent and clears the consent record. Returns get_client jsonb.
// - export_client_data(p_salon_id, p_client_id) owner/manager -> complete
//   jsonb {exported_at, client, appointments, appointment_events}.
// - anonymize_client(p_salon_id, p_client_id, p_confirm) owner/manager:
//   EXECUTES deletion immediately (not a request): future appointments
//   are cancelled (reason client_deletion_request), identity is scrubbed
//   from the client row, appointments and notifications; dates, statuses,
//   services and amounts remain anonymised. Irreversible. Returns
//   {id, anonymized, cancelled_future_appointments}.
// - Preferred specialist: salon_clients has no preferred_barber_id column
//   yet, so the UI shows the most-booked specialist derived from recent
//   appointments, labelled as derived — it does not fake an editable
//   preference. Backend gap for the coordinator if editable is wanted.
// - Role matrix (mirror of CLIENT_PERMISSIONS; server enforces):
//     owner/manager: full phone, edit notes, export, anonymize
//     receptionist:  full phone, edit notes; no export/anonymize
//     specialist:    own-appointment clients only, phone always masked,
//                    notes view-only; no export/anonymize
//     unknown role:  no access (fail closed)
// - Honest degradation before the batch-3 migration: if list_clients does
//   not exist, list/history are derived read-only from the existing
//   appointments table (RLS scopes a specialist to their own), phones
//   stay masked in the UI, and notes/export/deletion are disabled with an
//   explanation — never a fake success. Derived mode is capped at the
//   latest 1000 appointments and says so when the cap is hit.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  Download,
  Info,
  Phone,
  Search,
  ShieldAlert,
  Trash2,
  TriangleAlert,
  UserRound,
} from "lucide-react";
import styles from "./batch3-schedule-clients.module.css";
import { appointmentsCountAr } from "./batch8/format.mjs";

export type ClientSpecialist = {
  id: string;
  display_name: string;
  display_name_en?: string | null;
  is_active: boolean;
};

type Lang = "ar" | "en";
export type SalonRole = "owner" | "manager" | "receptionist" | "specialist";

// UI mirror of the server rules in the contract above. Fail closed.
export const CLIENT_PERMISSIONS: Record<
  SalonRole,
  { fullPhone: boolean; editNotes: boolean; exportData: boolean; requestDeletion: boolean; ownClientsOnly: boolean }
> = {
  owner: { fullPhone: true, editNotes: true, exportData: true, requestDeletion: true, ownClientsOnly: false },
  manager: { fullPhone: true, editNotes: true, exportData: true, requestDeletion: true, ownClientsOnly: false },
  receptionist: { fullPhone: true, editNotes: true, exportData: false, requestDeletion: false, ownClientsOnly: false },
  specialist: { fullPhone: false, editNotes: false, exportData: false, requestDeletion: false, ownClientsOnly: true },
};

type ClientRow = {
  id: string;
  display_name: string;
  phone_masked: string;
  phone_full: string | null; // only ever set from get_client for permitted roles
  phone_digits: string; // search only; never rendered unmasked in lists
  preferred_barber_id: string | null;
  preference_notes: string;
  allergy_notes: string;
  notes_consent_at: string | null;
  appointments_count: number;
  last_appointment_at: string | null;
  next_appointment_at: string | null;
  has_notes: boolean;
  stats: { completed: number; noShow: number; cancelled: number } | null;
};
type HistoryRow = {
  id: string;
  starts_at: string;
  status: string;
  service_name_ar_snapshot: string | null;
  service_name_en_snapshot: string | null;
  barber_id: string | null;
};

const DERIVED_LIMIT = 1000;
const RENDER_LIMIT = 100;

const copy = {
  ar: {
    title: "سجل العملاء",
    intro:
      "ملف لكل عميل: تاريخ مواعيده ومختصه المفضل وملاحظات التفضيل والحساسية. أرقام الهاتف مقنّعة في القائمة دائماً، ولا تظهر كاملة إلا داخل الملف ولمن له صلاحية.",
    roleOwnerManager: "صلاحيتك: الاطّلاع على السجل كاملاً، وتعديل الملاحظات، وتصدير بيانات العميل، وتنفيذ حذفها بالتجهيل.",
    roleReceptionist:
      "صلاحيتك: الاطّلاع على السجل وأرقام الهاتف كاملة داخل الملف وتعديل الملاحظات. تصدير البيانات وحذفها للمالك أو المدير فقط.",
    roleSpecialist:
      "صلاحيتك: ترى فقط عملاء مواعيدك أنت، وأرقامهم مقنّعة دائماً، والملاحظات للاطّلاع فقط. لا تصدير ولا حذف من حسابك.",
    noAccess: "دورك الحالي لا يتيح الاطّلاع على سجل العملاء.",
    derivedPreferred: "المختص الأكثر حجزاً معه (مشتق من مواعيده الأخيرة)",
    derivedMode:
      "سجل العملاء الكامل غير مفعّل بعد (الدفعة 3). المعروض الآن مشتق للاطّلاع فقط من المواعيد الحالية؛ حفظ الملاحظات والتصدير وطلب الحذف ستُفعَّل مع التحديث — لا شيء منها يعمل قبل ذلك.",
    derivedTruncated:
      "القائمة مبنية على أحدث 1000 موعد فقط، فقد لا تظهر عملاء أقدم من ذلك حتى يُفعَّل السجل الكامل.",
    search: "بحث بالاسم أو رقم الهاتف",
    searchPlaceholder: "اكتب اسماً أو آخر أرقام الهاتف…",
    loading: "جارٍ تحميل سجل العملاء…",
    loadError: "تعذر تحميل سجل العملاء.",
    retry: "إعادة المحاولة",
    empty: "لا يوجد عملاء بعد",
    emptyHint: "سيظهر هنا كل عميل حجز موعداً في صالونك، بملفه وتاريخ مواعيده.",
    noResults: "لا نتائج مطابقة",
    noResultsHint: "جرّب اسماً آخر أو أرقاماً مختلفة من رقم الهاتف.",
    showing: (shown: number, total: number) =>
      shown < total
        ? `يظهر ${shown} من ${total} — ضيّق البحث لعرض الباقي.`
        : `${total} عميل في السجل.`,
    appointmentsCount: (n: number) => appointmentsCountAr(n),
    lastVisit: "آخر زيارة",
    nextVisit: "الموعد القادم",
    phoneMaskedNote: "الرقم مقنّع حسب صلاحيتك؛ يظهر كاملاً فقط للمالك والمدير والاستقبال داخل الملف.",
    call: "اتصال",
    historyTitle: "تاريخ المواعيد (أحدث 20 موعداً)",
    historyEmpty: "لا توجد مواعيد مسجلة لهذا العميل بعد.",
    historyLoading: "جارٍ تحميل ملف العميل…",
    historyError: "تعذر تحميل ملف العميل. أعد المحاولة.",
    upcoming: "قادم",
    withSpecialist: "مع",
    statuses: {
      pending: "بانتظار التأكيد",
      confirmed: "مؤكد",
      reschedule_requested: "طلب إعادة جدولة",
      completed: "اكتمل",
      cancelled: "أُلغي",
      no_show: "لم يحضر",
    } as Record<string, string>,
    notesTitle: "التفضيلات والحساسية",
    notesHint:
      "ملاحظات تساعد فريقك على خدمة العميل كما يحب، وتنبيهات حساسية تحميه. لا تُحفظ أي ملاحظة إلا بموافقة العميل الصريحة.",
    preferenceNotes: "ملاحظات التفضيل",
    preferencePlaceholder: "مثال: يفضل القهوة قبل الحلاقة، درجة مكينة 2 على الجوانب…",
    allergyNotes: "تنبيهات الحساسية",
    allergyPlaceholder: "مثال: حساسية من صبغة معينة أو منتج عطري — اكتب المنتج بدقة",
    allergyWarning:
      "بيانات الحساسية حساسة: اكتب فقط ما يلزم لسلامة الخدمة، ولا تكتب تشخيصاً طبياً. يطّلع عليها فريق الصالون حسب الصلاحيات أعلاه.",
    consentLabel:
      "أكّد العميل موافقته الصريحة على حفظ ملاحظات التفضيل/الحساسية هذه في ملفه لدى الصالون، وعلى اطّلاع فريق الصالون عليها حسب صلاحياتهم، ويعلم أنه يستطيع طلب حذفها في أي وقت.",
    consentRequired: "لا يمكن حفظ الملاحظات دون تأكيد موافقة العميل الصريحة في المربع أعلاه.",
    consentRecorded: (date: string) => `موافقة العميل مسجلة بتاريخ ${date}.`,
    consentNone: "لا توجد موافقة مسجلة بعد؛ ستُسجَّل بتاريخها عند أول حفظ بموافقة.",
    saveNotes: "حفظ الملف",
    savingNotes: "جارٍ الحفظ…",
    notesSaved: "حُفظ ملف العميل.",
    notesUnavailable:
      "حفظ الملاحظات غير مفعّل بعد — فعّل الدفعة 3 (تحديث قاعدة البيانات) ثم أعد المحاولة. لم يُحفظ شيء.",
    notesViewOnly: "الملاحظات للاطّلاع فقط حسب صلاحيتك؛ تعديلها للمالك أو المدير أو الاستقبال.",
    notesFailed: "تعذر حفظ الملف. لم يتغير شيء محفوظ؛ أعد المحاولة.",
    exportTitle: "تصدير بيانات العميل",
    exportHint:
      "ينزّل ملف JSON ببيانات هذا العميل لدى الصالون (بيانات التواصل والملاحظات وتاريخ المواعيد) لتسليمه للعميل عند طلبه. الملف يحتوي بيانات شخصية — تعامل معه بحذر ولا ترسله إلا للعميل نفسه.",
    exportButton: "تصدير البيانات (JSON)",
    exporting: "جارٍ التصدير…",
    exportDone: "نزّل ملف بيانات العميل. تحقق من مجلد التنزيلات.",
    exportUnavailable:
      "التصدير غير مفعّل بعد — فعّل الدفعة 3 أولاً، لأن التصدير يجب أن يكون كاملاً من قاعدة البيانات لا من القائمة المعروضة.",
    exportNoPermission: "التصدير للمالك أو المدير فقط حسب صلاحيتك الحالية.",
    exportFailed: "تعذر تصدير البيانات. لم يُنزَّل أي ملف؛ أعد المحاولة.",
    deleteTitle: "حذف بيانات العميل (التجهيل)",
    deleteHint:
      "عند طلب العميل حذف بياناته، نفّذ الحذف هنا. التنفيذ فوري ولا يمكن التراجع عنه: تُلغى مواعيده القادمة، وتُمحى هويته من ملفه ومواعيده وإشعاراته (الاسم والهاتف والملاحظات)، وتبقى تواريخ المواعيد وحالاتها وخدماتها ومبالغها مجهّلة الهوية حتى تبقى سجلات الصالون متماسكة.",
    deleteButton: "حذف بيانات العميل…",
    deleteNoPermission: "حذف البيانات للمالك أو المدير فقط حسب صلاحيتك الحالية.",
    deleteUnavailable: "حذف البيانات غير مفعّل بعد — فعّل الدفعة 3 (تحديث قاعدة البيانات) أولاً.",
    deleteDialogTitle: "تأكيد حذف بيانات العميل نهائياً",
    deleteDialogBody: (name: string) =>
      `سيُنفَّذ حذف بيانات «${name}» فوراً ولا يمكن التراجع عنه: تُلغى مواعيده القادمة، ويُمحى اسمه ورقم هاتفه وملاحظاته من ملفه ومواعيده وإشعارات الصالون، وتبقى تواريخ المواعيد وحالاتها وخدماتها ومبالغها دون هوية. إن كان العميل سيعود لاحقاً فسيبدأ بسجل جديد.`,
    deleteAck: "أفهم أن الحذف يُنفَّذ فوراً، وأن مواعيد العميل القادمة ستُلغى، وأن التراجع مستحيل.",
    deleteConfirm: "تنفيذ الحذف نهائياً",
    deleteCancel: "إلغاء",
    deleting: "جارٍ التنفيذ…",
    deleteDone: (cancelled: number) =>
      `حُذفت بيانات العميل وجُهّلت هويته في السجلات${cancelled > 0 ? `، وأُلغي ${cancelled} من مواعيده القادمة` : ""}.`,
    deleteFailed: "تعذر تنفيذ الحذف. لم تُحذف أي بيانات؛ أعد المحاولة.",
    loadMore: "عرض المزيد من العملاء",
    hasNotes: "لديه ملاحظات",
    statsCompleted: (n: number) => `اكتمل ${n}`,
    statsNoShow: (n: number) => `لم يحضر ${n}`,
    statsCancelled: (n: number) => `أُلغي ${n}`,
    close: "إغلاق",
  },
  en: {
    title: "Client record",
    intro:
      "A file for every client: appointment history, preferred specialist, and preference/allergy notes. Phone numbers are always masked in the list and shown in full only inside the file, to roles permitted to see them.",
    roleOwnerManager: "Your access: full record, edit notes, export a client's data, and execute its deletion by anonymisation.",
    roleReceptionist:
      "Your access: the record and full phone numbers inside the file, and editing notes. Export and deletion are owner/manager only.",
    roleSpecialist:
      "Your access: only clients from your own appointments, their numbers always masked, notes view-only. No export or deletion from your account.",
    noAccess: "Your current role cannot view the client record.",
    derivedPreferred: "Most-booked specialist (derived from recent appointments)",
    derivedMode:
      "The full client record is not enabled yet (batch 3). What you see is derived read-only from current appointments; saving notes, export and deletion requests arrive with the update — none of them work before that.",
    derivedTruncated:
      "This list is built from the latest 1000 appointments only, so older clients may not appear until the full record is enabled.",
    search: "Search by name or phone",
    searchPlaceholder: "Type a name or the last digits of a phone…",
    loading: "Loading the client record…",
    loadError: "Could not load the client record.",
    retry: "Retry",
    empty: "No clients yet",
    emptyHint: "Every client who books at your salon will appear here with their file and history.",
    noResults: "No matching results",
    noResultsHint: "Try another name or different phone digits.",
    showing: (shown: number, total: number) =>
      shown < total ? `Showing ${shown} of ${total} — narrow the search to see the rest.` : `${total} clients on record.`,
    appointmentsCount: (n: number) => `${n} appointment${n === 1 ? "" : "s"}`,
    lastVisit: "Last visit",
    nextVisit: "Next appointment",
    phoneMaskedNote: "The number is masked for your role; it shows in full only to owner, manager and reception inside the file.",
    call: "Call",
    historyTitle: "Appointment history (latest 20)",
    historyEmpty: "No appointments recorded for this client yet.",
    historyLoading: "Loading the client file…",
    historyError: "Could not load the client file. Try again.",
    upcoming: "Upcoming",
    withSpecialist: "with",
    statuses: {
      pending: "Pending confirmation",
      confirmed: "Confirmed",
      reschedule_requested: "Reschedule requested",
      completed: "Completed",
      cancelled: "Cancelled",
      no_show: "No-show",
    } as Record<string, string>,
    notesTitle: "Preferences & allergies",
    notesHint:
      "Notes that help your team serve the client the way they like, and allergy alerts that protect them. No note is saved without the client's explicit consent.",
    preferenceNotes: "Preference notes",
    preferencePlaceholder: "e.g. coffee before the cut, clipper grade 2 on the sides…",
    allergyNotes: "Allergy alerts",
    allergyPlaceholder: "e.g. allergic to a specific dye or fragranced product — name the product precisely",
    allergyWarning:
      "Allergy data is sensitive: write only what service safety needs, never a medical diagnosis. Salon staff see it per the permissions above.",
    consentLabel:
      "The client explicitly agreed to saving these preference/allergy notes in their salon file, to salon staff viewing them per their permissions, and knows they can request deletion at any time.",
    consentRequired: "Notes cannot be saved without confirming the client's explicit consent in the box above.",
    consentRecorded: (date: string) => `Client consent recorded on ${date}.`,
    consentNone: "No consent recorded yet; it will be dated when first saved with consent.",
    saveNotes: "Save file",
    savingNotes: "Saving…",
    notesSaved: "Client file saved.",
    notesUnavailable:
      "Saving notes is not enabled yet — activate batch 3 (database update), then try again. Nothing was saved.",
    notesViewOnly: "Notes are view-only for your role; editing is for owner, manager or reception.",
    notesFailed: "Could not save the file. Nothing saved changed; try again.",
    exportTitle: "Export client data",
    exportHint:
      "Downloads a JSON file with this client's salon data (contact details, notes, appointment history) to hand to the client on request. The file contains personal data — handle it carefully and send it only to the client.",
    exportButton: "Export data (JSON)",
    exporting: "Exporting…",
    exportDone: "Client data file downloaded. Check your downloads folder.",
    exportUnavailable:
      "Export is not enabled yet — activate batch 3 first, because an export must be complete from the database, not from the displayed list.",
    exportNoPermission: "Export is owner/manager only for your current role.",
    exportFailed: "Could not export the data. No file was downloaded; try again.",
    deleteTitle: "Delete client data (anonymise)",
    deleteHint:
      "When a client asks for their data to be deleted, execute it here. Execution is immediate and irreversible: their upcoming appointments are cancelled, and their identity is scrubbed from their file, appointments and notifications (name, phone, notes), while appointment dates, statuses, services and amounts remain anonymised so salon records stay coherent.",
    deleteButton: "Delete client data…",
    deleteNoPermission: "Deleting data is owner/manager only for your current role.",
    deleteUnavailable: "Deleting data is not enabled yet — activate batch 3 (database update) first.",
    deleteDialogTitle: "Confirm permanent client data deletion",
    deleteDialogBody: (name: string) =>
      `“${name}”'s data will be deleted immediately and irreversibly: upcoming appointments are cancelled, and their name, phone and notes are scrubbed from their file, appointments and salon notifications, while appointment dates, statuses, services and amounts remain without identity. If the client returns later they start with a fresh record.`,
    deleteAck: "I understand deletion executes immediately, the client's upcoming appointments will be cancelled, and it cannot be undone.",
    deleteConfirm: "Execute deletion permanently",
    deleteCancel: "Cancel",
    deleting: "Executing…",
    deleteDone: (cancelled: number) =>
      `Client data deleted and identity anonymised in records${cancelled > 0 ? `; ${cancelled} upcoming appointment(s) cancelled` : ""}.`,
    deleteFailed: "Could not execute the deletion. No data was deleted; try again.",
    loadMore: "Show more clients",
    hasNotes: "Has notes",
    statsCompleted: (n: number) => `${n} completed`,
    statsNoShow: (n: number) => `${n} no-show`,
    statsCancelled: (n: number) => `${n} cancelled`,
    close: "Close",
  },
} as const;

function isMissingBackend(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const message = error.message || "";
  return (
    error.code === "PGRST202" ||
    error.code === "PGRST205" ||
    error.code === "42P01" ||
    error.code === "42883" ||
    /does not exist|schema cache|Could not find the (table|function)/i.test(message)
  );
}
const digitsOnly = (value: string) => value.replace(/\D/g, "");
// Masked form for lists: keep only the last 4 digits, e.g. ••• ••• 1234.
// The full number is never rendered in a list, even if the payload had it.
export function maskPhone(phone: string): string {
  const digits = digitsOnly(phone || "");
  if (digits.length < 4) return "•••";
  return `••• ••• ${digits.slice(-4)}`;
}
const formatDate = (iso: string | null, lang: Lang) => {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  return new Intl.DateTimeFormat(lang === "ar" ? "ar-SA-u-nu-latn" : "en-GB", {
    dateStyle: "medium",
  }).format(date);
};
const formatDateTime = (iso: string, lang: Lang) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(lang === "ar" ? "ar-SA-u-nu-latn" : "en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
};

export default function ClientRecord({
  db,
  salonId,
  lang,
  role,
  specialists,
}: {
  db: SupabaseClient | null;
  salonId: string;
  lang: Lang;
  role: string;
  specialists: ClientSpecialist[];
}) {
  const t = copy[lang];
  const permissions =
    role in CLIENT_PERMISSIONS ? CLIENT_PERMISSIONS[role as SalonRole] : null;
  const [mode, setMode] = useState<"rpc" | "derived">("rpc");
  const [truncated, setTruncated] = useState(false);
  const [clients, setClients] = useState<ClientRow[]>([]);
  const [derivedHistory, setDerivedHistory] = useState<Record<string, HistoryRow[]>>({});
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ClientRow | null>(null);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(false);
  const [form, setForm] = useState({ preference: "", allergy: "" });
  const [consent, setConsent] = useState(false);
  const [savingNotes, setSavingNotes] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteAck, setDeleteAck] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [totalCount, setTotalCount] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [notice, setNotice] = useState<{ kind: "info" | "success" | "warning" | "danger"; text: string } | null>(null);
  const detailRef = useRef<HTMLDivElement | null>(null);

  const loadDerived = useCallback(async (): Promise<boolean> => {
    if (!db) return false;
    let derived = await db
      .from("appointments")
      .select(
        "id,customer_name,customer_phone,starts_at,status,service_name_ar_snapshot,service_name_en_snapshot,barber_id",
      )
      .eq("salon_id", salonId)
      .order("starts_at", { ascending: false })
      .limit(DERIVED_LIMIT);
    if (derived.error && (derived.error.code === "42501" ||
        /permission denied/i.test(derived.error.message || ""))) {
      // Phone is RPC-only after the batch-3 migration; derived mode
      // then groups by name with masked (empty) phones.
      derived = await db
        .from("appointments")
        .select(
          "id,customer_name,starts_at,status,service_name_ar_snapshot,service_name_en_snapshot,barber_id",
        )
        .eq("salon_id", salonId)
        .order("starts_at", { ascending: false })
        .limit(DERIVED_LIMIT) as typeof derived;
    }
    const { data, error } = derived;
    if (error) return false;
    const rows = (data || []) as (HistoryRow & { customer_name: string; customer_phone: string })[];
    setTruncated(rows.length >= DERIVED_LIMIT);
    const now = Date.now();
    const byPhone = new Map<string, ClientRow>();
    const histories: Record<string, HistoryRow[]> = {};
    const barberCounts = new Map<string, Map<string, number>>();
    for (const row of rows) {
      const digits = digitsOnly(row.customer_phone || "");
      const id = digits ? `phone:${digits}` : `name:${row.customer_name}`;
      histories[id] = [...(histories[id] || []), row];
      if (row.barber_id) {
        const counts = barberCounts.get(id) || new Map<string, number>();
        counts.set(row.barber_id, (counts.get(row.barber_id) || 0) + 1);
        barberCounts.set(id, counts);
      }
      const existing = byPhone.get(id);
      const starts = new Date(row.starts_at).getTime();
      if (!existing) {
        byPhone.set(id, {
          id,
          display_name: row.customer_name,
          phone_masked: maskPhone(row.customer_phone),
          phone_full: null,
          phone_digits: digits,
          preferred_barber_id: null,
          preference_notes: "",
          allergy_notes: "",
          notes_consent_at: null,
          appointments_count: 1,
          last_appointment_at: starts <= now ? row.starts_at : null,
          next_appointment_at: starts > now ? row.starts_at : null,
          has_notes: false,
          stats: null,
        });
      } else {
        existing.appointments_count += 1;
        if (starts <= now && (!existing.last_appointment_at || row.starts_at > existing.last_appointment_at)) {
          existing.last_appointment_at = row.starts_at;
        }
        if (starts > now && (!existing.next_appointment_at || row.starts_at < existing.next_appointment_at)) {
          existing.next_appointment_at = row.starts_at;
        }
      }
    }
    for (const [id, counts] of barberCounts) {
      const client = byPhone.get(id);
      if (!client) continue;
      client.preferred_barber_id =
        [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
    }
    setDerivedHistory(histories);
    setClients(
      [...byPhone.values()].sort((a, b) =>
        (b.last_appointment_at || b.next_appointment_at || "").localeCompare(
          a.last_appointment_at || a.next_appointment_at || "",
        ),
      ),
    );
    setMode("derived");
    return true;
  }, [db, salonId]);

  const mapListRow = useCallback((r: Record<string, unknown>): ClientRow => ({
    id: String(r.id),
    display_name: String(r.display_name || ""),
    // Re-mask defensively: lists never render a full number, even though
    // list_clients returns it to front-desk roles.
    phone_masked: maskPhone(String(r.phone_normalized || "")),
    phone_full: null,
    phone_digits: digitsOnly(String(r.phone_normalized || "")),
    preferred_barber_id: null,
    preference_notes: "",
    allergy_notes: "",
    notes_consent_at: (r.notes_consent_at as string) || null,
    appointments_count: Number(r.appointments_count) || 0,
    last_appointment_at: (r.last_visit_at as string) || null,
    next_appointment_at: (r.next_appointment_at as string) || null,
    has_notes: Boolean(r.has_notes),
    stats: null,
  }), []);

  // Server-side search (list_clients p_search) debounced; derived mode
  // filters locally. Reloads also reset pagination.
  useEffect(() => {
    if (!db || !salonId || !permissions) return;
    let live = true;
    const timer = setTimeout(
      () => {
        setLoading(true);
        setLoadError(false);
        setSelectedId(null);
        setDetail(null);
        (async () => {
          const { data, error } = await db.rpc("list_clients", {
            p_salon_id: salonId,
            p_search: search.trim() || null,
            p_include_archived: false,
            p_limit: 100,
            p_cursor_name: null,
            p_cursor_id: null,
          });
          if (!live) return;
          if (error) {
            if (isMissingBackend(error)) {
              const ok = await loadDerived();
              if (!live) return;
              if (!ok) setLoadError(true);
              else setTotalCount(0);
            } else setLoadError(true);
            setLoading(false);
            return;
          }
          const rows = (Array.isArray(data) ? data : []) as Record<string, unknown>[];
          setMode("rpc");
          setTruncated(false);
          setClients(rows.filter((r) => r && typeof r.id === "string").map(mapListRow));
          setTotalCount(rows.length ? Number(rows[0].total_count) || rows.length : 0);
          setLoading(false);
        })();
      },
      search ? 350 : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // permissions is derived from role; reload on role/salon/search change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, salonId, role, reloadKey, search, loadDerived, mapListRow]);

  const loadMore = async () => {
    if (!db || loadingMore || mode !== "rpc" || !clients.length) return;
    const last = clients[clients.length - 1];
    setLoadingMore(true);
    try {
      const { data, error } = await db.rpc("list_clients", {
        p_salon_id: salonId,
        p_search: search.trim() || null,
        p_include_archived: false,
        p_limit: 100,
        p_cursor_name: last.display_name,
        p_cursor_id: last.id,
      });
      if (error) {
        setNotice({ kind: "danger", text: t.loadError });
        return;
      }
      const rows = (Array.isArray(data) ? data : []) as Record<string, unknown>[];
      setClients((current) => [
        ...current,
        ...rows
          .filter((r) => r && typeof r.id === "string")
          .map(mapListRow)
          .filter((row) => !current.some((c) => c.id === row.id)),
      ]);
    } finally {
      setLoadingMore(false);
    }
  };

  const filtered = useMemo(() => {
    if (mode === "rpc") return clients;
    const query = search.trim().toLowerCase();
    const queryDigits = digitsOnly(search);
    if (!query) return clients;
    return clients.filter(
      (c) =>
        c.display_name.toLowerCase().includes(query) ||
        (queryDigits.length >= 2 && c.phone_digits.includes(queryDigits)),
    );
  }, [clients, search, mode]);

  const openClient = async (client: ClientRow) => {
    setSelectedId(client.id);
    setNotice(null);
    setConsent(false);
    setDetailError(false);
    if (mode === "derived" || !db) {
      setDetail(client);
      setHistory(derivedHistory[client.id] || []);
      setForm({ preference: "", allergy: "" });
      requestAnimationFrame(() => detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
      return;
    }
    setDetailLoading(true);
    setDetail(client);
    setHistory([]);
    const { data, error } = await db.rpc("get_client", {
      p_salon_id: salonId,
      p_client_id: client.id,
    });
    setDetailLoading(false);
    if (error || !data) {
      setDetailError(true);
      return;
    }
    const raw = (Array.isArray(data) ? data[0] : data) as Record<string, unknown>;
    const recent = (Array.isArray(raw.recent_appointments)
      ? raw.recent_appointments
      : []) as HistoryRow[];
    // Preferred specialist is derived (no column yet): most-booked in the
    // recent history, labelled as derived in the UI.
    const counts = new Map<string, number>();
    for (const row of recent) {
      if (row.barber_id) counts.set(row.barber_id, (counts.get(row.barber_id) || 0) + 1);
    }
    const derivedPreferred =
      [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
    const stats = (raw.stats || {}) as Record<string, unknown>;
    const merged: ClientRow = {
      ...client,
      display_name: String(raw.display_name || client.display_name),
      phone_masked: maskPhone(String(raw.phone_normalized || client.phone_masked)),
      phone_full:
        permissions?.fullPhone && !raw.phone_masked && typeof raw.phone_normalized === "string"
          ? raw.phone_normalized
          : null,
      preferred_barber_id: derivedPreferred,
      preference_notes: String(raw.preference_notes || ""),
      allergy_notes: String(raw.sensitivity_notes || ""),
      notes_consent_at: (raw.notes_consent_at as string) || null,
      appointments_count: Number(stats.appointments_count) || client.appointments_count,
      stats: {
        completed: Number(stats.completed_count) || 0,
        noShow: Number(stats.no_show_count) || 0,
        cancelled: Number(stats.cancelled_count) || 0,
      },
    };
    setDetail(merged);
    setHistory(recent);
    setForm({
      preference: merged.preference_notes,
      allergy: merged.allergy_notes,
    });
    requestAnimationFrame(() => detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  const notesChanged =
    !!detail &&
    (form.preference.trim() !== detail.preference_notes.trim() ||
      form.allergy.trim() !== detail.allergy_notes.trim());
  const hasNotes = form.preference.trim().length > 0 || form.allergy.trim().length > 0;

  const saveNotes = async () => {
    if (!db || !detail || savingNotes) return;
    if (mode === "derived") {
      setNotice({ kind: "warning", text: t.notesUnavailable });
      return;
    }
    if (hasNotes && !consent && !detail.notes_consent_at) {
      setNotice({ kind: "danger", text: t.consentRequired });
      return;
    }
    if (hasNotes && notesChanged && !consent) {
      // Any change to stored notes needs fresh explicit confirmation.
      setNotice({ kind: "danger", text: t.consentRequired });
      return;
    }
    setSavingNotes(true);
    setNotice(null);
    try {
      const { data, error } = await db.rpc("update_client_notes", {
        p_salon_id: salonId,
        p_client_id: detail.id,
        p_preference_notes: form.preference.trim() || null,
        p_sensitivity_notes: form.allergy.trim() || null,
        p_consent: hasNotes ? consent : false,
        p_consent_source: hasNotes && consent ? "client_confirmed_in_studio" : null,
      });
      if (error) {
        setNotice({
          kind: isMissingBackend(error) ? "warning" : "danger",
          text: isMissingBackend(error)
            ? t.notesUnavailable
            : /CLIENT_NOTES_CONSENT_REQUIRED/.test(error.message || "")
              ? t.consentRequired
              : t.notesFailed,
        });
        return;
      }
      const raw = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;
      setDetail((current) =>
        current
          ? {
              ...current,
              preference_notes: form.preference.trim(),
              allergy_notes: form.allergy.trim(),
              notes_consent_at: hasNotes
                ? String(raw?.notes_consent_at || current.notes_consent_at || new Date().toISOString())
                : null,
              has_notes: hasNotes,
            }
          : current,
      );
      setClients((current) =>
        current.map((c) => (c.id === detail.id ? { ...c, has_notes: hasNotes } : c)),
      );
      setConsent(false);
      setNotice({ kind: "success", text: t.notesSaved });
    } finally {
      setSavingNotes(false);
    }
  };

  const exportClient = async () => {
    if (!db || !detail || exporting) return;
    if (mode === "derived") {
      setNotice({ kind: "warning", text: t.exportUnavailable });
      return;
    }
    setExporting(true);
    setNotice(null);
    try {
      const { data, error } = await db.rpc("export_client_data", {
        p_salon_id: salonId,
        p_client_id: detail.id,
      });
      if (error || data == null) {
        setNotice({
          kind: error && isMissingBackend(error) ? "warning" : "danger",
          text: error && isMissingBackend(error) ? t.exportUnavailable : t.exportFailed,
        });
        return;
      }
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `client-data-${detail.id}.json`;
      link.click();
      URL.revokeObjectURL(url);
      setNotice({ kind: "success", text: t.exportDone });
    } finally {
      setExporting(false);
    }
  };

  const requestDeletion = async () => {
    if (!db || !detail || deleting || !deleteAck) return;
    setDeleting(true);
    setNotice(null);
    try {
      const { data, error } = await db.rpc("anonymize_client", {
        p_salon_id: salonId,
        p_client_id: detail.id,
        p_confirm: true,
      });
      if (error) {
        setNotice({
          kind: isMissingBackend(error) ? "warning" : "danger",
          text: isMissingBackend(error) ? t.deleteUnavailable : t.deleteFailed,
        });
        return;
      }
      const row = (Array.isArray(data) ? data[0] : data) as
        | { cancelled_future_appointments?: unknown }
        | null;
      const cancelled = Number(row?.cancelled_future_appointments) || 0;
      setClients((current) => current.filter((c) => c.id !== detail.id));
      setTotalCount((current) => Math.max(0, current - 1));
      setDetail(null);
      setSelectedId(null);
      setDeleteOpen(false);
      setDeleteAck(false);
      setNotice({ kind: "success", text: t.deleteDone(cancelled) });
    } finally {
      setDeleting(false);
    }
  };

  const specialistName = (id: string | null) => {
    if (!id) return "";
    const found = specialists.find((s) => s.id === id);
    if (!found) return "";
    return lang === "en" && found.display_name_en ? found.display_name_en : found.display_name;
  };
  const roleNotice =
    role === "owner" || role === "manager"
      ? t.roleOwnerManager
      : role === "receptionist"
        ? t.roleReceptionist
        : t.roleSpecialist;

  if (!permissions) {
    return (
      <section className="owner-panel" aria-label={t.title}>
        <div className={styles.root}>
          <div className={styles.head}>
            <h2>
              <UserRound size={20} aria-hidden="true" /> {t.title}
            </h2>
          </div>
          <p className={`${styles.notice} ${styles.noticeWarning}`} role="status">
            <ShieldAlert size={18} aria-hidden="true" /> {t.noAccess}
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className="owner-panel" aria-label={t.title}>
      <div className={styles.root}>
        <div>
          <div className={styles.head}>
            <h2>
              <UserRound size={20} aria-hidden="true" /> {t.title}
            </h2>
          </div>
          <p className={styles.intro}>{t.intro}</p>
        </div>

        <p className={`${styles.notice} ${styles.noticeInfo}`} role="status">
          <ShieldAlert size={18} aria-hidden="true" /> {roleNotice}
        </p>
        {mode === "derived" && !loading && (
          <p className={`${styles.notice} ${styles.noticeWarning}`} role="status">
            <TriangleAlert size={18} aria-hidden="true" /> {t.derivedMode}
            {truncated && <> {t.derivedTruncated}</>}
          </p>
        )}
        {notice && (
          <p
            className={`${styles.notice} ${
              notice.kind === "success"
                ? styles.noticeSuccess
                : notice.kind === "danger"
                  ? styles.noticeDanger
                  : notice.kind === "warning"
                    ? styles.noticeWarning
                    : styles.noticeInfo
            }`}
            role="status"
          >
            <Info size={18} aria-hidden="true" /> {notice.text}
          </p>
        )}

        <div className={styles.searchRow}>
          <label className={styles.field}>
            {t.search}
            <input
              className={styles.input}
              type="search"
              placeholder={t.searchPlaceholder}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <span className="owner-badge" aria-hidden="true">
            <Search size={14} aria-hidden="true" /> {filtered.length}
          </span>
        </div>

        {loading ? (
          <div className={styles.skeleton} aria-busy="true" aria-label={t.loading}>
            <div className={styles.skeletonRow} />
            <div className={styles.skeletonRow} />
            <div className={styles.skeletonRow} />
          </div>
        ) : loadError ? (
          <div className={styles.stateBox} role="alert">
            <strong>{t.loadError}</strong>
            <button
              type="button"
              className="owner-small-primary"
              onClick={() => setReloadKey((k) => k + 1)}
            >
              {t.retry}
            </button>
          </div>
        ) : !clients.length ? (
          <div className={styles.stateBox}>
            <strong>{t.empty}</strong>
            <p>{t.emptyHint}</p>
          </div>
        ) : !filtered.length ? (
          <div className={styles.stateBox}>
            <strong>{t.noResults}</strong>
            <p>{t.noResultsHint}</p>
          </div>
        ) : (
          <>
            <p className={styles.countNote} role="status">
              {t.showing(
                Math.min(filtered.length, RENDER_LIMIT),
                mode === "rpc" ? Math.max(totalCount, filtered.length) : filtered.length,
              )}
            </p>
            <ul className={styles.clientList}>
              {filtered.slice(0, RENDER_LIMIT).map((client) => (
                <li key={client.id}>
                  <button
                    type="button"
                    className={`${styles.clientRow} ${selectedId === client.id ? styles.clientRowSelected : ""}`}
                    aria-pressed={selectedId === client.id}
                    onClick={() => void openClient(client)}
                  >
                    <span className={styles.clientRowTop}>
                      <span className={styles.clientName}>{client.display_name}</span>
                      <span className="owner-badge">{t.appointmentsCount(client.appointments_count)}</span>
                      {client.has_notes && <span className="owner-badge">{t.hasNotes}</span>}
                      {client.next_appointment_at && (
                        <span className="owner-badge owner-next-badge">
                          {t.nextVisit}: {formatDate(client.next_appointment_at, lang)}
                        </span>
                      )}
                    </span>
                    <span className={styles.clientMeta}>
                      <span className={styles.maskedPhone}>{client.phone_masked}</span>
                      {client.last_appointment_at && (
                        <span>
                          {t.lastVisit}: {formatDate(client.last_appointment_at, lang)}
                        </span>
                      )}
                      {specialistName(client.preferred_barber_id) && (
                        <span>
                          {t.derivedPreferred}:{" "}
                          {specialistName(client.preferred_barber_id)}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {mode === "rpc" && clients.length < totalCount && (
              <div className={styles.actions}>
                <button
                  type="button"
                  className="owner-small-primary"
                  disabled={loadingMore}
                  onClick={() => void loadMore()}
                >
                  {t.loadMore}
                </button>
              </div>
            )}
          </>
        )}

        {detail && (
          <div className={styles.detail} ref={detailRef} aria-label={detail.display_name}>
            <div className={styles.detailHead}>
              <div style={{ flex: "1 1 220px", minWidth: 0 }}>
                <h3>{detail.display_name}</h3>
                <div className={styles.phoneLine}>
                  {detail.phone_full ? (
                    <a className={styles.phoneLink} href={`tel:${detail.phone_full}`} dir="ltr">
                      <Phone size={16} aria-hidden="true" /> {detail.phone_full}
                    </a>
                  ) : (
                    <>
                      <span className={styles.maskedPhone}>{detail.phone_masked}</span>
                      <span className={styles.countNote}>{t.phoneMaskedNote}</span>
                    </>
                  )}
                </div>
                <div className={styles.badgeRow}>
                  <span className="owner-badge">{t.appointmentsCount(detail.appointments_count)}</span>
                  {detail.last_appointment_at && (
                    <span className="owner-badge status-cancelled">
                      {t.lastVisit}: {formatDate(detail.last_appointment_at, lang)}
                    </span>
                  )}
                  {detail.next_appointment_at && (
                    <span className="owner-badge owner-next-badge">
                      {t.nextVisit}: {formatDate(detail.next_appointment_at, lang)}
                    </span>
                  )}
                  {detail.stats && (
                    <>
                      <span className="owner-badge">{t.statsCompleted(detail.stats.completed)}</span>
                      <span className="owner-badge status-cancelled">{t.statsNoShow(detail.stats.noShow)}</span>
                      <span className="owner-badge status-cancelled">{t.statsCancelled(detail.stats.cancelled)}</span>
                    </>
                  )}
                  {specialistName(detail.preferred_barber_id) && (
                    <span className="owner-badge">
                      {t.derivedPreferred}: {specialistName(detail.preferred_barber_id)}
                    </span>
                  )}
                </div>
              </div>
              {db && role !== "specialist" && (
                <ClientLoyaltyPanel db={db} salonId={salonId} clientId={detail.id}
                  lang={lang} canRedeem={role === "owner" || role === "manager"} />
              )}
              <button
                type="button"
                className="owner-small-primary"
                onClick={() => {
                  setDetail(null);
                  setSelectedId(null);
                }}
              >
                {t.close}
              </button>
            </div>

            {detailLoading ? (
              <div className={styles.skeleton} aria-busy="true" aria-label={t.historyLoading}>
                <div className={styles.skeletonRow} />
                <div className={styles.skeletonRow} />
              </div>
            ) : detailError ? (
              <div className={styles.stateBox} role="alert">
                <strong>{t.historyError}</strong>
                <button
                  type="button"
                  className="owner-small-primary"
                  onClick={() => {
                    const row = clients.find((c) => c.id === detail.id);
                    if (row) void openClient(row);
                  }}
                >
                  {t.retry}
                </button>
              </div>
            ) : (
              <>
                <div className={styles.block}>
                  <h4 className={styles.sectionTitle}>{t.historyTitle}</h4>
                  {history.length ? (
                    <ul className={styles.historyList}>
                      {[...history]
                        .sort((a, b) => b.starts_at.localeCompare(a.starts_at))
                        .map((row) => {
                          const upcoming = new Date(row.starts_at).getTime() > Date.now();
                          return (
                            <li key={row.id} className={styles.historyItem}>
                              <span className={styles.historyTop}>
                                <strong>
                                  {(lang === "ar"
                                    ? row.service_name_ar_snapshot
                                    : row.service_name_en_snapshot || row.service_name_ar_snapshot) || "—"}
                                </strong>
                                {upcoming && (
                                  <span className="owner-badge owner-next-badge">{t.upcoming}</span>
                                )}
                                <span className={`owner-badge status-${row.status}`}>
                                  {t.statuses[row.status] || row.status}
                                </span>
                              </span>
                              <span className={styles.historyMeta}>
                                <span>{formatDateTime(row.starts_at, lang)}</span>
                                {specialistName(row.barber_id) && (
                                  <span>
                                    {t.withSpecialist} {specialistName(row.barber_id)}
                                  </span>
                                )}
                              </span>
                            </li>
                          );
                        })}
                    </ul>
                  ) : (
                    <div className={styles.stateBox}>
                      <p>{t.historyEmpty}</p>
                    </div>
                  )}
                </div>

                <hr className={styles.divider} />

                <div className={styles.block}>
                  <h4 className={styles.sectionTitle}>{t.notesTitle}</h4>
                  <p className={styles.sectionHint}>{t.notesHint}</p>
                  {!permissions.editNotes && (
                    <p className={`${styles.notice} ${styles.noticeInfo}`} role="status" style={{ marginBottom: 14 }}>
                      <Info size={18} aria-hidden="true" /> {t.notesViewOnly}
                    </p>
                  )}
                  <div className={styles.grid2}>
                    <span className={styles.countNote} style={{ gridColumn: "1 / -1" }}>
                      {detail.notes_consent_at
                        ? t.consentRecorded(formatDate(detail.notes_consent_at, lang))
                        : t.consentNone}
                    </span>
                    <label className={styles.field}>
                      {t.preferenceNotes}
                      <textarea
                        className={styles.textarea}
                        maxLength={2000}
                        placeholder={t.preferencePlaceholder}
                        value={form.preference}
                        disabled={!permissions.editNotes || mode === "derived"}
                        onChange={(e) => setForm((f) => ({ ...f, preference: e.target.value }))}
                      />
                    </label>
                    <label className={styles.field}>
                      {t.allergyNotes}
                      <textarea
                        className={styles.textarea}
                        maxLength={2000}
                        placeholder={t.allergyPlaceholder}
                        value={form.allergy}
                        disabled={!permissions.editNotes || mode === "derived"}
                        onChange={(e) => setForm((f) => ({ ...f, allergy: e.target.value }))}
                      />
                      <small>{t.allergyWarning}</small>
                    </label>
                  </div>
                  {permissions.editNotes && mode === "rpc" && (
                    <>
                      <label className={styles.consent} style={{ marginTop: 16 }}>
                        <input
                          type="checkbox"
                          checked={consent}
                          onChange={(e) => setConsent(e.target.checked)}
                        />
                        <span>{t.consentLabel}</span>
                      </label>
                      <div className={styles.actions} style={{ marginTop: 16 }}>
                        <button
                          type="button"
                          className="owner-primary"
                          disabled={savingNotes || !notesChanged}
                          onClick={() => void saveNotes()}
                        >
                          {savingNotes ? t.savingNotes : t.saveNotes}
                        </button>
                      </div>
                    </>
                  )}
                  {permissions.editNotes && mode === "derived" && (
                    <p className={`${styles.notice} ${styles.noticeWarning}`} role="status" style={{ marginTop: 14 }}>
                      <TriangleAlert size={18} aria-hidden="true" /> {t.notesUnavailable}
                    </p>
                  )}
                </div>

                <hr className={styles.divider} />

                <div className={styles.block}>
                  <h4 className={styles.sectionTitle}>{t.exportTitle}</h4>
                  <p className={styles.sectionHint}>{t.exportHint}</p>
                  <div className={styles.actions}>
                    <button
                      type="button"
                      className="owner-small-primary"
                      disabled={!permissions.exportData || mode === "derived" || exporting}
                      title={
                        !permissions.exportData
                          ? t.exportNoPermission
                          : mode === "derived"
                            ? t.exportUnavailable
                            : undefined
                      }
                      onClick={() => void exportClient()}
                    >
                      <Download size={16} aria-hidden="true" />
                      {exporting ? t.exporting : t.exportButton}
                    </button>
                    {!permissions.exportData && <span className={styles.countNote}>{t.exportNoPermission}</span>}
                    {permissions.exportData && mode === "derived" && (
                      <span className={styles.countNote}>{t.exportUnavailable}</span>
                    )}
                  </div>
                </div>

                <div className={styles.dangerZone}>
                  <h4>{t.deleteTitle}</h4>
                  <p>{t.deleteHint}</p>
                  <div className={styles.actions}>
                    <button
                      type="button"
                      className="owner-small-danger"
                      disabled={!permissions.requestDeletion || mode === "derived"}
                      title={
                        !permissions.requestDeletion
                          ? t.deleteNoPermission
                          : mode === "derived"
                            ? t.deleteUnavailable
                            : undefined
                      }
                      onClick={() => setDeleteOpen(true)}
                    >
                      <Trash2 size={16} aria-hidden="true" /> {t.deleteButton}
                    </button>
                    {!permissions.requestDeletion && (
                      <span className={styles.countNote}>{t.deleteNoPermission}</span>
                    )}
                    {permissions.requestDeletion && mode === "derived" && (
                      <span className={styles.countNote}>{t.deleteUnavailable}</span>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {deleteOpen && detail && (
          <div className="owner-dialog-overlay" role="presentation" onClick={() => setDeleteOpen(false)}>
            <div
              className="owner-dialog"
              role="dialog"
              aria-modal="true"
              aria-label={t.deleteDialogTitle}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="owner-dialog-head">
                <h3>{t.deleteDialogTitle}</h3>
                <button type="button" aria-label={t.close} onClick={() => setDeleteOpen(false)}>
                  ×
                </button>
              </div>
              <p className="owner-dialog-summary">{t.deleteDialogBody(detail.display_name)}</p>
              <label className={styles.consent} style={{ marginTop: 16 }}>
                <input
                  type="checkbox"
                  checked={deleteAck}
                  onChange={(e) => setDeleteAck(e.target.checked)}
                />
                <span>{t.deleteAck}</span>
              </label>
              <div className="owner-dialog-actions">
                <button
                  type="button"
                  className="owner-small-primary"
                  disabled={deleting}
                  onClick={() => setDeleteOpen(false)}
                >
                  {t.deleteCancel}
                </button>
                <button
                  type="button"
                  className="owner-small-danger"
                  disabled={deleting || !deleteAck}
                  onClick={() => void requestDeletion()}
                >
                  <Trash2 size={16} aria-hidden="true" />
                  {deleting ? t.deleting : t.deleteConfirm}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

// Batch 8: loyalty balance inside the client record (get_client_loyalty
// + redeem_loyalty_points). Specialist never sees it (RPC refuses too).
function ClientLoyaltyPanel({ db, salonId, clientId, lang, canRedeem }: {
  db: SupabaseClient; salonId: string; clientId: string;
  lang: Lang; canRedeem: boolean;
}) {
  const ar = lang === "ar";
  const [data, setData] = useState<Record<string, any> | null>(null);
  const [points, setPoints] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  // One idempotency key per redeem intent (kept across a failed
  // retry) so a double-click/retry cannot deduct twice.
  const [redeemKey, setRedeemKey] = useState<string | null>(null);
  const load = useCallback(async () => {
    const { data: row, error } = await db.rpc("get_client_loyalty", {
      p_salon_id: salonId, p_client_id: clientId });
    if (!error) setData(row as Record<string, any>);
  }, [db, salonId, clientId]);
  useEffect(() => { void load(); }, [load]);
  if (!data) return null;
  return (
    <div style={{ flex: "1 1 100%", borderTop: "1px solid var(--line, #ddd)", paddingTop: 12, marginTop: 12 }}>
      <strong>{ar ? "نقاط الولاء" : "Loyalty points"}: {data.balance ?? 0}</strong>
      <span style={{ marginInlineStart: 12 }}>
        {ar ? `كسب ${data.lifetime_earned ?? 0} · استبدل ${data.lifetime_redeemed ?? 0}`
            : `earned ${data.lifetime_earned ?? 0} · redeemed ${data.lifetime_redeemed ?? 0}`}
        {Number(data.expiring_within_30_days) > 0 &&
          (ar ? ` · ينتهي قريباً ${data.expiring_within_30_days}` : ` · expiring soon ${data.expiring_within_30_days}`)}
      </span>
      {canRedeem && Number(data.balance) > 0 && (
        <span style={{ display: "inline-flex", gap: 8, marginInlineStart: 12, flexWrap: "wrap" }}>
          <input type="number" min="1" value={points} aria-label={ar ? "نقاط الاستبدال" : "Points to redeem"}
            placeholder={ar ? "نقاط الاستبدال" : "Points"} style={{ width: 130, minHeight: 44 }}
            onChange={(e) => { setPoints(e.target.value); setRedeemKey(null); }} />
          <button type="button" className="owner-small-primary" disabled={busy} onClick={async () => {
            if (busy) return;
            setBusy(true);
            const key = redeemKey || crypto.randomUUID();
            setRedeemKey(key);
            const { error } = await db.rpc("redeem_loyalty_points", {
              p_salon_id: salonId, p_client_id: clientId,
              p_points: Number(points), p_note: null,
              p_idempotency_key: key });
            if (!error) setRedeemKey(null);
            setNote(error ? (ar ? "تعذّر الاستبدال — تحقق من الرصيد والحد الأدنى." : "Redemption failed — check balance and minimum.")
                          : (ar ? "تم الاستبدال." : "Redeemed."));
            await load();
            setBusy(false);
          }}>{ar ? "استبدال" : "Redeem"}</button>
        </span>
      )}
      {note && <span role="status" style={{ marginInlineStart: 12 }}>{note}</span>}
      {(data.transactions || []).length > 0 && (
        <ul style={{ margin: "8px 0 0", paddingInlineStart: 18 }}>
          {(data.transactions as Record<string, any>[]).slice(0, 5).map((t) => (
            <li key={t.id}>{t.kind}: {t.points} · {String(t.created_at || "").slice(0, 10)}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
