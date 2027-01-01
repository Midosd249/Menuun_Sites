"use client";

// Owner studio (batch 2).
//
// Deep links: ?tab=&section=&filter=&edit=&focus= parsed with
// @/lib/owner-tabs.mjs and written back with ownerTabHref via
// history.pushState/replaceState; popstate re-parses so back/forward stay in sync.
// A tab the member's role may not see (see @/lib/roles.mjs visibleTabs)
// falls back to overview.
//
// Roles: owner/manager/receptionist/specialist all enter; revenue and
// performance are owner/manager only and are not fetched for other roles;
// content editing follows canEditContent, team access canManageTeam.
// Specialist appointment scoping is enforced by RLS — the UI renders
// whatever rows arrive.
//
// Payments are read/recorded only through get_appointment_payments /
// record_appointment_payment; payment columns are not in the appointments
// select and there is no direct payment write. Before the batch-2
// migration those RPCs (and the new salon columns) may be missing: the UI
// degrades with an honest "activate batch 2" message instead of crashing.

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CalendarDays, Check, Clock3, Copy, Eye, Languages, LogOut, MessageCircle,
  Phone, Plus, QrCode, RefreshCw, Scissors, Settings2, ShieldCheck, Star, Users, X,
} from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { requestSalonRevalidate, requestSalonRevalidateVerified } from "@/lib/revalidate-salon-client";
import { isReservedSlug } from "@/lib/reserved-slugs.mjs";
import { canEditContent, canManageTeam, canRecordPayment, canViewRevenue, visibleTabs } from "@/lib/roles.mjs";
import { ownerTabHref, parseOwnerTab } from "@/lib/owner-tabs.mjs";
import { evaluatePublishReadiness } from "@/lib/publish-readiness.mjs";
import FeaturedServicesBar, { useFeaturedServices } from "./featured-services";
import { useOwnerLocale } from "./locale-context";
import NewBookingAlerts from "./new-booking-alerts";
import SubscriptionPanel, { SubscriptionBanner } from "./subscription-panel";
import SupportButton from "./support-button";
import { isPlatformOwnerEmail, maskPhone } from "@/lib/owner-admin.mjs";

// Heavy tab/section components load on first use, not in the studio's
// First Load JS: the default overview paints with only the shell,
// alerts and banner. Each shows a light skeleton while its chunk
// arrives, and nav hover/focus preloads the tab's chunks so the
// click itself feels instant.
function OwnerTabSkeleton({ minHeight = 220 }: { minHeight?: number }) {
  return (
    <section className="owner-panel" role="status" aria-label="جارٍ التحميل" style={{ minHeight, display: "grid", placeItems: "center" }}>
      <span className="owner-spinner" />
    </section>
  );
}
// Each dynamic panel gets a skeleton matched to its real height, so
// the page below it does not jump when the chunk lands.
const panelSkeleton = (minHeight: number) =>
  function PanelSkeleton() { return <OwnerTabSkeleton minHeight={minHeight} />; };
const SalonQrCard = dynamic(() => import("./qr-card"), { loading: panelSkeleton(340), ssr: false });
const PublishPanel = dynamic(() => import("./publish-panel"), { loading: panelSkeleton(420), ssr: false });
const TemplatePicker = dynamic(() => import("./template-picker"), { loading: panelSkeleton(520), ssr: false });
const SalonMediaEditor = dynamic(() => import("./media-editor"), { loading: panelSkeleton(640), ssr: false });
const HeroVideoEditor = dynamic(() => import("./hero-video-editor"), { loading: panelSkeleton(420), ssr: false });
const NotificationsStats = dynamic(() => import("./notifications-stats"), { loading: panelSkeleton(460), ssr: false });
const PushPanel = dynamic(() => import("./push-panel"), { loading: panelSkeleton(230), ssr: false });
const TeamAccess = dynamic(() => import("./team-access"), { loading: panelSkeleton(520), ssr: false });
const AppointmentsWorkspace = dynamic(() => import("./appointments"), { loading: panelSkeleton(640), ssr: false });
const QueuePanel = dynamic(() => import("./queue-panel"), { loading: panelSkeleton(520), ssr: false });
const SpecialistSchedule = dynamic(() => import("./specialist-schedule"), { loading: panelSkeleton(520), ssr: false });
const ClientRecord = dynamic(() => import("./client-record"), { loading: panelSkeleton(480), ssr: false });
const BookingPolicySettings = dynamic(() => import("./reminders").then((m) => m.BookingPolicySettings), { loading: panelSkeleton(560), ssr: false });
const DueRemindersPanel = dynamic(() => import("./reminders").then((m) => m.DueRemindersPanel), { loading: panelSkeleton(240), ssr: false });
const DepositSettings = dynamic(() => import("./deposit-settings").then((m) => m.DepositSettings), { loading: panelSkeleton(520), ssr: false });
const ActivationWizard = dynamic(() => import("./activation-wizard"), { loading: panelSkeleton(640), ssr: false });
const Batch8Studio = dynamic(() => import("./batch8/studio"), { loading: panelSkeleton(560), ssr: false });

const TAB_PRELOADS: Record<string, Array<() => Promise<unknown>>> = {
  // Overview panels are dynamic too: preload them like every tab so
  // the default view never waits on a chunk after data paints.
  overview: [
    () => import("./reminders"), () => import("./push-panel"),
    () => import("./notifications-stats"),
  ],
  appointments: [() => import("./appointments"), () => import("./client-record")],
  team: [() => import("./specialist-schedule"), () => import("./team-access")],
  growth: [() => import("./batch8/studio")],
  settings: [
    () => import("./media-editor"), () => import("./template-picker"),
    () => import("./hero-video-editor"), () => import("./publish-panel"),
    () => import("./qr-card"), () => import("./deposit-settings"),
    () => import("./reminders"),
  ],
};
const SECTION_PRELOADS: Record<string, Array<() => Promise<unknown>>> = {
  "appointments:list": [() => import("./appointments")],
  "appointments:queue": [() => import("./queue-panel")],
  "appointments:clients": [() => import("./client-record")],
  "team:schedule": [() => import("./specialist-schedule")],
  "team:members": [() => import("./team-access")],
  "team:invitations": [() => import("./team-access")],
  "settings:media": [
    () => import("./media-editor"), () => import("./template-picker"),
    () => import("./hero-video-editor"),
  ],
  "settings:links": [() => import("./media-editor")],
  "settings:policies": [() => import("./reminders"), () => import("./deposit-settings")],
  "settings:slug": [() => import("./publish-panel"), () => import("./qr-card")],
};
function preloadTab(tab: string, section?: string | null) {
  const loads = (section && SECTION_PRELOADS[tab + ":" + section]) || TAB_PRELOADS[tab] || [];
  for (const load of loads) void load().catch(() => {});
}
import { limitErrorKind, limitErrorMessage } from "./batch5-contract.mjs";
import { studioErrorMessage } from "@/lib/studio-errors.mjs";
import {
  LEGAL_LINKS, SUPPORT_HOURS, SUPPORT_WHATSAPP_DISPLAY,
  supportMessage, supportWhatsAppUrl,
} from "@/lib/support.mjs";

type Lang = "ar" | "en";
type Tab = "overview" | "appointments" | "services" | "team" | "growth" | "settings";
// Section values come from lib/owner-tabs.mjs (OWNER_TAB_SECTIONS):
// profile = identity + contact, media = appearance + photos,
// links = social, slug = slug change + publish/QR.
type SettingsSection = "profile" | "hours" | "media" | "links" | "policies" | "slug";
type Salon = {
  id: string; slug: string; name_ar: string | null; name_en: string | null;
  is_published: boolean; is_active?: boolean; role?: string;
  phone: string | null; whatsapp: string | null; address_ar: string | null;
  city: string | null; timezone: string | null; template_key: string; logo_url: string | null;
};
type SalonExtras = {
  tagline_ar: string | null; tagline_en: string | null;
  description_ar: string | null; description_en: string | null;
  address_en: string | null;
};
type Service = { id: string; image_url?: string | null; name_ar: string; name_en: string | null; description_ar: string | null; description_en: string | null; price_sar: number; duration_minutes: number; buffer_minutes?: number | null; is_active: boolean; sort_order: number };
type Barber = { id: string; image_url?: string | null; display_name: string; display_name_en: string | null; title_ar: string | null; title_en: string | null; bio_ar: string | null; bio_en: string | null; specialties_ar: string | null; specialties_en: string | null; availability_ar: string | null; availability_en: string | null; booking_url: string | null; is_active: boolean; sort_order: number };
type Appointment = { id: string; customer_name: string; customer_phone?: string; starts_at: string; created_at?: string; status: string; service_name_ar_snapshot: string | null; service_name_en_snapshot: string | null; price_sar_snapshot: number | null; barber_id: string | null };
type Payment = { isPaid: boolean; amount: number | null; method: string | null; paidAt: string | null };
type BusinessHour = { weekday: number; opens_at: string | null; closes_at: string | null; is_closed: boolean };
type RouteState = { tab: Tab; section: string | null; filter: string | null; edit: string | null; focus: string | null };
type DialogState =
  | { type: "cancel"; appointment: Appointment }
  | { type: "complete"; appointment: Appointment }
  | { type: "payment"; appointment: Appointment }
  | null;

const TABS: Tab[] = ["overview", "appointments", "services", "team", "growth", "settings"];
const SETTINGS_SECTIONS: SettingsSection[] = ["profile", "hours", "media", "links", "policies", "slug"];

// A pending request expires after 24h or once its start passes (mirrors the
// database lazy expiry); show it as expired instead of awaiting action.
const isExpiredPending = (a: Appointment) =>
  a.status === "pending" &&
  (new Date(a.starts_at).getTime() <= Date.now() ||
    (a.created_at ? new Date(a.created_at).getTime() < Date.now() - 24 * 3600 * 1000 : false));
const displayStatus = (a: Appointment) => (isExpiredPending(a) ? "expired" : a.status);

const statuses: Record<string, { ar: string; en: string }> = {
  pending: { ar: "بانتظار التأكيد", en: "Pending" },
  expired: { ar: "منتهي (لم يُؤكَّد)", en: "Expired (unconfirmed)" },
  confirmed: { ar: "مؤكد", en: "Confirmed" },
  reschedule_requested: { ar: "طلب إعادة جدولة", en: "Reschedule requested" },
  completed: { ar: "مكتمل", en: "Completed" },
  cancelled: { ar: "ملغي", en: "Cancelled" },
  no_show: { ar: "لم يحضر", en: "No-show" },
};

const roleLabels: Record<string, { ar: string; en: string }> = {
  owner: { ar: "المالك", en: "Owner" },
  manager: { ar: "مدير", en: "Manager" },
  receptionist: { ar: "استقبال", en: "Receptionist" },
  specialist: { ar: "مختص/مختصة", en: "Specialist" },
};

