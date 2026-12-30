"use client";

// Batch 7: Web Push device panel. Honest states only — unsupported
// browser, iPhone without home-screen install, denied permission, and
// missing server configuration are all said plainly, never faked.
import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, BellOff, Smartphone, Trash2 } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { urlBase64ToUint8Array } from "@/lib/push.mjs";
import styles from "./push-panel.module.css";

type Device = {
  id: string; device_label: string | null; locale: string;
  is_active: boolean; created_at: string; last_seen_at: string;
  endpoint_host: string; is_this_device?: boolean;
};
type Phase =
  | "checking" | "unsupported" | "ios-install" | "denied"
  | "unconfigured" | "ready" | "subscribed" | "unavailable";

const VAPID_PUBLIC = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() || "";

function isIos() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}
function isStandalone() {
  return window.matchMedia("(display-mode: standalone)").matches
    || (navigator as { standalone?: boolean }).standalone === true;
}

export default function PushPanel({ salonId, slug, ar }: {
  salonId: string; slug: string; ar: boolean;
}) {
  const [phase, setPhase] = useState<Phase>("checking");
  const [devices, setDevices] = useState<Device[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [installEvent, setInstallEvent] = useState<Event | null>(null);
  const pollRef = useRef<number | null>(null);

  const t = ar ? {
    title: "تنبيهات الهاتف (Push)",
    intro: "تصلك تنبيهات طلب الحجز الجديد وإلغاء العميل فور حدوثها، والتذكيرات المستحقة عند فتح الاستوديو أو في المسح اليومي المجدول — حتى والاستوديو مغلق، ودون اسم العميل أو جواله على شاشة القفل. تنبيه صادق: نغمة إشعار شاشة القفل هي نغمة النظام في هاتفك ولا يستطيع الويب تغييرها؛ نغمتك المختارة تعمل داخل الاستوديو المفتوح فقط.",
    enable: "تفعيل التنبيهات على هذا الجهاز",
    test: "إرسال تنبيه تجريبي",
    unsupported: "هذا المتصفح لا يدعم تنبيهات Push. جرّب Chrome على أندرويد أو سفاري بعد إضافة الموقع للشاشة الرئيسية على آيفون.",
    ios: "على آيفون: اضغط زر المشاركة في سفاري ثم «إضافة إلى الشاشة الرئيسية»، وافتح Menuun من الأيقونة الجديدة، ثم فعّل التنبيهات من هنا. بدون التثبيت لا تصل تنبيهات Push على آيفون.",
    denied: "إذن التنبيهات مرفوض في متصفحك. فعّله من إعدادات الموقع في المتصفح ثم عد إلى هنا.",
    unconfigured: "التنبيهات غير مهيأة على الخادم بعد. ستظهر هنا تلقائياً عند تفعيلها.",
    unavailable: "تعذّر تحميل حالة التنبيهات الآن (قد تكون الميزة غير مفعّلة في قاعدة البيانات بعد).",
    subscribed: "التنبيهات مفعّلة على هذا الجهاز.",
    devices: "أجهزتك المسجلة",
    active: "مفعّل", paused: "متوقف", pause: "إيقاف", resume: "تفعيل", remove: "حذف",
    install: "تثبيت التطبيق على هذا الجهاز",
    testSent: "أُرسل التنبيه التجريبي — إن لم يصل خلال دقيقة تحقق من إذن التنبيهات.",
    failed: "تعذّر إتمام العملية. حاول مرة أخرى.",
    thisDevice: "هذا الجهاز",
  } : {
    title: "Phone notifications (Push)",
    intro: "New-booking and client-cancellation alerts dispatch immediately; due reminders go out when the studio is open or on the daily scheduled sweep — even while the studio is closed, and never with the client's name or phone on the lock screen. Honest note: the lock-screen notification sound is your phone's system sound and the web cannot change it; your chosen tone plays inside the open studio only.",
    enable: "Enable notifications on this device",
    test: "Send a test notification",
    unsupported: "This browser does not support Web Push. Try Chrome on Android, or Safari after adding the site to the Home Screen on iPhone.",
    ios: "On iPhone: tap Share in Safari, then “Add to Home Screen”, open Menuun from the new icon, and enable notifications here. Without installing, iPhone cannot receive Web Push.",
    denied: "Notification permission is denied in your browser. Allow it in the site settings, then come back here.",
    unconfigured: "Notifications are not configured on the server yet. They will appear here once enabled.",
    unavailable: "Could not load notification status right now (the feature may not be activated in the database yet).",
    subscribed: "Notifications are enabled on this device.",
    devices: "Your registered devices",
    active: "Active", paused: "Paused", pause: "Pause", resume: "Resume", remove: "Remove",
    install: "Install the app on this device",
    testSent: "Test sent — if it does not arrive within a minute, check notification permission.",
    failed: "That did not work. Please try again.",
    thisDevice: "This device",
  };

  const loadDevices = useCallback(async (endpoint?: string | null) => {
    const db = createSupabaseBrowserClient();
    const { data, error } = await db.rpc("list_my_push_subscriptions", {
      p_salon_id: salonId, p_endpoint: endpoint ?? null,
    });
    if (error) return null;
    return (Array.isArray(data) ? data : []) as Device[];
  }, [salonId]);

  // Read-only check: opening the panel must NEVER re-register a device
  // the owner paused/deleted, nor move it to another salon. Registration
  // happens only on the explicit Enable tap.
  const checkSubscription = useCallback(async () => {
    const registration = await navigator.serviceWorker.register("/sw.js");
    return registration.pushManager.getSubscription();
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        if (!cancelled) setPhase(isIos() && !isStandalone() ? "ios-install" : "unsupported");
        return;
      }
      if (isIos() && !isStandalone()) {
        if (!cancelled) setPhase("ios-install");
        return;
      }
      if (!VAPID_PUBLIC) {
        if (!cancelled) setPhase("unconfigured");
        return;
      }
      if (Notification.permission === "denied") {
        if (!cancelled) setPhase("denied");
        return;
      }
      try {
        const existing = await checkSubscription();
        const list = await loadDevices(existing?.endpoint ?? null);
        if (cancelled) return;
        if (list === null) { setPhase("unavailable"); return; }
        setDevices(list);
        const mine = list.find((device) => device.is_this_device);
        setPhase(mine?.is_active ? "subscribed" : "ready");
      } catch {
        if (!cancelled) setPhase("unavailable");
      }
    })();
    const onInstall = (event: Event) => { event.preventDefault(); setInstallEvent(event); };
    window.addEventListener("beforeinstallprompt", onInstall);
    // Studio poll: dispatch reminder-due (and anything queued) each minute.
    const ping = () => {
      fetch("/api/push/dispatch", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug }),
      }).catch(() => {});
    };
    ping();
    pollRef.current = window.setInterval(ping, 60_000);
    return () => {
      cancelled = true;
      window.removeEventListener("beforeinstallprompt", onInstall);
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
  }, [loadDevices, checkSubscription, slug]);

  async function enable() {
    setBusy(true); setNotice("");
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setPhase(permission === "denied" ? "denied" : "ready");
        return;
      }
      const registration = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC) as BufferSource,
      });
      const json = subscription.toJSON();
      const db = createSupabaseBrowserClient();
      const { error } = await db.rpc("register_push_subscription", {
        p_salon_id: salonId,
        p_endpoint: json.endpoint,
        p_p256dh: json.keys?.p256dh,
        p_auth: json.keys?.auth,
        p_device_label: navigator.userAgent.slice(0, 110),
        p_locale: ar ? "ar" : "en",
      });
      if (error) throw error;
      const list = await loadDevices(json.endpoint);
      if (list === null || !list.some((d) => d.is_this_device && d.is_active)) {
        throw new Error("registration_not_confirmed");
      }
      setDevices(list);
      setPhase("subscribed");
    } catch {
      setPhase("ready");
      setNotice(t.failed);
    } finally { setBusy(false); }
  }

  async function sendTest() {
    setBusy(true); setNotice("");
    try {
      const db = createSupabaseBrowserClient();
      const { error } = await db.rpc("enqueue_test_push", { p_salon_id: salonId });
      if (error) throw error;
      await fetch("/api/push/dispatch", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug }),
      });
      setNotice(t.testSent);
    } catch {
      setNotice(t.failed);
    } finally { setBusy(false); }
  }

  async function toggleDevice(device: Device) {
    setBusy(true);
    try {
      const db = createSupabaseBrowserClient();
      await db.rpc("set_push_subscription_active", {
        p_subscription_id: device.id, p_is_active: !device.is_active,
      });
      setDevices(await loadDevices() ?? []);
    } finally { setBusy(false); }
  }

  async function removeDevice(device: Device) {
    setBusy(true);
    try {
      const db = createSupabaseBrowserClient();
      await db.rpc("delete_push_subscription", { p_subscription_id: device.id });
      if (device.is_this_device) {
        // Also cancel the browser subscription so it cannot linger.
        const registration = await navigator.serviceWorker.getRegistration("/sw.js");
        const existing = await registration?.pushManager.getSubscription();
        await existing?.unsubscribe().catch(() => false);
        setPhase("ready");
      }
      setDevices(await loadDevices() ?? []);
    } finally { setBusy(false); }
  }

  return (
    <section className={styles.panel} aria-label={t.title}>
      <h3 className={styles.title}><Bell size={18} aria-hidden /> {t.title}</h3>
      <p className={styles.intro}>{t.intro}</p>
      {phase === "unsupported" && <p className={styles.warn} role="note">{t.unsupported}</p>}
      {phase === "ios-install" && <p className={styles.warn} role="note">{t.ios}</p>}
      {phase === "denied" && <p className={styles.warn} role="note"><BellOff size={15} aria-hidden /> {t.denied}</p>}
      {phase === "unconfigured" && <p className={styles.warn} role="note">{t.unconfigured}</p>}
      {phase === "unavailable" && <p className={styles.warn} role="note">{t.unavailable}</p>}
      {phase === "subscribed" && <p className={styles.ok} role="status">{t.subscribed}</p>}
      <div className={styles.actions}>
        {(phase === "ready" || phase === "denied") && (
          <button type="button" className={styles.primary} disabled={busy || phase === "denied"} onClick={enable}>
            <Bell size={16} aria-hidden /> {t.enable}
          </button>
        )}
        {phase === "subscribed" && (
          <button type="button" className={styles.secondary} disabled={busy} onClick={sendTest}>
            {t.test}
          </button>
        )}
        {installEvent && (
          <button type="button" className={styles.secondary} onClick={async () => {
            const event = installEvent as Event & { prompt?: () => Promise<void> };
            await event.prompt?.().catch(() => {});
            setInstallEvent(null);
          }}>
            <Smartphone size={16} aria-hidden /> {t.install}
          </button>
        )}
      </div>
      {notice && <p className={styles.notice} role="status">{notice}</p>}
      {devices.length > 0 && (
        <div className={styles.devices}>
          <h4>{t.devices}</h4>
          <ul>
            {devices.map((device) => (
              <li key={device.id} className={styles.device}>
                <span className={styles.deviceMain}>
                  <strong>{device.device_label || t.thisDevice}</strong>
                  <small>{device.endpoint_host} · {device.is_active ? t.active : t.paused}</small>
                </span>
                <button type="button" className={styles.small} disabled={busy}
                  onClick={() => toggleDevice(device)}>
                  {device.is_active ? t.pause : t.resume}
                </button>
                <button type="button" className={styles.smallDanger} disabled={busy}
                  aria-label={t.remove} onClick={() => removeDevice(device)}>
                  <Trash2 size={15} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