const copy = {
  ar: {
    title: "مساحة المالك", overview: "نظرة عامة", appointments: "المواعيد", services: "الخدمات والأسعار",
    team: "فريق العمل", growth: "النمو", settings: "صفحة الصالون", loading: "جارٍ تحميل مساحة العمل…",
    noSalon: "لا توجد منشأة مرتبطة بهذا الحساب.", newSalon: "إنشاء منشأة",
    nameAr: "اسم المنشأة بالعربية", nameEn: "اسم المنشأة بالإنجليزية", slug: "الرابط المختصر", create: "إنشاء",
    today: "مواعيد اليوم", pending: "بانتظار التأكيد", servicesCount: "الخدمات النشطة", teamCount: "أعضاء الفريق",
    search: "ابحث بالاسم أو الجوال", price: "السعر (ر.س)", duration: "المدة بالدقائق", add: "إضافة",
    phone: "رقم التواصل", whatsapp: "واتساب", address: "العنوان بالعربية", addressEn: "العنوان بالإنجليزية",
    city: "المدينة", timezone: "المنطقة الزمنية", save: "حفظ التغييرات", published: "منشور", unpublished: "غير منشور",
    refresh: "تحديث", logout: "تسجيل الخروج", language: "English", confirm: "تأكيد", complete: "إكمال",
    cancel: "إلغاء", error: "تعذر إكمال العملية.", saved: "تم الحفظ.", permission: "لا توجد صلاحية لهذه المنشأة.",
    preview: "معاينة الصفحة", qr: "رمز QR", viewAll: "عرض الكل", next: "التالي",
    pendingTitle: "بانتظار تأكيدك", todayTitle: "مواعيد اليوم",
    pendingEmpty: "لا طلبات بانتظار التأكيد الآن. الطلبات الجديدة ستظهر هنا فور وصولها.",
    todayEmpty: "لا مواعيد مجدولة اليوم. مواعيد الغد وما بعده في تبويب المواعيد.",
    readinessTitle: "جاهزية النشر", readinessHint: "أكمل البنود الناقصة ثم انشر صفحتك من قسم النشر.",
    readinessDone: "صفحتك منشورة وجاهزة للزوار.",
    goPublish: "فتح قسم النشر", missingItems: "بنود ناقصة",
    readonlyReason: "دورك الحالي لا يسمح بتحرير المحتوى؛ التحرير للمالك أو المدير. يمكنك الاطّلاع فقط.",
    batch2: "هذه الميزة غير مفعّلة بعد — فعّل الدفعة 2 (تحديث قاعدة البيانات) ثم أعد المحاولة.",
    filters: { all: "الكل", today: "اليوم", pending: "بانتظار التأكيد", confirmed: "مؤكد", completed: "مكتمل", cancelled: "ملغي", no_show: "لم يحضر", expired: "منتهي" } as Record<string, string>,
    appointmentsEmpty: "لا مواعيد في هذا التصنيف. جرّب تصنيفاً آخر أو امسح البحث.",
    servicesEmpty: "لا خدمات بعد. أضف أول خدمة بسعرها ومدتها من النموذج أعلاه لتظهر في صفحة الصالون.",
    teamEmpty: "لا ملفات فريق بعد. أضف أول مختص/مختصة من النموذج أعلاه ليظهر في صفحة الصالون.",
    serviceNameAr: "اسم الخدمة بالعربية", serviceNameEn: "اسم الخدمة بالإنجليزية",
    serviceDescAr: "وصف الخدمة بالعربية", serviceDescEn: "وصف الخدمة بالإنجليزية",
    active: "نشطة", inactive: "غير نشطة", activeM: "نشط", inactiveM: "غير نشط",
    edit: "تعديل", minutes: "دقيقة",
    memberNameAr: "الاسم بالعربية", memberNameEn: "الاسم بالإنجليزية",
    memberTitleAr: "المسمى بالعربية", memberTitleEn: "المسمى بالإنجليزية",
    memberBioAr: "نبذة بالعربية", memberBioEn: "نبذة بالإنجليزية",
    memberSpecAr: "التخصصات بالعربية", memberSpecEn: "التخصصات بالإنجليزية",
    memberAvailAr: "التوفر بالعربية", memberAvailEn: "التوفر بالإنجليزية",
    bookingUrl: "رابط الحجز (HTTPS)",
    profiles: "ملفات الفريق", schedule: "جدولة المختصين", members: "الأعضاء والأدوار", invitations: "الدعوات",
    apptList: "المواعيد", apptQueue: "الدور وشاشة العرض", clients: "سجل العملاء",
    accessDenied: "إدارة الأدوار والدعوات للمالك فقط.",
    sections: { profile: "الهوية والتواصل", hours: "ساعات العمل", media: "المظهر والصور", links: "روابط التواصل", policies: "السياسات والتذكيرات", slug: "الرابط والنشر" } as Record<string, string>,
    taglineAr: "الشعار النصي بالعربية", taglineEn: "الشعار النصي بالإنجليزية",
    descAr: "وصف الصالون بالعربية", descEn: "وصف الصالون بالإنجليزية",
    slugWarning: "الرابط القديم سيحوّل الزوار تلقائياً إلى الرابط الجديد (رموز QR المطبوعة تبقى تعمل)، لكن حدّث روابطك المنشورة، ولا يمكن تغيير الرابط مجدداً قبل 30 يوماً.",
    slugChange: "تغيير الرابط", slugConfirmTitle: "تأكيد تغيير الرابط",
    slugConfirmBody: "سيصبح الرابط الجديد هو الأساسي فوراً، وسيحوّل الرابط القديم الزوار إليه. لا تغيير آخر قبل 30 يوماً.",
    slugOwnerOnly: "تغيير الرابط المختصر للمالك فقط.",
    slugSaved: "تم تغيير الرابط المختصر.",
    identitySaved: "تم حفظ الهوية.", contactSaved: "تم حفظ بيانات التواصل.",
    extrasUnavailable: "الحقول الإنجليزية الجديدة (الشعار/الوصف/العنوان) غير مفعّلة بعد — فعّل الدفعة 2 لحفظها. بقية الحقول تعمل الآن.",
    mapsNote: "رابط خرائط Google يُدار مع روابط التواصل في قسم «روابط التواصل».",
    hoursTitle: "ساعات العمل", opens: "يفتح", closes: "يغلق", closed: "مغلق",
    copyToRest: "نسخ لبقية الأيام", saveHours: "حفظ ساعات العمل", hoursSaved: "تم حفظ ساعات العمل.",
    hoursSummaryOpen: "أيام العمل", hoursSummaryClosed: "أيام الإغلاق", hoursNone: "لا أيام عمل محددة بعد.",
    appearanceNote: "الشعار والصورة الرئيسية يُداران من قسم «الصور والمعرض».",
    goMedia: "فتح الصور والمعرض",
    socialNote: "روابط التواصل والموقع والخرائط في أسفل محرر الصور؛ سننقلك إليها مباشرة.",
    goSocial: "فتح روابط التواصل",
    call: "اتصال", whatsappAction: "واتساب",
    cancelTitle: "إلغاء الموعد؟", cancelBody: "سيُلغى هذا الموعد ولن يتمكن العميل من الحضور به. لا يمكن التراجع من هنا.",
    keepAppointment: "إبقاء الموعد", cancelConfirm: "نعم، إلغاء الموعد",
    completeTitle: "إكمال الموعد", completeBody: "يمكنك تسجيل الدفع الآن أو إكمال الموعد وتسجيل الدفع لاحقاً.",
    completeOnly: "إكمال دون دفع", completeAndPay: "إكمال وتسجيل الدفع",
    paymentTitle: "تسجيل الدفع", paymentMethod: "طريقة الدفع", paymentAmount: "المبلغ (ر.س)",
    cash: "نقداً", card: "بطاقة", transfer: "تحويل", recordPayment: "تسجيل الدفع", paid: "مدفوع",
    paymentUnavailable: "تسجيل الدفع غير مفعّل بعد — فعّل الدفعة 2. حالة الدفع الحالية غير متاحة للعرض.",
    paymentLoading: "جارٍ تحميل حالة الدفع…",
    paymentSaved: "تم تسجيل الدفع.",
    close: "إغلاق", dismiss: "إخفاء",
    featuredStar: "تثبيت في المختارة", featuredUnstar: "إزالة من المختارة",
    role: "دورك",
  },
  en: {
    title: "Owner workspace", overview: "Overview", appointments: "Appointments", services: "Services & pricing",
    team: "Team", growth: "Growth", settings: "Salon page", loading: "Loading workspace…",
    noSalon: "No business is linked to this account.", newSalon: "Create a business",
    nameAr: "Business name (Arabic)", nameEn: "Business name (English)", slug: "Public slug", create: "Create",
    today: "Today's appointments", pending: "Pending", servicesCount: "Active services", teamCount: "Team members",
    search: "Search name or phone", price: "Price (SAR)", duration: "Duration (minutes)", add: "Add",
    phone: "Phone", whatsapp: "WhatsApp", address: "Address (Arabic)", addressEn: "Address (English)",
    city: "City", timezone: "Time zone", save: "Save changes", published: "Published", unpublished: "Not published",
    refresh: "Refresh", logout: "Sign out", language: "العربية", confirm: "Confirm", complete: "Complete",
    cancel: "Cancel", error: "Could not complete the operation.", saved: "Changes saved.", permission: "You do not have access to this business.",
    preview: "Preview page", qr: "QR code", viewAll: "View all", next: "Next up",
    pendingTitle: "Awaiting your confirmation", todayTitle: "Today's appointments",
    pendingEmpty: "No requests are awaiting confirmation. New requests will appear here as they arrive.",
    todayEmpty: "No appointments scheduled today. Tomorrow and later are in the Appointments tab.",
    readinessTitle: "Publish readiness", readinessHint: "Complete the missing items, then publish from the Publish section.",
    readinessDone: "Your page is published and ready for visitors.",
    goPublish: "Open publish section", missingItems: "missing items",
    readonlyReason: "Your current role cannot edit content; editing is for the owner or manager. You can view only.",
    batch2: "This feature is not enabled yet — activate batch 2 (database update), then try again.",
    filters: { all: "All", today: "Today", pending: "Pending", confirmed: "Confirmed", completed: "Completed", cancelled: "Cancelled", no_show: "No-show", expired: "Expired" } as Record<string, string>,
    appointmentsEmpty: "No appointments in this filter. Try another filter or clear the search.",
    servicesEmpty: "No services yet. Add your first service with its price and duration above so it appears on the salon page.",
    teamEmpty: "No team profiles yet. Add the first specialist above so they appear on the salon page.",
    serviceNameAr: "Service name (Arabic)", serviceNameEn: "Service name (English)",
    serviceDescAr: "Service description (Arabic)", serviceDescEn: "Service description (English)",
    active: "Active", inactive: "Inactive", activeM: "Active", inactiveM: "Inactive",
    edit: "Edit", minutes: "min",
    memberNameAr: "Name (Arabic)", memberNameEn: "Name (English)",
    memberTitleAr: "Title (Arabic)", memberTitleEn: "Title (English)",
    memberBioAr: "Biography (Arabic)", memberBioEn: "Biography (English)",
    memberSpecAr: "Specialties (Arabic)", memberSpecEn: "Specialties (English)",
    memberAvailAr: "Availability (Arabic)", memberAvailEn: "Availability (English)",
    bookingUrl: "Booking URL (HTTPS)",
    profiles: "Team profiles", schedule: "Specialist schedules", members: "Members & roles", invitations: "Invitations",
    apptList: "Appointments", apptQueue: "Queue & TV display", clients: "Client records",
    accessDenied: "Role and invitation management is owner-only.",
    sections: { profile: "Identity & contact", hours: "Opening hours", media: "Appearance & photos", links: "Social links", policies: "Policies & reminders", slug: "Slug & publish" } as Record<string, string>,
    taglineAr: "Tagline (Arabic)", taglineEn: "Tagline (English)",
    descAr: "Salon description (Arabic)", descEn: "Salon description (English)",
    slugWarning: "The old link will redirect visitors to the new one (printed QR codes keep working), but update your published links — and the slug cannot change again for 30 days.",
    slugChange: "Change slug", slugConfirmTitle: "Confirm slug change",
    slugConfirmBody: "The new link becomes primary immediately and the old link redirects to it. No further change for 30 days.",
    slugOwnerOnly: "Only the owner can change the slug.",
    slugSaved: "Slug changed.",
    identitySaved: "Identity saved.", contactSaved: "Contact details saved.",
    extrasUnavailable: "The new English fields (tagline/description/address) are not enabled yet — activate batch 2 to save them. The other fields work now.",
    mapsNote: "The Google Maps link is managed with the social links in the Social links section.",
    hoursTitle: "Opening hours", opens: "Opens", closes: "Closes", closed: "Closed",
    copyToRest: "Copy to other days", saveHours: "Save hours", hoursSaved: "Opening hours saved.",
    hoursSummaryOpen: "Open days", hoursSummaryClosed: "Closed days", hoursNone: "No open days set yet.",
    appearanceNote: "The logo and hero image are managed in the Photos & gallery section.",
    goMedia: "Open photos & gallery",
    socialNote: "Social, website and maps links live at the bottom of the photo editor; we will take you straight there.",
    goSocial: "Open social links",
    call: "Call", whatsappAction: "WhatsApp",
    cancelTitle: "Cancel this appointment?", cancelBody: "This appointment will be cancelled and the customer cannot attend with it. This cannot be undone here.",
    keepAppointment: "Keep appointment", cancelConfirm: "Yes, cancel it",
    completeTitle: "Complete appointment", completeBody: "Record the payment now, or complete the appointment and record payment later.",
    completeOnly: "Complete without payment", completeAndPay: "Complete & record payment",
    paymentTitle: "Record payment", paymentMethod: "Payment method", paymentAmount: "Amount (SAR)",
    cash: "Cash", card: "Card", transfer: "Transfer", recordPayment: "Record payment", paid: "Paid",
    paymentUnavailable: "Recording payments is not enabled yet — activate batch 2. Current payment status cannot be shown.",
    paymentLoading: "Loading payment status…",
    paymentSaved: "Payment recorded.",
    close: "Close", dismiss: "Dismiss",
    featuredStar: "Pin to featured", featuredUnstar: "Remove from featured",
    role: "Your role",
  },
} as const;
type Copy = (typeof copy)["ar"];

const money = (n: number, l: Lang) =>
  new Intl.NumberFormat(l === "ar" ? "ar-SA" : "en-SA", { style: "currency", currency: "SAR", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n || 0);

// Before the batch-2 migration, writing the new profile columns fails with
// a raw Postgres "permission denied" (no column grant yet), not a
// missing-object error. Both mean the same honest thing in the studio:
// batch 2 is not activated yet.
function isBatch2BackendError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return isMissingBackend(error) || error.code === "42501" ||
    /permission denied/i.test(error.message || "");
}

function isMissingBackend(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === "PGRST202" || error.code === "PGRST205" || error.code === "42P01" || error.code === "42883" ||
    /does not exist|schema cache|Could not find the (table|function|column)/i.test(error.message || "");
}

// --- Deep-link contracts (lib/owner-tabs.mjs) ------------------------------
// parseOwnerTab(search, role) validates tab/section/filter against the
// role (a forbidden tab collapses to overview); ownerTabHref(tab, params)
// builds a round-tripping href. Note APPOINTMENT_FILTERS has no "today":
// the today view is encoded as focus=today with no filter (see below).
function parseRoute(search: string, role?: string | null): RouteState {
  const parsed = parseOwnerTab(search, role ?? null);
  return {
    tab: parsed.tab as Tab,
    section: parsed.section,
    filter: parsed.filter,
    edit: parsed.edit,
    focus: parsed.focus,
  };
}

function hrefFor(state: RouteState): string {
  return ownerTabHref(state.tab, {
    section: state.section,
    filter: state.filter,
    edit: state.edit,
    focus: state.focus,
  });
}

function allowedTabsFor(role: string | undefined): Tab[] {
  // visibleTabs fails closed ([]) for unknown roles; overview still renders
  // so the member is never stuck on a blank studio.
  return visibleTabs(role) as Tab[];
}

const safeBool = (fn: (role: string | undefined) => unknown, role: string | undefined, fallback: boolean) => {
  try { return Boolean(fn(role)); } catch { return fallback; }
};

export default function OwnerPage() {
  const initialLocale = useOwnerLocale();
  const router = useRouter();
  const [db, setDb] = useState<SupabaseClient | null>(null);
  const [lang, setLang] = useState<Lang>(initialLocale);
  const [route, setRoute] = useState<RouteState>({ tab: "overview", section: null, filter: null, edit: null, focus: null });
  const [email, setEmail] = useState("");
  const [salons, setSalons] = useState<Salon[]>([]);
  const [salon, setSalon] = useState<Salon | null>(null);
  const [hasMembership, setHasMembership] = useState(false);
  const [extras, setExtras] = useState<SalonExtras>({ tagline_ar: null, tagline_en: null, description_ar: null, description_en: null, address_en: null });
  const [extrasAvailable, setExtrasAvailable] = useState(true);
  // Extras/payments load after the core studio data paints; the
  // profile forms wait for extrasReadyFor so they never mount with
  // blank tagline/description and risk saving over real values.
  const [extrasReadyFor, setExtrasReadyFor] = useState<string | null>(null);
  const [services, setServices] = useState<Service[]>([]);
  const [barbers, setBarbers] = useState<Barber[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [payments, setPayments] = useState<Record<string, Payment>>({});
  // Starts false: payment UI appears only after get_appointment_payments
  // has actually answered (loadPayments), never on assumption.
  const [paymentsAvailable, setPaymentsAvailable] = useState(false);
  const [businessHours, setBusinessHours] = useState<BusinessHour[]>([]);
  // Deferred payments load after core paint: until the RPC answers,
  // the UI shows an honest loading state — never a false
  // "not enabled" claim.
  const [paymentsLoading, setPaymentsLoading] = useState(true);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [appointmentsTruncated, setAppointmentsTruncated] = useState(false);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [showSubscription, setShowSubscription] = useState(false);
  const t = copy[lang] as unknown as Copy;
  const errorTextRef = useRef(t.error);
  errorTextRef.current = t.error;
  const selectedSalonIdRef = useRef<string | null>(null);
  const routeRef = useRef(route);
  routeRef.current = route;

  const role = salon?.role;
  const allowedTabs = useMemo(() => allowedTabsFor(role), [role]);
  const supportMode = role === "support_edit" || role === "support_view";
  const canEdit = role === "support_edit" || (!supportMode && safeBool(canEditContent, role, role === "owner" || role === "manager"));
  const canRevenue = role === "support_edit" || (!supportMode && safeBool(canViewRevenue, role, role === "owner" || role === "manager"));
  const canTeam = safeBool(canManageTeam, role, role === "owner");
  const canPay = !supportMode && role !== "specialist" && safeBool(canRecordPayment, role, role !== "specialist");
  // Batch 4: reminders + policies are front-desk surfaces. A
  // specialist never sees them (the RPCs reject specialist too —
  // this gate keeps the UI honest instead of erroring after tap).
  const canFrontDesk = supportMode || role === "owner" || role === "manager" || role === "receptionist";
  const roleRef = useRef<string | undefined>(undefined);
  roleRef.current = role;
  const featured = useFeaturedServices(db, salon?.id || null);

  const navigate = useCallback((patch: Partial<RouteState>, mode: "push" | "replace" = "push") => {
    const next = { ...routeRef.current, ...patch };
    // Every navigation entry point (nav, stat cards, chips, banners)
    // starts fetching the destination chunk immediately, even on
    // touch devices where hover/focus preload never fires.
    preloadTab(next.tab, next.section);
    setRoute(next);
    const href = hrefFor(next);
    // Tab switches are pure client state: history.pushState updates
    // the deep link without a router round-trip / RSC refetch of the
    // whole studio. popstate below re-parses on back/forward.
    if (mode === "replace") window.history.replaceState(window.history.state, "", href);
    else window.history.pushState(window.history.state, "", href);
  }, []);

  // Initial deep link + browser back/forward.
  useEffect(() => {
    setRoute(parseRoute(window.location.search));
    const onPop = () => setRoute(parseRoute(window.location.search, roleRef.current));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // A tab this role may not see goes back to overview (URL replaced, so the
  // forbidden deep link does not stay in history).
  useEffect(() => {
    if (salon && role && !allowedTabs.includes(route.tab)) {
      navigate({ tab: "overview", section: null, edit: null }, "replace");
    }
  }, [salon, role, allowedTabs, route.tab, navigate]);

  // section=featured|notifications|revenue scrolls to that block.
  useEffect(() => {
    const target = route.section === "featured" ? "owner-focus-featured"
      : route.section === "notifications" ? "owner-focus-notifications"
      : route.section === "revenue" ? "owner-focus-revenue" : null;
    if (!target || loading) return;
    const timer = window.setTimeout(() => {
      document.getElementById(target)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [route.section, route.tab, loading]);

  // focus= scrolls to (and focuses) the matching owner-focus-* element.
  useEffect(() => {
    if (!route.focus) return;
    const timer = window.setTimeout(() => {
      const el = document.getElementById("owner-focus-" + route.focus);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
        if (el instanceof HTMLElement && el.tabIndex >= -1 && ["BUTTON", "INPUT", "SELECT", "TEXTAREA", "A"].includes(el.tagName)) el.focus({ preventScroll: true });
      }
    }, 80);
    return () => window.clearTimeout(timer);
  }, [route.focus, route.tab, route.section, loading]);

  // Overview is the default tab: warm its panel chunks while the
  // core studio data loads, so they paint with the shell.
  useEffect(() => {
    const warm = () => preloadTab("overview");
    const idle = (window as any).requestIdleCallback as
      | ((cb: () => void, opts?: { timeout: number }) => number) | undefined;
    if (idle) { const id = idle(warm, { timeout: 1500 }); return () => (window as any).cancelIdleCallback?.(id); }
    const timer = window.setTimeout(warm, 300);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    try { setDb(createSupabaseBrowserClient()); }
    catch { setNotice("Supabase configuration is missing."); setLoading(false); }
  }, []);

  const loadPayments = useCallback(async (client: SupabaseClient, salonId: string, rows: Appointment[]) => {
    setPaymentsLoading(true);
    try {
      const ids = rows.map((a) => a.id);
      // Even with no appointments, probe the RPC: availability must
      // be proven by an answer, not assumed false.
      const { data, error } = await client.rpc("get_appointment_payments", { p_salon_id: salonId, p_appointment_ids: ids });
      if (error) {
        // Pre-migration (or no permission): payment state is honestly unknown.
        setPayments({});
        setPaymentsAvailable(false);
        return;
      }
      setPaymentsAvailable(true);
    const map: Record<string, Payment> = {};
    const list = Array.isArray(data) ? data : data ? [data] : [];
    for (const row of list as Record<string, unknown>[]) {
      const id = typeof row.id === "string" ? row.id : typeof row.appointment_id === "string" ? row.appointment_id : null;
      if (!id) continue;
      map[id] = {
        isPaid: row.is_paid === true || row.paid === true || row.paid_at != null,
        amount: typeof row.paid_amount_sar === "number" ? row.paid_amount_sar : typeof row.amount === "number" ? row.amount : null,
        method: typeof row.payment_method === "string" ? row.payment_method : typeof row.method === "string" ? row.method : null,
        paidAt: typeof row.paid_at === "string" ? row.paid_at : null,
      };
    }
      setPayments(map);
    } finally {
      setPaymentsLoading(false);
    }
  }, []);

  const loadExtras = useCallback(async (client: SupabaseClient, salonId: string) => {
    try { await loadExtrasInner(client, salonId); }
    finally { setExtrasReadyFor(salonId); }
  }, []);
  const loadExtrasInner = useCallback(async (client: SupabaseClient, salonId: string) => {
    // Separate query: the new English columns may not be granted before the
    // batch-2 migration. Degrade to the Arabic fields + an honest message.
    const full = await client.from("salons")
      .select("tagline_ar,tagline_en,description_ar,description_en,address_en")
      .eq("id", salonId).maybeSingle();
    if (!full.error && full.data) {
      setExtras(full.data as SalonExtras);
      setExtrasAvailable(true);
      return;
    }
    const legacy = await client.from("salons")
      .select("tagline_ar,description_ar").eq("id", salonId).maybeSingle();
    if (!legacy.error && legacy.data) {
      setExtras({ tagline_ar: legacy.data.tagline_ar ?? null, tagline_en: null, description_ar: legacy.data.description_ar ?? null, description_en: null, address_en: null });
    } else {
      setExtras({ tagline_ar: null, tagline_en: null, description_ar: null, description_en: null, address_en: null });
    }
    setExtrasAvailable(false);
  }, []);

  const load = useCallback(async (client: SupabaseClient, chosen?: Salon | null) => {
    setNotice("");
    const { data: { user }, error: ae } = await client.auth.getUser();
    if (ae || !user) { router.replace("/login/?next=%2Fowner%2F"); return; }
    setEmail(user.email || "");
    const { data: m, error: me } = await client.from("salon_members")
      .select("salon_id,role").eq("user_id",user.id).eq("is_active",true);
    if (me) throw me;
    // Every active role enters the studio; visibleTabs decides what each
    // role sees. (Previously only owner/manager memberships were kept.)
    const memberships = (m || []) as { salon_id: string; role: string }[];
    // Support mode: a platform admin with a live client-granted permit
    // enters that salon under their own identity (manager-level for
    // edit grants, read-only receptionist view for view grants; the
    // database enforces both). ?support=<salon_id> selects it.
    let supportSalonId: string | null = null;
    try {
      const { data: grants } = await client.rpc("my_support_salons");
      if (Array.isArray(grants)) {
        for (const g of grants as { salon_id: string; level: string }[]) {
          if (!memberships.some((x) => x.salon_id === g.salon_id)) {
            memberships.push({ salon_id: g.salon_id,
              role: g.level === "edit" ? "support_edit" : "support_view" });
          }
        }
        const wanted = new URLSearchParams(window.location.search).get("support");
        if (wanted && memberships.some((x) => x.salon_id === wanted)) {
          supportSalonId = wanted;
        }
      }
    } catch { /* support backend not migrated yet */ }
    setHasMembership(memberships.length > 0);
    const ids = [...new Set(memberships.map((x) => x.salon_id))];
    if (!ids.length) {
      setSalons([]); setSalon(null); setServices([]); setBarbers([]);
      setAppointments([]); setBusinessHours([]); setPayments({});
      return;
    }
    let s: any, se: any;
    ({ data: s, error: se } = await client.from("salons")
      .select("id,slug,name_ar,name_en,is_published,is_active,phone,whatsapp,address_ar,city,timezone,template_key,logo_url")
      .in("id", ids));
    if (se && /template_key/.test(se.message || "")) {
      const fallback = await client.from("salons")
        .select("id,slug,name_ar,name_en,is_published,is_active,phone,whatsapp,address_ar,city,timezone,logo_url")
        .in("id", ids);
      s = (fallback.data || []).map((x: any) => ({ ...x, template_key: "atelier" }));
      se = fallback.error;
    }
    if (se) throw se;
    const list = ((s || []) as Salon[]).map((x) => ({ ...x, role: memberships.find((y) => y.salon_id === x.id)?.role }));
    setSalons(list);
    let persisted: string | null = null;
    try { persisted = sessionStorage.getItem("menuun-owner-selected-salon"); } catch { /* ignore */ }
    const preferred = chosen?.id || supportSalonId || selectedSalonIdRef.current || persisted;
    const active = list.find((x) => x.id === preferred) || list[0] || null;
    selectedSalonIdRef.current = active?.id || null;
    try { if (active) sessionStorage.setItem("menuun-owner-selected-salon", active.id); } catch { /* ignore */ }
    setSalon(active);
    if (!active) return;
    const serviceColumns = "id,image_url,name_ar,name_en,description_ar,description_en,price_sar,duration_minutes,is_active,sort_order";
    const [svRaw, b, a, h] = await Promise.all([
      // buffer_minutes lands with the batch-3 migration; before it the
      // select fails on the missing column and we retry without it, so
      // the studio keeps working and buffer editing stays honestly off.
      client.from("services").select(serviceColumns + ",buffer_minutes").eq("salon_id",active.id).order("sort_order"),
      client.from("barbers").select("id,image_url,display_name,display_name_en,title_ar,title_en,bio_ar,bio_en,specialties_ar,specialties_en,availability_ar,availability_en,booking_url,is_active,sort_order").eq("salon_id",active.id).order("sort_order"),
      // H2: two targeted queries. Upcoming + pending load FIRST with
      // their own generous cap, so a busy salon's history can never
      // crowd out today/upcoming/pending (the old single -90d asc
      // limit(500) silently hid them). Recent history is capped
      // separately and truncation is surfaced, never silent.
      (async () => {
        const cols = "id,customer_name,customer_phone,starts_at,created_at,status,service_name_ar_snapshot,service_name_en_snapshot,price_sar_snapshot,barber_id";
        const nowIso = new Date().toISOString();
        const [upcoming, history] = await Promise.all([
          client.from("appointments").select(cols).eq("salon_id",active.id)
            .or(`starts_at.gte.${nowIso},status.eq.pending`)
            .order("starts_at", { ascending: true }).limit(1000),
          client.from("appointments").select(cols).eq("salon_id",active.id)
            .lt("starts_at", nowIso)
            .gte("starts_at", new Date(Date.now() - 90 * 24 * 3600 * 1000).toISOString())
            .order("starts_at", { ascending: false }).limit(500),
        ]);
        const err = upcoming.error || history.error;
        if (err) return { data: null, error: err, truncated: false };
        const byId = new Map<string, any>();
        for (const row of [...(history.data || []), ...(upcoming.data || [])] as any[]) byId.set(row.id, row);
        const merged = [...byId.values()].sort((x, y) => x.starts_at.localeCompare(y.starts_at));
        return { data: merged, error: null,
          truncated: (upcoming.data || []).length >= 1000 || (history.data || []).length >= 500 };
      })(),
      client.from("business_hours").select("weekday,opens_at,closes_at,is_closed").eq("salon_id",active.id).order("weekday"),
    ]);
    let sv: { data: unknown; error: { code?: string; message?: string } | null } = svRaw;
    if (sv.error && isMissingBackend(sv.error)) {
      sv = await client.from("services").select(serviceColumns).eq("salon_id",active.id).order("sort_order");
    }
    let appts: { data: unknown; error: { code?: string; message?: string } | null; truncated?: boolean } = a as any;
    if (appts.error && (appts.error.code === "42501" || /permission denied/i.test(appts.error.message || ""))) {
      // customer_phone is served only by role-checked RPCs after the
      // batch-3 migration (specialist masking); overview cards then
      // simply omit the contact row.
      const cols2 = "id,customer_name,starts_at,created_at,status,service_name_ar_snapshot,service_name_en_snapshot,price_sar_snapshot,barber_id";
      const nowIso2 = new Date().toISOString();
      const [up2, hist2] = await Promise.all([
        client.from("appointments").select(cols2).eq("salon_id",active.id)
          .or(`starts_at.gte.${nowIso2},status.eq.pending`).order("starts_at", { ascending: true }).limit(1000),
        client.from("appointments").select(cols2).eq("salon_id",active.id)
          .lt("starts_at", nowIso2)
          .gte("starts_at", new Date(Date.now() - 90 * 24 * 3600 * 1000).toISOString())
          .order("starts_at", { ascending: false }).limit(500),
      ]);
      const byId2 = new Map<string, any>();
      for (const row of [...(hist2.data || []), ...(up2.data || [])] as any[]) byId2.set(row.id, row);
      appts = { data: [...byId2.values()].sort((x, y) => x.starts_at.localeCompare(y.starts_at)),
        error: up2.error || hist2.error,
        truncated: (up2.data || []).length >= 1000 || (hist2.data || []).length >= 500 } as any;
    }
    const fail = [sv, b, appts, h].find((x) => x.error);
    if (fail?.error) throw fail.error;
    setServices(((sv.data as Service[] | null) || []));
    setBarbers((b.data || []) as Barber[]);
    const appointmentRows = ((appts.data as Appointment[] | null) || []);
    setAppointments(active.role?.startsWith("support_")
      ? appointmentRows.map((a: any) => ({ ...a, customer_phone: a.customer_phone ? maskPhone(a.customer_phone) : a.customer_phone }))
      : appointmentRows);
    setAppointmentsTruncated(Boolean((appts as any).truncated));
    setBusinessHours((h.data || []) as BusinessHour[]);
    // Non-fatal, separate loads: new columns and payments degrade
    // honestly. They run AFTER the core data above is painted (the
    // studio shell shows as soon as services/team/appointments/hours
    // arrive) instead of holding the loading screen for two more
    // round-trips. Specialists never see payment data, so it is not
    // fetched for them.
    void Promise.all([
      loadExtras(client, active.id),
      canRecordPayment(active.role)
        ? loadPayments(client, active.id, appointmentRows)
        : Promise.resolve().then(() => { setPayments({}); setPaymentsAvailable(false); setPaymentsLoading(false); }),
    ]).catch(() => {});
  }, [router, loadExtras, loadPayments]);

  useEffect(() => {
    if (!db) return;
    let live = true;
    setLoading(true);
    load(db).catch((e) => live && setNotice(studioErrorMessage(e, lang))).finally(() => live && setLoading(false));
    const { data: { subscription } } = db.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") router.replace("/login/?next=%2Fowner%2F");
    });
    return () => { live = false; subscription.unsubscribe(); };
  }, [db, load, router]);

  // Central save wrapper: after a successful mutation, bust the
  // public salon page cache so visitors see the change now, not
  // after the 300s/60s data-cache windows. Pure loads pass
  // { revalidate: false }.
  const run = async (fn: () => Promise<void>, opts?: { revalidate?: boolean }) => {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      await fn();
      if (opts?.revalidate !== false && salon?.id) {
        requestSalonRevalidate({ salonId: salon.id });
      }
    }
    catch (e: any) { setNotice(studioErrorMessage(e, lang)); }
    finally { setBusy(false); }
  };

  const tz = salon?.timezone || "Asia/Riyadh";
  const dayKey = useCallback((iso: string) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso)), [tz]);
  const todayKey = dayKey(new Date().toISOString());

  const pendingRows = useMemo(
    () => appointments
      .filter((a) => a.status === "pending" && !isExpiredPending(a))
      .sort((x, y) => (x.created_at || x.starts_at).localeCompare(y.created_at || y.starts_at)),
    [appointments],
  );
  const todayRows = useMemo(
    () => appointments
      .filter((a) => dayKey(a.starts_at) === todayKey && !["cancelled", "no_show"].includes(a.status))
      .sort((x, y) => x.starts_at.localeCompare(y.starts_at)),
    [appointments, dayKey, todayKey],
  );
  const nextTodayId = useMemo(() => {
    const now = Date.now();
    return todayRows.find((a) => new Date(a.starts_at).getTime() >= now && a.status !== "completed")?.id || null;
  }, [todayRows]);


  const barberName = useCallback((id: string | null) => {
    const barber = barbers.find((b) => b.id === id);
    if (!barber) return null;
    return lang === "ar" ? barber.display_name : barber.display_name_en || barber.display_name;
  }, [barbers, lang]);

  async function addService(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!db || !salon || !canEdit) return;
    const f = e.currentTarget, d = new FormData(f);
    await run(async () => {
      const { error } = await db!.from("services").insert({
        salon_id: salon!.id,
        name_ar: String(d.get("name_ar") || "").trim(),
        name_en: String(d.get("name_en") || "").trim() || null,
        description_ar:String(d.get("description_ar") || "").trim() || null,
        description_en: String(d.get("description_en") || "").trim() || null,
        price_sar: Number(d.get("price")), duration_minutes: Number(d.get("duration")),
        sort_order: services.length,
      });
      if (error) throw Error(limitErrorMessage(limitErrorKind(error.message), lang) || error.message);
      await load(db!, salon);
      f.reset();
    });
  }

  async function updateService(e: FormEvent<HTMLFormElement>, service: Service) {
    e.preventDefault();
    if (!db || !salon || !canEdit) return;
    const d = new FormData(e.currentTarget);
    await run(async () => {
      const p = {
        name_ar: String(d.get("name_ar") || "").trim(),
        name_en: String(d.get("name_en") || "").trim() || null,
        description_ar:String(d.get("description_ar") || "").trim() || null,
        description_en: String(d.get("description_en") || "").trim() || null,
        price_sar: Number(d.get("price")), duration_minutes: Number(d.get("duration")),
        is_active: d.get("is_active") === "on",
      };
      if (!p.name_ar || !Number.isFinite(p.price_sar) || p.price_sar < 0 ||
          !Number.isInteger(p.duration_minutes) || p.duration_minutes < 5 || p.duration_minutes > 480) {
        throw Error(lang === "ar" ? "تحقق من اسم الخدمة والسعر والمدة." : "Check the service name, price and duration.");
      }
      const { data, error } = await db!.from("services").update(p).eq("id", service.id).eq("salon_id", salon!.id).select("id").maybeSingle();
      if (error) throw error;
      if (!data) throw Error(t.permission);
      navigate({ edit: null }, "replace");
      await load(db!, salon);
    });
  }

  async function addBarber(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!db || !salon || !canEdit) return;
    const f = e.currentTarget, d = new FormData(f);
    await run(async () => {
      const booking = String(d.get("booking_url") || "").trim();
      if (booking && !/^https:\/\//i.test(booking)) throw Error(lang === "ar" ? "رابط الحجز يجب أن يبدأ بـ HTTPS." : "The booking URL must start with HTTPS.");
      const { error } = await db!.from("barbers").insert({
        salon_id: salon!.id,
        display_name: String(d.get("name") || "").trim(),
        display_name_en:String(d.get("name_en") || "").trim() || null,
        title_ar: String(d.get("title_ar") || "").trim() || null,
        title_en: String(d.get("title_en") || "").trim() || null,
        bio_ar: String(d.get("bio") || "").trim() || null,
        bio_en: String(d.get("bio_en") || "").trim() || null,
        specialties_ar:String(d.get("specialties_ar") || "").trim() || null,
        specialties_en: String(d.get("specialties_en") || "").trim() || null,
        availability_ar: String(d.get("availability_ar") || "").trim() || null,
        availability_en: String(d.get("availability_en") || "").trim() || null,
        booking_url: booking || null, sort_order: barbers.length,
      });
      if (error) throw Error(limitErrorMessage(limitErrorKind(error.message), lang) || error.message);
      await load(db!, salon);
      f.reset();
    });
  }

  async function updateBarber(e: FormEvent<HTMLFormElement>, barber: Barber) {
    e.preventDefault();
    if (!db || !salon || !canEdit) return;
    const d = new FormData(e.currentTarget);
    await run(async () => {
      const booking = String(d.get("booking_url") || "").trim();
      if (booking && !/^https:\/\//i.test(booking)) throw Error(lang === "ar" ? "رابط الحجز يجب أن يبدأ بـ HTTPS." : "The booking URL must start with HTTPS.");
      const p = {
        display_name: String(d.get("name") || "").trim(),
        display_name_en:String(d.get("name_en") || "").trim() || null,
        title_ar: String(d.get("title_ar") || "").trim() || null,
        title_en: String(d.get("title_en") || "").trim() || null,
        bio_ar: String(d.get("bio") || "").trim() || null,
        bio_en: String(d.get("bio_en") || "").trim() || null,
        specialties_ar:String(d.get("specialties_ar") || "").trim() || null,
        specialties_en: String(d.get("specialties_en") || "").trim() || null,
        availability_ar: String(d.get("availability_ar") || "").trim() || null,
        availability_en: String(d.get("availability_en") || "").trim() || null,
        booking_url: booking || null, is_active: d.get("is_active") === "on",
      };
      if (!p.display_name) throw Error(lang === "ar" ? "أدخل اسم عضو الفريق." : "Enter the team member name.");
      const { data, error } = await db!.from("barbers").update(p).eq("id", barber.id).eq("salon_id", salon!.id).select("id").maybeSingle();
      if (error) throw error;
      if (!data) throw Error(t.permission);
      navigate({ edit: null }, "replace");
      await load(db!, salon);
    });
  }

  async function updateStatus(a: Appointment, status: string, reason?: string) {
    if (!db || !salon) return;
    await run(async () => {
      const rpc = await db!.rpc("set_appointment_status", {
        p_salon_id: salon!.id, p_appointment_id: a.id,
        p_status: status, p_reason: reason?.trim() || null,
      });
      if (rpc.error) {
        if (!isMissingBackend(rpc.error)) throw rpc.error;
        // Pre-migration fallback only: direct update (old guard).
        const { data, error } = await db!.from("appointments").update({ status })
          .eq("id", a.id).eq("salon_id", salon!.id).select("id").maybeSingle();
        if (error) throw error;
        if (!data) throw Error(t.permission);
      }
      setDialog(null);
      await load(db!, salon);
    });
  }

  async function recordPayment(a: Appointment, method: "cash" | "card" | "transfer", amount: number) {
    if (!db || !salon) return;
    await run(async () => {
      const { error } = await db!.rpc("record_appointment_payment", {
        p_salon_id: salon!.id, p_appointment_id: a.id, p_is_paid: true,
        p_paid_amount_sar: amount, p_payment_method: method,
      });
      if (error) {
        if (isMissingBackend(error)) {
          setPaymentsAvailable(false);
          throw Error(t.paymentUnavailable);
        }
        throw error;
      }
      setPayments((prev) => ({ ...prev, [a.id]: { isPaid: true, amount, method, paidAt: new Date().toISOString() } }));
      setDialog(null);
      setNotice(t.paymentSaved);
    });
  }

  async function completeWithPayment(a: Appointment, method: "cash" | "card" | "transfer", amount: number) {
    if (!db || !salon) return;
    await run(async () => {
      const rpc = await db!.rpc("set_appointment_status", {
        p_salon_id: salon!.id, p_appointment_id: a.id,
        p_status: "completed", p_reason: null,
      });
      if (rpc.error) {
        if (!isMissingBackend(rpc.error)) throw rpc.error;
        const { data, error } = await db!.from("appointments").update({ status: "completed" })
          .eq("id", a.id).eq("salon_id", salon!.id).select("id").maybeSingle();
        if (error) throw error;
        if (!data) throw Error(t.permission);
      }
      const { error: paymentError } = await db!.rpc("record_appointment_payment", {
        p_salon_id: salon!.id, p_appointment_id: a.id, p_is_paid: true,
        p_paid_amount_sar: amount, p_payment_method: method,
      });
      setDialog(null);
      await load(db!, salon);
      if (paymentError) {
        if (isMissingBackend(paymentError)) setPaymentsAvailable(false);
        throw Error(lang === "ar"
          ? "اكتمل الموعد، لكن تعذر تسجيل الدفع: " + (isMissingBackend(paymentError) ? t.paymentUnavailable : paymentError.message)
          : "Appointment completed, but payment could not be recorded: " + (isMissingBackend(paymentError) ? t.paymentUnavailable : paymentError.message));
      }
      setNotice(t.paymentSaved);
    });
  }

  async function signOut() {
    if (!db) return;
    await run(async () => {
      const { error } = await db!.auth.signOut();
      if (error) throw error;
      router.replace("/login/");
      router.refresh();
    }, { revalidate: false });
  }

  const patchSalon = (patch: Partial<Salon>) => {
    if (!salon) return;
    setSalon({ ...salon, ...patch });
    setSalons((xs) => xs.map((x) => (x.id === salon.id ? { ...x, ...patch } : x)));
  };

  const appointmentListProps = {
    lang, t, tz, payments, paymentsAvailable, paymentsLoading, canPay, barberName,
    onConfirm: (a: Appointment) => void updateStatus(a, "confirmed"),
    onComplete: (a: Appointment) => setDialog({ type: "complete", appointment: a }),
    onCancel: (a: Appointment) => setDialog({ type: "cancel", appointment: a }),
    onRecordPayment: (a: Appointment) => setDialog({ type: "payment", appointment: a }),
  };

  const nav = ([
    { id: "overview", label: t.overview, shortLabel: lang === "ar" ? "الرئيسية" : "Home", icon: CalendarDays, badge: 0 },
    { id: "appointments", label: t.appointments, shortLabel: lang === "ar" ? "المواعيد" : "Bookings", icon: Clock3, badge: pendingRows.length },
    { id: "services", label: t.services, shortLabel: lang === "ar" ? "الخدمات" : "Services", icon: Scissors, badge: 0 },
    { id: "team", label: t.team, shortLabel: lang === "ar" ? "الفريق" : "Team", icon: Users, badge: 0 },
    { id: "growth", label: t.growth, shortLabel: lang === "ar" ? "النمو" : "Growth", icon: Star, badge: 0 },
    { id: "settings", label: t.settings, shortLabel: lang === "ar" ? "الصالون" : "Salon", icon: Settings2, badge: 0 },
  ] as { id: Tab; label: string; shortLabel: string; icon: any; badge: number }[])
    .filter((n) => !role || allowedTabs.includes(n.id));

  if (loading) {
    return (
      <main className="owner-loading" dir={lang==="ar"?"rtl":"ltr"}>
        <span className="owner-spinner" />
        <p>{t.loading}</p>
      </main>
    );
  }

  const settingsSection: SettingsSection =
    route.section && SETTINGS_SECTIONS.includes(route.section as SettingsSection)
      ? (route.section as SettingsSection) : "profile";
  const teamSection = route.section === "members" || route.section === "invitations" || route.section === "schedule"
    ? route.section : "profiles";
  const apptSection = route.section === "clients" ? "clients"
    : route.section === "queue" ? "queue" : "list";
  const readiness = salon
    ? evaluatePublishReadiness({ salon, services, team: barbers, hours: businessHours })
    : null;
  const editingServiceId = route.tab === "services" ? route.edit : null;
  const editingBarberId = route.tab === "team" ? route.edit : null;

  return (
    <main className="owner-app" dir={lang==="ar"?"rtl":"ltr"} lang={lang}>
      <aside className="owner-sidebar">
        <a className="owner-brand" href="/" aria-label="Menuun">
          <img className="owner-sidebar-logo" src={lang === "ar" ? "/assets/brand/menuun/final/menuun-logo-ar.svg" : "/assets/brand/menuun/final/menuun-logo-en.svg"} alt="Menuun" />
        </a>
        <div className="owner-sidebar-label">{t.title}</div>
        <nav aria-label={t.title}>
          {nav.map((n) => (
            <button
              key={n.id}
              className={route.tab === n.id ? "owner-nav active" : "owner-nav"}
              aria-current={route.tab === n.id ? "page" : undefined}
              aria-label={n.badge ? `${n.label} (${n.badge})` : n.label}
              onMouseEnter={() => preloadTab(n.id)}
              onFocus={() => preloadTab(n.id)}
              onClick={() => navigate({ tab: n.id, section: null, edit: null, focus: null, filter: n.id === "appointments" ? route.filter : null })}
            >
              <n.icon size={18} aria-hidden="true" />
              <span className="owner-nav-label"><span className="owner-nav-label-full">{n.label}</span><span className="owner-nav-label-short" aria-hidden="true">{n.shortLabel}</span></span>
              {n.badge ? <span className="owner-nav-badge" aria-hidden="true">{n.badge}</span> : null}
            </button>
          ))}
        </nav>
        <div className="owner-sidebar-foot">
          <span className="owner-user">
            <strong>{email}</strong>
            <small>{salon?.slug || t.title}{role ? ` · ${roleLabels[role]?.[lang] || role}` : ""}</small>
          </span>
          <button className="owner-icon-button" onClick={signOut} aria-label={t.logout}>
            <LogOut size={17} aria-hidden="true" />
          </button>
        </div>
      </aside>

      <section className="owner-main">
        <header className="owner-topbar">
          <div>
            <div className="owner-topbar-brand" style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 8 }}>
              <img className="owner-header-logo" src={lang === "ar" ? "/assets/brand/menuun/final/menuun-logo-ar.svg" : "/assets/brand/menuun/final/menuun-logo-en.svg"} alt="Menuun" />
            </div>
            <h1>{salon ? (lang === "ar" ? salon.name_ar || salon.name_en : salon.name_en || salon.name_ar) : t.title}</h1>
          </div>
          <div className="owner-top-actions">
            {salons.length > 1 && (
              <select
                aria-label={lang === "ar" ? "المنشأة" : "Business"}
                value={salon?.id || ""}
                onChange={(e) => {
                  const selected = salons.find((s) => s.id === e.target.value) || null;
                  selectedSalonIdRef.current = selected?.id || null;
                  try { if (selected) sessionStorage.setItem("menuun-owner-selected-salon", selected.id); } catch { /* ignore */ }
                  void run(() => load(db!, selected), { revalidate: false });
                }}
              >
                {salons.map((s) => <option key={s.id} value={s.id}>{s.name_ar || s.name_en || s.slug}</option>)}
              </select>
            )}
            {isPlatformOwnerEmail(email) && (
              <a className="owner-icon-button owner-admin-link" href="/admin"
                aria-label={lang === "ar" ? "إدارة المنصة" : "Platform admin"}>
                <ShieldCheck size={18} aria-hidden="true" />
                <span>{lang === "ar" ? "إدارة المنصة" : "Platform admin"}</span>
              </a>
            )}
            <button
              className="owner-icon-button"
              onClick={() => {
                const next = lang === "ar" ? "en" : "ar";
                setLang(next);
                document.cookie = "menuun-locale=" + next + "; Path=/; Max-Age=31536000; SameSite=Lax";
                document.documentElement.lang = next;
                document.documentElement.dir = next === "ar" ? "rtl" : "ltr";
                // Persist server-side so notifications are stamped in this
                // language. Before the batch-2 migration the RPC does not
                // exist: degrade silently, the cookie still applies.
                try {
                  void db?.rpc("set_my_locale", { p_locale: next }).then(() => {}, () => {});
                } catch { /* pre-migration: locale stays cookie-only */ }
              }}
              aria-label={t.language}
            >
              <Languages size={18} aria-hidden="true" /><span>{t.language}</span>
            </button>
            <button className="owner-icon-button" onClick={() => db && run(() => load(db, salon), { revalidate: false })} aria-label={t.refresh}>
              <RefreshCw size={17} aria-hidden="true" />
            </button>
          </div>
        </header>

        {appointmentsTruncated && (
          <div className="owner-notice" role="status">
            {lang === "ar"
              ? "تنبيه: صالونك نشط جداً — تُعرض المواعيد القادمة وبانتظار التأكيد كاملة، لكن سجل آخر 90 يوماً مقتطع عند أحدث 500 موعد. الأرقام التاريخية في النظرة العامة تقريبية؛ استخدم التقارير للأرقام الدقيقة."
              : "Note: your salon is very busy — upcoming and pending appointments are shown in full, but the last-90-days history is capped at the latest 500. Historical overview numbers are approximate; use Reports for exact figures."}
          </div>
        )}
        {notice && (
          <div className="owner-notice" role="status">
            {notice}
            <button onClick={() => setNotice("")} aria-label={t.dismiss}><X size={16} aria-hidden="true" /></button>
          </div>
        )}

        {!salon ? (
          hasMembership ? (
            <section className="owner-panel">
              <h2>{t.title}</h2>
              <p>{t.permission}</p>
            </section>
          ) : (
            db ? <ActivationWizard db={db} lang={lang} onCreated={() => { if (db) void run(() => load(db), { revalidate: false }); }} /> : null
          )
        ) : (
          <>
            {/* Instant new-booking popup + tone on EVERY studio tab. */}
            {db && (
              <NewBookingAlerts
                key={salon.id}
                db={db}
                salonId={salon.id}
                lang={lang}
                tz={tz}
                role={role || ""}
                specialists={barbers}
                onOpen={() => navigate({ tab: "appointments", section: "list", filter: "pending", focus: null, edit: null })}
                onChanged={() => { if (db && salon) void load(db, salon); }}
              />
            )}
            {route.tab === "overview" && (
              <div className="owner-overview">
                <div className="owner-status-strip">
                  <span className={salon.is_published ? "owner-published-dot" : "owner-unpublished-dot"} />
                  <strong>{salon.is_published ? t.published : t.unpublished}</strong>
                  <span className="owner-slug" dir="ltr">/s/{salon.slug}</span>
                  {role && <span className="owner-badge">{t.role}: {roleLabels[role]?.[lang] || role}</span>}
                  <span className="owner-status-strip-actions">
                    <a className="owner-small-primary" href={`/s/${encodeURIComponent(salon.slug)}`} target="_blank" rel="noreferrer">
                      <Eye size={14} aria-hidden="true" />{t.preview}
                    </a>
                    {allowedTabs.includes("settings") && (
                      <button type="button" className="owner-small-primary" onMouseEnter={() => preloadTab("settings", "slug")} onFocus={() => preloadTab("settings", "slug")} onClick={() => navigate({ tab: "settings", section: "slug", edit: null, focus: "publish" })}>
                        <QrCode size={14} aria-hidden="true" />{t.qr}
                      </button>
                    )}
                  </span>
                </div>

                <section className="owner-panel" id="owner-focus-pending" aria-label={t.pendingTitle}>
                  <div className="owner-section-head">
                    <Clock3 size={18} aria-hidden="true" />
                    <h2>{t.pendingTitle}</h2>
                    {pendingRows.length > 0 && <span className="owner-nav-badge">{pendingRows.length}</span>}
                    {pendingRows.length > 3 && allowedTabs.includes("appointments") && (
                      <button type="button" className="owner-small-primary owner-section-head-action" onMouseEnter={() => preloadTab("appointments")} onFocus={() => preloadTab("appointments")} onClick={() => navigate({ tab: "appointments", filter: "pending", focus: null, edit: null })}>
                        {t.viewAll}
                      </button>
                    )}
                  </div>
                  <AppointmentList rows={pendingRows.slice(0, 3)} emptyText={t.pendingEmpty} {...appointmentListProps} />
                </section>

                {/* Batch 4: manual reminder queue sits with the other
                    action queues (pending, today) — staff send each
                    reminder themselves on WhatsApp, nothing automatic. */}
                {db && canFrontDesk && (
                  <DueRemindersPanel
                    key={salon.id + ":reminders"}
                    db={db}
                    salonId={salon.id}
                    salonName={(lang === "ar" ? salon.name_ar || salon.name_en : salon.name_en || salon.name_ar) || salon.slug}
                    lang={lang}
                    tz={tz}
                  />
                )}

                <section className="owner-panel" id="owner-focus-today" aria-label={t.todayTitle}>
                  <div className="owner-section-head">
                    <CalendarDays size={18} aria-hidden="true" />
                    <h2>{t.todayTitle}</h2>
                  </div>
                  <AppointmentList rows={todayRows} emptyText={t.todayEmpty} highlightId={nextTodayId} highlightLabel={t.next} {...appointmentListProps} />
                </section>

                {salon && <SupportButton salonId={salon.id} ar={lang === "ar"} isOwner={role === "owner"} supportMode={supportMode} />}
                {db && role === "owner" && salon && (
                  <SubscriptionBanner db={db} salonId={salon.id} lang={lang}
                    onOpen={() => { setShowSubscription(true); navigate({ tab: "settings", section: null, edit: null, focus: null }); }} />
                )}
                <div className="owner-stat-grid">
                  <StatLink icon={CalendarDays} label={t.today} value={todayRows.length}
                    onPreload={() => preloadTab("appointments")} onClick={allowedTabs.includes("appointments") ? () => navigate({ tab: "appointments", filter: null, focus: "today", edit: null }) : undefined} />
                  <StatLink icon={Clock3} label={t.pending} value={pendingRows.length}
                    onPreload={() => preloadTab("appointments")} onClick={allowedTabs.includes("appointments") ? () => navigate({ tab: "appointments", filter: "pending", focus: null, edit: null }) : undefined} />
                  <StatLink icon={Scissors} label={t.servicesCount} value={services.filter((s) => s.is_active).length}
                    onClick={allowedTabs.includes("services") ? () => navigate({ tab: "services", section: null, edit: null }) : undefined} />
                  <StatLink icon={Users} label={t.teamCount} value={barbers.filter((b) => b.is_active).length}
                    onPreload={() => preloadTab("team")} onClick={allowedTabs.includes("team") ? () => navigate({ tab: "team", section: "profiles", edit: null }) : undefined} />
                </div>

                {readiness && (!salon.is_published || !readiness.canPublish) && (
                  <section className="owner-panel owner-readiness" aria-label={t.readinessTitle}>
                    <div className="owner-section-head">
                      <Eye size={18} aria-hidden="true" />
                      <h2>{t.readinessTitle}</h2>
                    </div>
                    <p>
                      {t.readinessHint}
                      {readiness.blockers.length > 0 && <> ({readiness.blockers.length} {t.missingItems})</>}
                    </p>
                    {allowedTabs.includes("settings") && (
                      <button type="button" className="owner-primary" onMouseEnter={() => preloadTab("settings", "slug")} onFocus={() => preloadTab("settings", "slug")} onClick={() => navigate({ tab: "settings", section: "slug", edit: null, focus: "publish" })}>
                        {t.goPublish}
                      </button>
                    )}
                  </section>
                )}

                <PushPanel salonId={salon.id} slug={salon.slug} ar={lang === "ar"} />
                <NotificationsStats salonId={salon.id} lang={lang} showRevenue={canRevenue} defaultOpenPerformance={route.section === "revenue"} />
              </div>
            )}

            {route.tab === "appointments" && db && (
              <>
                <div className="owner-chip-row" role="group" aria-label={t.appointments}>
                  <button type="button" className={apptSection === "list" ? "owner-chip is-active" : "owner-chip"} aria-pressed={apptSection === "list"}
                    onClick={() => navigate({ section: "list", edit: null, focus: null })}>
                    {t.apptList}
                  </button>
                  <button type="button" className={apptSection === "queue" ? "owner-chip is-active" : "owner-chip"} aria-pressed={apptSection === "queue"}
                    onMouseEnter={() => preloadTab("appointments", "queue")} onFocus={() => preloadTab("appointments", "queue")} onClick={() => navigate({ section: "queue", edit: null, focus: null, filter: null })}>
                    {t.apptQueue}
                  </button>
                  <button type="button" className={apptSection === "clients" ? "owner-chip is-active" : "owner-chip"} aria-pressed={apptSection === "clients"}
                    onMouseEnter={() => preloadTab("appointments", "clients")} onFocus={() => preloadTab("appointments", "clients")} onClick={() => navigate({ section: "clients", edit: null, focus: null, filter: null })}>
                    {t.clients}
                  </button>
                </div>
                {apptSection === "queue" ? (
                  <section className="owner-panel">
                    <h2>{t.apptQueue}</h2>
                    <QueuePanel db={db} salonId={salon.id} lang={lang} tz={tz} role={role || ""} />
                  </section>
                ) : apptSection === "clients" ? (
                  <section className="owner-panel">
                    <h2>{t.clients}</h2>
                    <ClientRecord db={db} salonId={salon.id} lang={lang} role={role || ""} specialists={barbers} />
                  </section>
                ) : (
              <section className="owner-panel">
                <h2>{t.appointments}</h2>
                {/* Batch 3 workspace: day/week lanes, detail sheet, manual
                    creation, alerts. Data via appointments-data adapter. */}
                <AppointmentsWorkspace
                  db={db}
                  salonId={salon.id}
                  salonName={(lang === "ar" ? salon.name_ar || salon.name_en : salon.name_en || salon.name_ar) || salon.slug}
                  lang={lang}
                  tz={tz}
                  role={role || ""}
                  services={services}
                  specialists={barbers}
                  businessHours={businessHours}
                  canPay={canPay}
                  paymentsAvailable={paymentsAvailable}
                  paymentsLoading={paymentsLoading}
                  payments={payments}
                  initialFilter={route.filter}
                  focusToday={route.focus === "today"}
                  onChanged={() => { if (db && salon) void load(db, salon); }}
                />
              </section>
                )}
              </>
            )}

            {route.tab === "services" && (
              <section className="owner-panel">
                <h2>{t.services}</h2>
                {!canEdit && <p className="owner-readonly-reason" role="status">{t.readonlyReason}</p>}
                <div id="owner-focus-featured"><FeaturedServicesBar services={services} lang={lang} canEdit={canEdit} disabledReason={t.readonlyReason} featured={featured} /></div>
                <form className="owner-inline-form" onSubmit={addService}>
                  <fieldset className="owner-fieldset" disabled={!canEdit || busy}>
                    <label>{t.serviceNameAr}<input name="name_ar" required maxLength={120} /></label>
                    <label>{t.serviceNameEn}<input name="name_en" maxLength={120} /></label>
                    <label>{t.serviceDescAr}<textarea name="description_ar" rows={3} maxLength={1000} /></label>
                    <label>{t.serviceDescEn}<textarea name="description_en" rows={3} maxLength={1000} /></label>
                    <label>{t.price}<input name="price" type="number" min="0" step=".01" required /></label>
                    <label>{t.duration}<input name="duration" type="number" min="5" max="480" step="5" defaultValue="30" required /></label>
                    <button className="owner-primary" disabled={!canEdit || busy} title={!canEdit ? t.readonlyReason : undefined}>
                      <Plus size={17} aria-hidden="true" />{t.add}
                    </button>
                  </fieldset>
                </form>
                <div className="owner-data-list">
                  {services.map((s) => editingServiceId === s.id ? (
                    <form className="owner-form-grid" key={s.id} onSubmit={(e) => updateService(e, s)}>
                      <fieldset className="owner-fieldset" disabled={!canEdit || busy}>
                        <label>{t.serviceNameAr}<input name="name_ar" defaultValue={s.name_ar} required maxLength={120} /></label>
                        <label>{t.serviceNameEn}<input name="name_en" defaultValue={s.name_en || ""} maxLength={120} /></label>
                        <label>{t.serviceDescAr}<textarea name="description_ar" rows={3} defaultValue={s.description_ar || ""} maxLength={1000} /></label>
                        <label>{t.serviceDescEn}<textarea name="description_en" rows={3} defaultValue={s.description_en || ""} maxLength={1000} /></label>
                        <label>{t.price}<input name="price" type="number" min="0" step=".01" defaultValue={s.price_sar} required /></label>
                        <label>{t.duration}<input name="duration" type="number" min="5" max="480" step="5" defaultValue={s.duration_minutes} required /></label>
                        <label className="owner-check-label">{t.active}<input name="is_active" type="checkbox" defaultChecked={s.is_active} /></label>
                        <button className="owner-primary" disabled={!canEdit || busy}><Check size={16} aria-hidden="true" />{t.save}</button>
                        <button type="button" className="owner-small-primary" onClick={() => navigate({ edit: null }, "replace")}>{t.cancel}</button>
                      </fieldset>
                    </form>
                  ) : (
                    <article className="owner-data-row" key={s.id}>
                      <button
                        type="button"
                        className={featured.featuredIds.includes(s.id) ? "owner-icon-button owner-star is-featured" : "owner-icon-button owner-star"}
                        aria-pressed={featured.featuredIds.includes(s.id)}
                        aria-label={`${featured.featuredIds.includes(s.id) ? t.featuredUnstar : t.featuredStar}: ${lang === "ar" ? s.name_ar : s.name_en || s.name_ar}`}
                        disabled={!canEdit || (!featured.featuredIds.includes(s.id) && featured.isFull)}
                        title={!canEdit ? t.readonlyReason : !featured.featuredIds.includes(s.id) && featured.isFull ? (lang === "ar" ? "المختارة مكتملة (6)" : "Featured is full (6)") : undefined}
                        onClick={() => featured.toggle(s.id)}
                      >
                        <Star size={17} fill={featured.featuredIds.includes(s.id) ? "currentColor" : "none"} aria-hidden="true" />
                      </button>
                      <div className="owner-row-copy">
                        <strong>{lang === "ar" ? s.name_ar : s.name_en || s.name_ar}</strong>
                        <small>{s.duration_minutes} {t.minutes} · {s.is_active ? t.active : t.inactive}</small>
                      </div>
                      <strong>{money(s.price_sar, lang)}</strong>
                      <button
                        type="button"
                        className="owner-small-primary"
                        disabled={!canEdit}
                        title={!canEdit ? t.readonlyReason : undefined}
                        onClick={() => navigate({ edit: s.id })}
                      >
                        {t.edit}
                      </button>
                    </article>
                  ))}
                  {!services.length && <Empty text={t.servicesEmpty} />}
                </div>
              </section>
            )}

            {route.tab === "team" && (
              <>
                <div className="owner-chip-row" role="group" aria-label={t.team}>
                  <button type="button" className={teamSection === "profiles" ? "owner-chip is-active" : "owner-chip"} aria-pressed={teamSection === "profiles"}
                    onClick={() => navigate({ section: "profiles", edit: null, focus: null })}>
                    {t.profiles}
                  </button>
                  <button type="button" className={teamSection === "schedule" ? "owner-chip is-active" : "owner-chip"} aria-pressed={teamSection === "schedule"}
                    onMouseEnter={() => preloadTab("team", "schedule")} onFocus={() => preloadTab("team", "schedule")} onClick={() => navigate({ section: "schedule", edit: null, focus: null })}>
                    {t.schedule}
                  </button>
                  <button type="button" className={teamSection === "members" ? "owner-chip is-active" : "owner-chip"} aria-pressed={teamSection === "members"}
                    disabled={!canTeam} title={!canTeam ? t.accessDenied : undefined}
                    onMouseEnter={() => preloadTab("team", "members")} onFocus={() => preloadTab("team", "members")} onClick={() => navigate({ section: "members", edit: null, focus: "members" })}>
                    {t.members}
                  </button>
                  <button type="button" className={teamSection === "invitations" ? "owner-chip is-active" : "owner-chip"} aria-pressed={teamSection === "invitations"}
                    disabled={!canTeam} title={!canTeam ? t.accessDenied : undefined}
                    onMouseEnter={() => preloadTab("team", "invitations")} onFocus={() => preloadTab("team", "invitations")} onClick={() => navigate({ section: "invitations", edit: null, focus: "invitations" })}>
                    {t.invitations}
                  </button>
                </div>
                {teamSection === "schedule" ? (
                  db ? (
                    <section className="owner-panel">
                      <h2>{t.schedule}</h2>
                      <SpecialistSchedule db={db} salonId={salon.id} lang={lang} canEdit={canEdit} specialists={barbers} services={services} salonHours={businessHours} />
                    </section>
                  ) : (
                    <section className="owner-panel"><p className="owner-readonly-reason" role="status">{t.accessDenied}</p></section>
                  )
                ) : teamSection !== "profiles" ? (
                  canTeam && db ? (
                    <TeamAccess db={db} salonId={salon.id} lang={lang} myRole={role || ""} myEmail={email} profiles={barbers} />
                  ) : (
                    <section className="owner-panel"><p className="owner-readonly-reason" role="status">{t.accessDenied}</p></section>
                  )
                ) : (
                  <section className="owner-panel">
                    <h2>{t.profiles}</h2>
                    {!canEdit && <p className="owner-readonly-reason" role="status">{t.readonlyReason}</p>}
                    <form className="owner-form-grid" onSubmit={addBarber}>
                      <fieldset className="owner-fieldset" disabled={!canEdit || busy}>
                        <label>{t.memberNameAr}<input name="name" required maxLength={120} /></label>
                        <label>{t.memberNameEn}<input name="name_en" maxLength={120} /></label>
                        <label>{t.memberTitleAr}<input name="title_ar" maxLength={120} /></label>
                        <label>{t.memberTitleEn}<input name="title_en" maxLength={120} /></label>
                        <label>{t.memberBioAr}<textarea name="bio" rows={3} maxLength={1000} /></label>
                        <label>{t.memberBioEn}<textarea name="bio_en" rows={3} maxLength={1000} /></label>
                        <label>{t.memberSpecAr}<input name="specialties_ar" maxLength={500} /></label>
                        <label>{t.memberSpecEn}<input name="specialties_en" maxLength={500} /></label>
                        <label>{t.memberAvailAr}<input name="availability_ar" maxLength={250} /></label>
                        <label>{t.memberAvailEn}<input name="availability_en" maxLength={250} /></label>
                        <label>{t.bookingUrl}<input name="booking_url" dir="ltr" type="url" /></label>
                        <button className="owner-primary" disabled={!canEdit || busy} title={!canEdit ? t.readonlyReason : undefined}>
                          <Plus size={17} aria-hidden="true" />{t.add}
                        </button>
                      </fieldset>
                    </form>
                    <div className="owner-data-list">
                      {barbers.map((b) => editingBarberId === b.id ? (
                        <form className="owner-form-grid" key={b.id} onSubmit={(e) => updateBarber(e, b)}>
                          <fieldset className="owner-fieldset" disabled={!canEdit || busy}>
                            <label>{t.memberNameAr}<input name="name" defaultValue={b.display_name} required maxLength={120} /></label>
                            <label>{t.memberNameEn}<input name="name_en" defaultValue={b.display_name_en || ""} maxLength={120} /></label>
                            <label>{t.memberTitleAr}<input name="title_ar" defaultValue={b.title_ar || ""} maxLength={120} /></label>
                            <label>{t.memberTitleEn}<input name="title_en" defaultValue={b.title_en || ""} maxLength={120} /></label>
                            <label>{t.memberBioAr}<textarea name="bio" rows={3} defaultValue={b.bio_ar || ""} maxLength={1000} /></label>
                            <label>{t.memberBioEn}<textarea name="bio_en" rows={3} defaultValue={b.bio_en || ""} maxLength={1000} /></label>
                            <label>{t.memberSpecAr}<input name="specialties_ar" defaultValue={b.specialties_ar || ""} maxLength={500} /></label>
                            <label>{t.memberSpecEn}<input name="specialties_en" defaultValue={b.specialties_en || ""} maxLength={500} /></label>
                            <label>{t.memberAvailAr}<input name="availability_ar" defaultValue={b.availability_ar || ""} maxLength={250} /></label>
                            <label>{t.memberAvailEn}<input name="availability_en" defaultValue={b.availability_en || ""} maxLength={250} /></label>
                            <label>{t.bookingUrl}<input name="booking_url" defaultValue={b.booking_url || ""} dir="ltr" type="url" /></label>
                            <label className="owner-check-label">{t.activeM}<input name="is_active" type="checkbox" defaultChecked={b.is_active} /></label>
                            <button className="owner-primary" disabled={!canEdit || busy}><Check size={16} aria-hidden="true" />{t.save}</button>
                            <button type="button" className="owner-small-primary" onClick={() => navigate({ edit: null }, "replace")}>{t.cancel}</button>
                          </fieldset>
                        </form>
                      ) : (
                        <article className="owner-data-row" key={b.id}>
                          <Users size={18} aria-hidden="true" />
                          <div className="owner-row-copy">
                            <strong>{lang === "ar" ? b.display_name : b.display_name_en || b.display_name}</strong>
                            <small>{(lang === "ar" ? b.title_ar || b.bio_ar : b.title_en || b.bio_en || b.title_ar) || "—"} · {b.is_active ? t.activeM : t.inactiveM}</small>
                          </div>
                          <button type="button" className="owner-small-primary" disabled={!canEdit}
                            title={!canEdit ? t.readonlyReason : undefined}
                            onClick={() => navigate({ edit: b.id })}>
                            {t.edit}
                          </button>
                        </article>
                      ))}
                      {!barbers.length && <Empty text={t.teamEmpty} />}
                    </div>
                  </section>
                )}
              </>
            )}

            {route.tab === "growth" && (
              <Batch8Studio lang={lang} role={role || ""} initialSection={route.section} db={db} salonId={salon?.id || ""} barbers={barbers} services={services} appointments={appointments} />
            )}
            {route.tab === "settings" && db && (
              <>
                <h2 className="owner-page-title">{t.settings}</h2>
                <div className="owner-chip-row owner-section-chips" role="group" aria-label={t.settings}>
                  {SETTINGS_SECTIONS.map((section) => (
                    <button key={section} type="button"
                      className={settingsSection === section ? "owner-chip is-active" : "owner-chip"}
                      aria-pressed={settingsSection === section}
                      onMouseEnter={() => preloadTab("settings", section)} onFocus={() => preloadTab("settings", section)}
                      onClick={() => { setShowSubscription(false); navigate({ section, edit: null, focus: section === "links" ? "social" : null }); }}>
                      {t.sections[section]}
                    </button>
                  ))}
                  {role === "owner" && <button type="button"
                    className={showSubscription ? "owner-chip is-active" : "owner-chip"}
                    aria-pressed={showSubscription}
                    onClick={() => setShowSubscription(true)}>
                    {lang === "ar" ? "الاشتراك" : "Subscription"}
                  </button>}
                </div>
                {showSubscription && role === "owner" && (
                  <SubscriptionPanel db={db} salonId={salon.id} lang={lang}
                    salonName={(lang === "ar" ? salon.name_ar || salon.name_en : salon.name_en || salon.name_ar) || salon.slug} />
                )}
                {!canEdit && !showSubscription && settingsSection !== "slug" && (
                  <p className="owner-readonly-reason" role="status">{t.readonlyReason}</p>
                )}

                {!showSubscription && settingsSection === "profile" && extrasReadyFor !== salon.id && (
                  <OwnerTabSkeleton />
                )}
                {!showSubscription && settingsSection === "profile" && extrasReadyFor === salon.id && (
                  <>
                    <IdentitySection
                      key={salon.id + ":identity:" + String(extrasAvailable)}
                      db={db} salon={salon} extras={extras} extrasAvailable={extrasAvailable}
                      lang={lang} t={t} canEdit={canEdit}
                      onSaved={(patch, nextExtras) => { patchSalon(patch); if (nextExtras) setExtras(nextExtras); }}
                      notify={setNotice}
                    />
                    <ContactSection
                      key={salon.id + ":contact:" + String(extrasAvailable)}
                      db={db} salon={salon} extras={extras} extrasAvailable={extrasAvailable}
                      lang={lang} t={t} canEdit={canEdit}
                      onSaved={(patch, nextExtras) => { patchSalon(patch); if (nextExtras) setExtras(nextExtras); }}
                      notify={setNotice}
                    />
                  </>
                )}

                {!showSubscription && settingsSection === "hours" && (
                  <HoursSection
                    key={salon.id}
                    db={db} salonId={salon.id} hours={businessHours}
                    lang={lang} t={t} canEdit={canEdit}
                    onSaved={(rows) => setBusinessHours(rows)}
                    notify={setNotice}
                  />
                )}

                {!showSubscription && settingsSection === "media" && (
                  <>
                    {/* Appearance (template + hero video) lives with the
                        photos, matching the lib section contract. */}
                    <fieldset className="owner-fieldset" disabled={!canEdit}>
                      <TemplatePicker salonId={salon.id} slug={salon.slug} selected={salon.template_key || "atelier"}
                        onSaved={(template_key) => patchSalon({ template_key })} />
                      <HeroVideoEditor salonId={salon.id} />
                    </fieldset>
                    <section className="owner-panel">
                      <p>{t.appearanceNote}</p>
                    </section>
                    <SalonMediaEditor key={salon.id} salonId={salon.id} initialLogoUrl={salon.logo_url} lang={lang} canEdit={canEdit} initialServices={services} initialBarbers={barbers} />
                  </>
                )}

                {!showSubscription && settingsSection === "links" && (
                  <>
                    <section className="owner-panel">
                      <p>{t.socialNote}</p>
                    </section>
                    {/* The media editor is one inseparable block (logo, hero,
                        gallery, service/team photos and social links share
                        consent + upload state), so it is kept whole under
                        both media and links; focus=social scrolls straight
                        to the links form. Splitting it would risk the
                        upload/consent flow. */}
                    <SalonMediaEditor key={salon.id + ":links"} salonId={salon.id} initialLogoUrl={salon.logo_url} lang={lang} canEdit={canEdit} initialServices={services} initialBarbers={barbers} />
                  </>
                )}

                {!showSubscription && settingsSection === "policies" && canFrontDesk && (
                  <>
                  <DepositSettings
                    key={salon.id + ":deposit"}
                    db={db}
                    salonId={salon.id}
                    lang={lang}
                    canEdit={canEdit}
                  />
                  <BookingPolicySettings
                    key={salon.id + ":policies"}
                    db={db}
                    salonId={salon.id}
                    salonName={(lang === "ar" ? salon.name_ar || salon.name_en : salon.name_en || salon.name_ar) || salon.slug}
                    lang={lang}
                    tz={tz}
                    canEdit={canEdit}
                  />
                  </>
                )}

                {!showSubscription && settingsSection === "slug" && (
                  <>
                    <SlugSection
                      key={salon.id + ":" + salon.slug}
                      db={db} salon={salon} lang={lang} t={t} isOwner={role === "owner"}
                      onSlugChanged={(slug) => patchSalon({ slug })}
                      notify={setNotice}
                    />
                    <div id="owner-focus-publish">
                      <fieldset className="owner-fieldset" disabled={!canEdit}>
                        <PublishPanel key={salon.id} db={db} salon={salon} services={services} team={barbers} hours={businessHours} lang={lang}
                          onChanged={(is_published) => patchSalon({ is_published })} />
                      </fieldset>
                    </div>
                    {!canEdit && <p className="owner-readonly-reason" role="status">{t.readonlyReason}</p>}
                    <SalonQrCard slug={salon.slug} salonName={salon.name_ar || salon.name_en || salon.slug} published={salon.is_published} />
                  </>
                )}
              </>
            )}
          </>
        )}

        <footer className="owner-footer">
          MENUUN · {t.title}
          {" · "}
          <a href={supportWhatsAppUrl(supportMessage(lang))} target="_blank" rel="noopener noreferrer">
            {lang === "en" ? "WhatsApp support" : "دعم واتساب"}{" "}
            <bdi dir="ltr">{SUPPORT_WHATSAPP_DISPLAY}</bdi>
          </a>
          {" — "}{lang === "en" ? SUPPORT_HOURS.en : SUPPORT_HOURS.ar}
          {LEGAL_LINKS.map((link) => (
            <span key={link.href}>
              {" · "}
              <a href={lang === "en" ? `${link.href}?lang=en` : link.href} target="_blank" rel="noopener noreferrer">
                {lang === "en" ? link.en : link.ar}
              </a>
            </span>
          ))}
        </footer>
      </section>

      {dialog && (
        <AppointmentDialog
          dialog={dialog}
          lang={lang}
          t={t}
          busy={busy}
          canPay={canPay}
          paymentsAvailable={paymentsAvailable}
          paymentsLoading={paymentsLoading}
          onClose={() => setDialog(null)}
          onCancelAppointment={(a, reason) => void updateStatus(a, "cancelled", reason)}
          onCompleteOnly={(a) => void updateStatus(a, "completed")}
          onCompleteAndPay={(a, method, amount) => void completeWithPayment(a, method, amount)}
          onRecordPayment={(a, method, amount) => void recordPayment(a, method, amount)}
        />
      )}
    </main>
  );
}

function StatLink({ icon: Icon, label, value, onClick, onPreload }: { icon: any; label: string; value: number; onClick?: () => void; onPreload?: () => void }) {
  const body = (
    <>
      <span className="owner-stat-icon"><Icon size={19} aria-hidden="true" /></span>
      <p>{label}</p>
      <strong>{value}</strong>
    </>
  );
  return onClick ? (
    <button type="button" className="owner-stat owner-stat-link" onClick={onClick} onMouseEnter={onPreload} onFocus={onPreload}>{body}</button>
  ) : (
    <article className="owner-stat">{body}</article>
  );
}

function Empty({ text }: { text: string }) {
  return <div className="owner-empty">{text}</div>;
}

function Dialog({ title, onClose, closeLabel, children }: { title: string; onClose: () => void; closeLabel: string; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="owner-dialog-overlay" onClick={onClose}>
      <div className="owner-dialog" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="owner-dialog-head">
          <h2>{title}</h2>
          <button type="button" className="owner-icon-button" onClick={onClose} aria-label={closeLabel}>
            <X size={17} aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function PaymentFields({ lang, t, amount, setAmount, method, setMethod }: {
  lang: Lang; t: Copy; amount: string; setAmount: (v: string) => void;
  method: "cash" | "card" | "transfer"; setMethod: (m: "cash" | "card" | "transfer") => void;
}) {
  return (
    <div className="owner-payment-fields">
      <label>
        {t.paymentAmount}
        <input type="number" min="0" step=".01" value={amount} onChange={(e) => setAmount(e.target.value)} required />
      </label>
      <div className="owner-chip-row" role="radiogroup" aria-label={t.paymentMethod}>
        {(["cash", "card", "transfer"] as const).map((m) => (
          <button key={m} type="button" role="radio" aria-checked={method === m}
            className={method === m ? "owner-chip is-active" : "owner-chip"}
            onClick={() => setMethod(m)}>
            {t[m]}
          </button>
        ))}
      </div>
      <span className="owner-field-hint">{lang === "ar" ? t.paymentMethod : t.paymentMethod}</span>
    </div>
  );
}

function AppointmentDialog({ dialog, lang, t, busy, canPay, paymentsAvailable, paymentsLoading, onClose, onCancelAppointment, onCompleteOnly, onCompleteAndPay, onRecordPayment }: {
  dialog: NonNullable<DialogState>; lang: Lang; t: Copy; busy: boolean; canPay: boolean; paymentsAvailable: boolean; paymentsLoading?: boolean;
  onClose: () => void;
  onCancelAppointment: (a: Appointment, reason: string) => void;
  onCompleteOnly: (a: Appointment) => void;
  onCompleteAndPay: (a: Appointment, method: "cash" | "card" | "transfer", amount: number) => void;
  onRecordPayment: (a: Appointment, method: "cash" | "card" | "transfer", amount: number) => void;
}) {
  const a = dialog.appointment;
  const [amount, setAmount] = useState(String(Number(a.price_sar_snapshot || 0)));
  const [cancelReason, setCancelReason] = useState("");
  const [method, setMethod] = useState<"cash" | "card" | "transfer">("cash");
  const amountValue = Number(amount);
  const amountValid = Number.isFinite(amountValue) && amountValue >= 0;
  const summary = (
    <p className="owner-dialog-summary">
      <strong>{a.customer_name}</strong>
      {" · "}{lang === "ar" ? a.service_name_ar_snapshot || "—" : a.service_name_en_snapshot || a.service_name_ar_snapshot || "—"}
      {" · "}{money(Number(a.price_sar_snapshot || 0), lang)}
    </p>
  );

  if (dialog.type === "cancel") {
    return (
      <Dialog title={t.cancelTitle} onClose={onClose} closeLabel={t.close}>
        {summary}
        <p>{t.cancelBody}</p>
        <label className="appt-field">
          {lang === "ar" ? "سبب الإلغاء (إلزامي)" : "Cancellation reason (required)"}
          <textarea rows={3} maxLength={500} value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)} />
        </label>
        <div className="owner-dialog-actions">
          <button type="button" className="owner-small-primary" onClick={onClose} disabled={busy}>{t.keepAppointment}</button>
          <button type="button" className="owner-small-danger"
            onClick={() => onCancelAppointment(a, cancelReason.trim())}
            disabled={busy || !cancelReason.trim()}>{t.cancelConfirm}</button>
        </div>
      </Dialog>
    );
  }

  if (dialog.type === "complete") {
    // Specialists (canPay false) get no payment fields, no payment notice
    // and no complete-and-pay button: completing is all they can do here.
    return (
      <Dialog title={t.completeTitle} onClose={onClose} closeLabel={t.close}>
        {summary}
        <p>{canPay ? t.completeBody : (lang === "ar" ? "تأكيد إكمال هذا الموعد؟" : "Mark this appointment as completed?")}</p>
        {canPay && (paymentsAvailable ? (
          <PaymentFields lang={lang} t={t} amount={amount} setAmount={setAmount} method={method} setMethod={setMethod} />
        ) : paymentsLoading ? (
          <p className="owner-notice" role="status" aria-busy="true">{t.paymentLoading}</p>
        ) : (
          <p className="owner-notice" role="status">{t.paymentUnavailable}</p>
        ))}
        <div className="owner-dialog-actions">
          <button type="button" className={canPay ? "owner-small-primary" : "owner-primary"} onClick={() => onCompleteOnly(a)} disabled={busy}>{canPay ? t.completeOnly : t.complete}</button>
          {canPay && (
            <button type="button" className="owner-primary" disabled={busy || !paymentsAvailable || !amountValid}
              title={!paymentsAvailable ? (paymentsLoading ? t.paymentLoading : t.paymentUnavailable) : undefined}
              onClick={() => onCompleteAndPay(a, method, amountValue)}>
              {t.completeAndPay}
            </button>
          )}
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog title={t.paymentTitle} onClose={onClose} closeLabel={t.close}>
      {summary}
      {!canPay ? (
        <p className="owner-notice" role="status">{t.permission}</p>
      ) : paymentsAvailable ? (
        <PaymentFields lang={lang} t={t} amount={amount} setAmount={setAmount} method={method} setMethod={setMethod} />
      ) : paymentsLoading ? (
        <p className="owner-notice" role="status" aria-busy="true">{t.paymentLoading}</p>
      ) : (
        <p className="owner-notice" role="status">{t.paymentUnavailable}</p>
      )}
      <div className="owner-dialog-actions">
        <button type="button" className="owner-small-primary" onClick={onClose} disabled={busy}>{t.cancel}</button>
        {canPay && (
          <button type="button" className="owner-primary" disabled={busy || !paymentsAvailable || !amountValid}
            title={!paymentsAvailable ? (paymentsLoading ? t.paymentLoading : t.paymentUnavailable) : undefined}
            onClick={() => onRecordPayment(a, method, amountValue)}>
            {t.recordPayment}
          </button>
        )}
      </div>
    </Dialog>
  );
}

function whatsappHref(phone: string): string | null {
  const digits = phone.replace(/\D/g, "");
  if (!digits) return null;
  const normalized = digits.startsWith("00") ? digits.slice(2)
    : digits.startsWith("0") ? "966" + digits.slice(1)
    : /^5\d{8}$/.test(digits) ? "966" + digits : digits;
  return "https://wa.me/" + normalized;
}

function AppointmentList({ rows, lang, t, tz, payments, paymentsAvailable, paymentsLoading, canPay, barberName, emptyText, grouped, dayKey, todayKey, highlightId, highlightLabel, onConfirm, onComplete, onCancel, onRecordPayment }: {
  rows: Appointment[]; lang: Lang; t: Copy; tz: string;
  payments: Record<string, Payment>; paymentsAvailable: boolean; paymentsLoading?: boolean; canPay: boolean;
  barberName: (id: string | null) => string | null;
  emptyText: string;
  grouped?: boolean;
  dayKey?: (iso: string) => string;
  todayKey?: string;
  highlightId?: string | null;
  highlightLabel?: string;
  onConfirm: (a: Appointment) => void;
  onComplete: (a: Appointment) => void;
  onCancel: (a: Appointment) => void;
  onRecordPayment: (a: Appointment) => void;
}) {
  if (!rows.length) return <Empty text={emptyText} />;

  const card = (a: Appointment) => {
    const status = displayStatus(a);
    const payment = payments[a.id];
    const specialist = barberName(a.barber_id);
    const wa = whatsappHref(a.customer_phone || "");
    const time = new Intl.DateTimeFormat(lang === "ar" ? "ar-SA" : "en-GB", { hour: "numeric", minute: "2-digit", timeZone: tz }).format(new Date(a.starts_at));
    const date = new Intl.DateTimeFormat(lang === "ar" ? "ar-SA" : "en-GB", { dateStyle: "medium", timeZone: tz }).format(new Date(a.starts_at));
    return (
      <article key={a.id} className={highlightId === a.id ? "owner-appointment owner-appointment-next" : "owner-appointment"}>
        <div className="owner-appointment-title">
          <strong>{a.customer_name}</strong>
          {highlightId === a.id && highlightLabel && <span className="owner-badge owner-next-badge">{highlightLabel}</span>}
          <span className={"owner-badge status-" + status}>{statuses[status]?.[lang] || a.status}</span>
        </div>
        <div className="owner-appointment-meta">
          <span className="owner-appointment-time">{grouped ? time : `${date} · ${time}`}</span>
          <span>{lang === "ar" ? a.service_name_ar_snapshot || "—" : a.service_name_en_snapshot || a.service_name_ar_snapshot || "—"}</span>
          {specialist && <span>{specialist}</span>}
          <strong>{money(Number(a.price_sar_snapshot || 0), lang)}</strong>
        </div>
        <div className="owner-appointment-contact">
          <span dir="ltr">{a.customer_phone}</span>
          {a.customer_phone && (
            <a className="owner-small-primary" href={`tel:${a.customer_phone.replace(/[^\d+]/g, "")}`}>
              <Phone size={13} aria-hidden="true" />{t.call}
            </a>
          )}
          {wa && (
            <a className="owner-small-primary" href={wa} target="_blank" rel="noreferrer">
              <MessageCircle size={13} aria-hidden="true" />{t.whatsappAction}
            </a>
          )}
        </div>
        <div className="owner-appointment-actions">
          {a.status === "pending" && !isExpiredPending(a) && (
            <button type="button" className="owner-small-primary" onClick={() => onConfirm(a)}>{t.confirm}</button>
          )}
          {a.status === "confirmed" && (
            <button type="button" className="owner-small-primary" onClick={() => onComplete(a)}>{t.complete}</button>
          )}
          {((a.status === "pending" && !isExpiredPending(a)) || a.status === "confirmed") && (
            <button type="button" className="owner-small-danger" onClick={() => onCancel(a)}>{t.cancel}</button>
          )}
          {a.status === "completed" && canPay && (
            paymentsLoading && !paymentsAvailable ? (
              <span className="owner-payment-unavailable" role="status" aria-busy="true" title={t.paymentLoading}>
                {lang === "ar" ? "الدفع: جارٍ التحميل…" : "Payment: loading…"}
              </span>
            ) : !paymentsAvailable ? (
              <span className="owner-payment-unavailable" title={t.paymentUnavailable}>
                {lang === "ar" ? "الدفع: غير مفعّل بعد" : "Payment: not enabled yet"}
              </span>
            ) : payment?.isPaid ? (
              <span className="owner-badge status-completed">
                {t.paid}{payment.method ? ` · ${t[payment.method as "cash" | "card" | "transfer"] || payment.method}` : ""}
                {payment.amount != null ? ` · ${money(payment.amount, lang)}` : ""}
              </span>
            ) : (
              <button type="button" className="owner-small-primary" onClick={() => onRecordPayment(a)}>{t.recordPayment}</button>
            )
          )}
        </div>
      </article>
    );
  };

  if (!grouped || !dayKey) {
    return <div className="owner-appointments">{rows.map(card)}</div>;
  }

  const groups = new Map<string, Appointment[]>();
  for (const a of [...rows].sort((x, y) => x.starts_at.localeCompare(y.starts_at))) {
    const key = dayKey(a.starts_at);
    groups.set(key, [...(groups.get(key) || []), a]);
  }
  const tomorrowKey = todayKey
    ? new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" })
        .format(new Date(Date.now() + 24 * 3600 * 1000))
    : null;
  const dayLabel = (key: string, sample: Appointment) =>
    key === todayKey ? t.todayTitle
    : key === tomorrowKey ? (lang === "ar" ? "غداً" : "Tomorrow")
    : new Intl.DateTimeFormat(lang === "ar" ? "ar-SA" : "en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: tz }).format(new Date(sample.starts_at));

  return (
    <div className="owner-appointment-days">
      {[...groups.entries()].map(([key, dayRows]) => (
        <section key={key} className="owner-appointment-day" aria-label={dayLabel(key, dayRows[0])}>
          <h3 className="owner-appointment-day-title">{dayLabel(key, dayRows[0])}</h3>
          <div className="owner-appointments">{dayRows.map(card)}</div>
        </section>
      ))}
    </div>
  );
}

function CharCount({ value, max }: { value: string; max: number }) {
  return <small className="owner-char-count" dir="ltr">{value.length}/{max}</small>;
}

function IdentitySection({ db, salon, extras, extrasAvailable, lang, t, canEdit, onSaved, notify }: {
  db: SupabaseClient; salon: Salon; extras: SalonExtras; extrasAvailable: boolean;
  lang: Lang; t: Copy; canEdit: boolean;
  onSaved: (patch: Partial<Salon>, extras?: SalonExtras) => void;
  notify: (message: string) => void;
}) {
  const [nameAr, setNameAr] = useState(salon.name_ar || "");
  const [nameEn, setNameEn] = useState(salon.name_en || "");
  const [taglineAr, setTaglineAr] = useState(extras.tagline_ar || "");
  const [taglineEn, setTaglineEn] = useState(extras.tagline_en || "");
  const [descAr, setDescAr] = useState(extras.description_ar || "");
  const [descEn, setDescEn] = useState(extras.description_en || "");
  const [busy, setBusy] = useState(false);
  const [localNotice, setLocalNotice] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit || busy) return;
    setBusy(true);
    setLocalNotice("");
    try {
      const p = { name_ar: nameAr.trim(), name_en: nameEn.trim() || null };
      if (!p.name_ar) throw Error(lang === "ar" ? "اسم المنشأة بالعربية مطلوب." : "The Arabic business name is required.");
      const { data, error } = await db.from("salons").update(p).eq("id", salon.id).select("id").maybeSingle();
      if (error) throw error;
      if (!data) throw Error(t.permission);
      // Tagline/description are a separate write: before the batch-2
      // migration their grants may be missing, and that must not lose the
      // name save above.
      const extrasPatch: Record<string, string | null> = {
        tagline_ar: taglineAr.trim() || null,
        description_ar: descAr.trim() || null,
      };
      if (extrasAvailable) {
        extrasPatch.tagline_en = taglineEn.trim() || null;
        extrasPatch.description_en = descEn.trim() || null;
      }
      const { data: extrasData, error: extrasError } = await db.from("salons").update(extrasPatch).eq("id", salon.id).select("id").maybeSingle();
      if (extrasError || !extrasData) {
        // Only the name actually saved: report that patch alone and never
        // push the unsaved tagline/description into studio state.
        onSaved(p);
        setLocalNotice((lang === "ar" ? "حُفظ الاسم، لكن تعذر حفظ الشعار/الوصف: " : "Name saved, but tagline/description could not be saved: ") +
          (isBatch2BackendError(extrasError) ? t.batch2 : extrasError?.message || t.permission));
      } else {
        onSaved(p, {
          ...extras,
          tagline_ar: extrasPatch.tagline_ar,
          description_ar: extrasPatch.description_ar,
          tagline_en: extrasAvailable ? extrasPatch.tagline_en : extras.tagline_en,
          description_en: extrasAvailable ? extrasPatch.description_en : extras.description_en,
        });
        notify(t.identitySaved);
      }
    } catch (e: any) {
      setLocalNotice(e?.message || t.error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="owner-panel" aria-label={lang === "ar" ? "هوية الصالون" : "Salon identity"}>
      <h2>{lang === "ar" ? "هوية الصالون" : "Salon identity"}</h2>
      {!extrasAvailable && <p className="owner-notice" role="status">{t.extrasUnavailable}</p>}
      <form className="owner-form-grid" onSubmit={save}>
        <fieldset className="owner-fieldset" disabled={!canEdit || busy}>
          <label>{t.nameAr}<input value={nameAr} onChange={(e) => setNameAr(e.target.value)} required maxLength={120} /></label>
          <label>{t.nameEn}<input value={nameEn} onChange={(e) => setNameEn(e.target.value)} maxLength={120} /></label>
          <label>{t.taglineAr}<input value={taglineAr} onChange={(e) => setTaglineAr(e.target.value)} maxLength={160} /><CharCount value={taglineAr} max={160} /></label>
          <label>{t.taglineEn}<input value={taglineEn} onChange={(e) => setTaglineEn(e.target.value)} maxLength={160} disabled={!extrasAvailable} /><CharCount value={taglineEn} max={160} /></label>
          <label>{t.descAr}<textarea value={descAr} onChange={(e) => setDescAr(e.target.value)} rows={4} maxLength={2000} /><CharCount value={descAr} max={2000} /></label>
          <label>{t.descEn}<textarea value={descEn} onChange={(e) => setDescEn(e.target.value)} rows={4} maxLength={2000} disabled={!extrasAvailable} /><CharCount value={descEn} max={2000} /></label>
          <button className="owner-primary" disabled={!canEdit || busy} title={!canEdit ? t.readonlyReason : undefined}>
            <Check size={17} aria-hidden="true" />{t.save}
          </button>
        </fieldset>
      </form>
      {localNotice && <p className="owner-notice" role="status">{localNotice}</p>}
    </section>
  );
}

function SlugSection({ db, salon, lang, t, isOwner, onSlugChanged, notify }: {
  db: SupabaseClient; salon: Salon; lang: Lang; t: Copy; isOwner: boolean;
  onSlugChanged: (slug: string) => void;
  notify: (message: string) => void;
}) {
  const [newSlug, setNewSlug] = useState(salon.slug);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [localNotice, setLocalNotice] = useState("");

  async function changeSlug() {
    const slug = newSlug.trim().toLowerCase();
    if (!isOwner || busy) return;
    if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(slug)) {
      setLocalNotice(lang === "ar" ? "الرابط المختصر يجب أن يكون أحرفاً إنجليزية صغيرة وأرقاماً وشرطات." : "The slug must use lowercase letters, numbers and hyphens.");
      return;
    }
    if (isReservedSlug(slug)) {
      setLocalNotice(lang === "ar" ? "هذا الرابط محجوز للمنصة، اختر رابطاً آخر." : "That slug is reserved by the platform. Choose another.");
      return;
    }
    setBusy(true);
    setLocalNotice("");
    try {
      const previousSlug = salon.slug;
      const { error } = await db.rpc("change_salon_slug", { p_salon_id: salon.id, p_new_slug: slug });
      if (error) throw error;
      // Bust BOTH links before claiming success: the old slug's
      // cached page (visitors/QR must redirect, not see stale
      // content) and the new slug's possible cached 404. The
      // endpoint verifies previousSlug against salon_slug_redirects
      // + membership server-side.
      const busted = await requestSalonRevalidateVerified({
        salonId: salon.id, slug, previousSlug,
      });
      onSlugChanged(slug);
      setConfirming(false);
      notify(t.slugSaved);
      if (!busted) {
        setLocalNotice(lang === "ar"
          ? "تغيّر الرابط، لكن تعذر تأكيد مسح النسخة المخزنة مؤقتاً؛ قد يبقى الرابط القديم يعرض الصفحة أو الجديد غير ظاهر حتى ٥ دقائق."
          : "The slug changed, but clearing the cached copy could not be confirmed; the old link may keep showing the page, or the new one may stay hidden, for up to 5 minutes.");
      }
    } catch (e: any) {
      const message = e?.message || "";
      setLocalNotice(
        isMissingBackend(e) ? t.batch2
        : /SLUG_TAKEN/.test(message) ? (lang === "ar" ? "هذا الرابط مستخدم بالفعل، اختر رابطاً آخر." : "That slug is already taken.")
        : /RESERVED_SALON_SLUG/.test(message) ? (lang === "ar" ? "هذا الرابط محجوز للمنصة، اختر رابطاً آخر." : "That slug is reserved by the platform.")
        : /SLUG_CHANGE_COOLDOWN:(\d{4}-\d{2}-\d{2})/.test(message)
          ? (lang === "ar" ? `لا يمكن تغيير الرابط مجدداً قبل ${message.match(/SLUG_CHANGE_COOLDOWN:(\d{4}-\d{2}-\d{2})/)?.[1]}.` : `The slug cannot change again before ${message.match(/SLUG_CHANGE_COOLDOWN:(\d{4}-\d{2}-\d{2})/)?.[1]}.`)
        : /SALON_OWNER_REQUIRED/.test(message) ? t.slugOwnerOnly
        : message || t.error,
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="owner-panel owner-slug-editor" aria-label={t.slug}>
      <h2>{t.slug}</h2>
      <p className="owner-slug-current" dir="ltr">/s/{salon.slug}</p>
      <p className="owner-field-hint">{t.slugWarning}</p>
      {!isOwner && <p className="owner-readonly-reason" role="status">{t.slugOwnerOnly}</p>}
      <div className="owner-slug-row">
        <input
          value={newSlug}
          onChange={(e) => setNewSlug(e.target.value)}
          dir="ltr"
          pattern="[a-z0-9][a-z0-9-]{0,62}"
          maxLength={63}
          disabled={!isOwner || busy}
          aria-label={t.slug}
        />
        <button type="button" className="owner-small-danger"
          disabled={!isOwner || busy || newSlug.trim().toLowerCase() === salon.slug}
          title={!isOwner ? t.slugOwnerOnly : undefined}
          onClick={() => setConfirming(true)}>
          {t.slugChange}
        </button>
      </div>
      {localNotice && <p className="owner-notice" role="status">{localNotice}</p>}
      {confirming && (
        <Dialog title={t.slugConfirmTitle} onClose={() => setConfirming(false)} closeLabel={t.close}>
          <p>{t.slugConfirmBody}</p>
          <p dir="ltr"><strong>/s/{salon.slug}</strong> → <strong>/s/{newSlug.trim().toLowerCase()}</strong></p>
          <div className="owner-dialog-actions">
            <button type="button" className="owner-small-primary" onClick={() => setConfirming(false)} disabled={busy}>{t.cancel}</button>
            <button type="button" className="owner-small-danger" onClick={() => void changeSlug()} disabled={busy}>{t.slugChange}</button>
          </div>
        </Dialog>
      )}
    </section>
  );
}

function ContactSection({ db, salon, extras, extrasAvailable, lang, t, canEdit, onSaved, notify }: {
  db: SupabaseClient; salon: Salon; extras: SalonExtras; extrasAvailable: boolean;
  lang: Lang; t: Copy; canEdit: boolean;
  onSaved: (patch: Partial<Salon>, extras?: SalonExtras) => void;
  notify: (message: string) => void;
}) {
  const [phone, setPhone] = useState(salon.phone || "");
  const [whatsapp, setWhatsapp] = useState(salon.whatsapp || "");
  const [addressAr, setAddressAr] = useState(salon.address_ar || "");
  const [addressEn, setAddressEn] = useState(extras.address_en || "");
  const [city, setCity] = useState(salon.city || "");
  const [timezone, setTimezone] = useState(salon.timezone || "Asia/Riyadh");
  const [busy, setBusy] = useState(false);
  const [localNotice, setLocalNotice] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit || busy) return;
    setBusy(true);
    setLocalNotice("");
    try {
      const p = {
        phone: phone.trim() || null,
        whatsapp: whatsapp.trim() || null,
        address_ar: addressAr.trim() || null,
        city: city.trim() || null,
        timezone,
      };
      const { data, error } = await db.from("salons").update(p).eq("id", salon.id).select("id").maybeSingle();
      if (error) throw error;
      if (!data) throw Error(t.permission);
      let addressEnError: { code?: string; message?: string } | null = null;
      if (extrasAvailable) {
        const result = await db.from("salons")
          .update({ address_en: addressEn.trim() || null }).eq("id", salon.id).select("id").maybeSingle();
        addressEnError = result.error;
      }
      onSaved(p, extrasAvailable && !addressEnError ? { ...extras, address_en: addressEn.trim() || null } : undefined);
      if (addressEnError) {
        setLocalNotice((lang === "ar" ? "حُفظت بيانات التواصل، لكن تعذر حفظ العنوان بالإنجليزية: " : "Contact details saved, but the English address could not be saved: ") +
          (isBatch2BackendError(addressEnError) ? t.batch2 : addressEnError.message));
      } else {
        notify(t.contactSaved);
      }
    } catch (e: any) {
      setLocalNotice(e?.message || t.error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="owner-panel" aria-label={lang === "ar" ? "التواصل والموقع" : "Contact & location"}>
      <h2>{lang === "ar" ? "التواصل والموقع" : "Contact & location"}</h2>
      {!extrasAvailable && <p className="owner-notice" role="status">{t.extrasUnavailable}</p>}
      <form className="owner-form-grid" onSubmit={save}>
        <fieldset className="owner-fieldset" disabled={!canEdit || busy}>
          <label>{t.phone}<input value={phone} onChange={(e) => setPhone(e.target.value)} dir="ltr" inputMode="tel" /></label>
          <label>{t.whatsapp}<input value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} dir="ltr" inputMode="tel" /></label>
          <label>{t.address}<input value={addressAr} onChange={(e) => setAddressAr(e.target.value)} maxLength={300} /></label>
          <label>{t.addressEn}<input value={addressEn} onChange={(e) => setAddressEn(e.target.value)} maxLength={300} disabled={!extrasAvailable} /></label>
          <label>{t.city}<input value={city} onChange={(e) => setCity(e.target.value)} maxLength={120} /></label>
          <label>{t.timezone}
            <select value={timezone} onChange={(e) => setTimezone(e.target.value)}>
              <option>Asia/Riyadh</option>
              <option>Asia/Dubai</option>
              <option>UTC</option>
            </select>
          </label>
          <button className="owner-primary" disabled={!canEdit || busy} title={!canEdit ? t.readonlyReason : undefined}>
            <Check size={17} aria-hidden="true" />{t.save}
          </button>
        </fieldset>
      </form>
      <p className="owner-field-hint">{t.mapsNote}</p>
      {localNotice && <p className="owner-notice" role="status">{localNotice}</p>}
    </section>
  );
}

function HoursSection({ db, salonId, hours, lang, t, canEdit, onSaved, notify }: {
  db: SupabaseClient; salonId: string; hours: BusinessHour[];
  lang: Lang; t: Copy; canEdit: boolean;
  onSaved: (rows: BusinessHour[]) => void;
  notify: (message: string) => void;
}) {
  const normalize = (rows: BusinessHour[]): BusinessHour[] =>
    Array.from({ length: 7 }, (_, weekday) => {
      const row = rows.find((h) => h.weekday === weekday);
      return {
        weekday,
        opens_at: (row?.opens_at || "10:00").slice(0, 5),
        closes_at: (row?.closes_at || "22:00").slice(0, 5),
        is_closed: row?.is_closed ?? false,
      };
    });
  const [draft, setDraft] = useState<BusinessHour[]>(() => normalize(hours));
  const [busy, setBusy] = useState(false);
  const [localNotice, setLocalNotice] = useState("");
  const dayNames = lang === "ar"
    ? ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"]
    : ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

  const patchDay = (weekday: number, patch: Partial<BusinessHour>) =>
    setDraft((rows) => rows.map((h) => (h.weekday === weekday ? { ...h, ...patch } : h)));
  const copyToRest = (source: BusinessHour) =>
    setDraft((rows) => rows.map((h) => (h.weekday === source.weekday ? h : { ...h, opens_at: source.opens_at, closes_at: source.closes_at, is_closed: source.is_closed })));

  const openDays = draft.filter((h) => !h.is_closed);
  const summary = openDays.length
    ? `${t.hoursSummaryOpen}: ${openDays.map((h) => `${dayNames[h.weekday]} ${h.opens_at}–${h.closes_at}`).join(" · ")}` +
      (draft.some((h) => h.is_closed) ? ` | ${t.hoursSummaryClosed}: ${draft.filter((h) => h.is_closed).map((h) => dayNames[h.weekday]).join("، ")}` : "")
    : t.hoursNone;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit || busy) return;
    setBusy(true);
    setLocalNotice("");
    try {
      for (const h of draft) {
        if (!h.is_closed && (h.opens_at || "") >= (h.closes_at || "")) {
          throw Error(lang === "ar" ? `وقت الإغلاق يجب أن يكون بعد وقت الافتتاح (${dayNames[h.weekday]}).` : `Closing time must be after opening time (${dayNames[h.weekday]}).`);
        }
        const row = { salon_id: salonId, weekday: h.weekday, opens_at: h.opens_at, closes_at: h.closes_at, is_closed: h.is_closed };
        const { error } = await db.from("business_hours").upsert(row, { onConflict: "salon_id,weekday" });
        if (error) throw error;
      }
      onSaved(draft);
      notify(t.hoursSaved);
    } catch (e: any) {
      setLocalNotice(e?.message || t.error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="owner-panel" aria-label={t.hoursTitle}>
      <h2>{t.hoursTitle}</h2>
      <form className="owner-form-grid" onSubmit={save}>
        <fieldset className="owner-fieldset" disabled={!canEdit || busy}>
          {draft.map((h) => (
            <div key={h.weekday} className="owner-hours-row">
              <strong>{dayNames[h.weekday]}</strong>
              <label>{t.opens}
                <input type="time" name={"opens_"+h.weekday} value={h.opens_at || "10:00"} disabled={h.is_closed}
                  onChange={(e) => patchDay(h.weekday, { opens_at: e.target.value })} />
              </label>
              <label>{t.closes}
                <input type="time" name={"closes_"+h.weekday} value={h.closes_at || "22:00"} disabled={h.is_closed}
                  onChange={(e) => patchDay(h.weekday, { closes_at: e.target.value })} />
              </label>
              <label className="owner-hours-closed">{t.closed}
                <input type="checkbox" name={"closed_"+h.weekday} checked={h.is_closed}
                  onChange={(e) => patchDay(h.weekday, { is_closed: e.target.checked })} />
              </label>
              <button type="button" className="owner-small-primary owner-hours-copy" disabled={!canEdit || busy}
                onClick={() => copyToRest(h)}>
                <Copy size={13} aria-hidden="true" />{t.copyToRest}
              </button>
            </div>
          ))}
          <p className="owner-hours-summary">{summary}</p>
          <button className="owner-primary" disabled={!canEdit || busy} title={!canEdit ? t.readonlyReason : undefined}>
            <Check size={17} aria-hidden="true" />{t.saveHours}
          </button>
        </fieldset>
      </form>
      {localNotice && <p className="owner-notice" role="status">{localNotice}</p>}
    </section>
  );
}
