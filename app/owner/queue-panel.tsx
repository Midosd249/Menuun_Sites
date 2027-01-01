"use client";

// Studio queue board + TV display-link management.
//
// Privacy posture, said plainly in the UI: the screen shows a short
// code by default (first name only if the salon opts in), never a
// phone number and never a full name. The display link is shown
// exactly once when created/rotated — only its hash is stored, so a
// lost link means rotating (the old screen stops immediately).
//
// Pre-migration tolerance: if the queue RPCs do not exist yet the
// panel says «غير مفعّلة بعد» and changes nothing.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Copy, ExternalLink, Megaphone, RefreshCw, Tv } from "lucide-react";
import { usePublicOrigin } from "./public-origin-provider";
import { qrSvgDataUrl } from "@/lib/qr.mjs";
import {
  buildQueueDisplayLink, buildQueueLanes, isMissingQueueBackend,
  queueErrorMessage,
  type QueueAction, type QueueDisplayMode, type QueueEntry,
  type QueueSettings,
} from "@/lib/queue-display.mjs";
import styles from "./queue-panel.module.css";

type Lang = "ar" | "en";

type DisplayStatus = {
  has_token: boolean;
  is_active: boolean;
  created_at: string | null;
  rotated_at: string | null;
  revoked_at: string | null;
  last_seen_at: string | null;
  settings: QueueSettings;
};

const copy = {
  ar: {
    title: "لوحة الدور وشاشة العرض",
    hint: "شاشة تلفاز في صالة الانتظار تعرض: الآن يُخدم، التالي، وقائمة الانتظار — بكود قصير افتراضياً، ولا تعرض رقم الجوال أو الاسم الكامل أبداً.",
    unavailable: "لوحة الدور غير مفعّلة بعد — تُفعَّل مع تحديث قاعدة البيانات. لم يتغير شيء.",
    loadError: "تعذّر تحميل لوحة الدور. حاول مرة أخرى.",
    retry: "حاول مرة أخرى", refresh: "تحديث اللوحة", loading: "جارٍ تحميل لوحة الدور…",
    linkTitle: "رابط شاشة العرض (TV)",
    linkActive: "يوجد رابط شاشة نشط حالياً.",
    linkNone: "لا يوجد رابط شاشة بعد. أنشئ رابطاً وافتحه على تلفاز صالة الانتظار — لا يحتاج تسجيل دخول.",
    linkOnce: "هذا الرابط يظهر مرة واحدة فقط لأننا نخزّن بصمته لا نصّه. انسخه الآن أو امسح رمز QR من الشاشة؛ وإن ضاع، جدّد الرابط وسيتوقف القديم فوراً.",
    linkHidden: "الرابط الحالي لا يُعرض لأسباب أمنية (نخزّن بصمته فقط). إن احتجت رابطاً جديداً، جدّده وسيتوقف الرابط القديم فوراً.",
    lastSeen: (when: string) => `آخر ظهور للشاشة: ${when}`,
    neverSeen: "لم تُفتح الشاشة بعد بهذا الرابط.",
    create: "إنشاء رابط الشاشة", rotate: "تجديد الرابط (إيقاف القديم فوراً)",
    revoke: "إلغاء الرابط فوراً",
    revokeConfirm: "سيتوقف عرض الشاشة الحالية فوراً. متابعة؟",
    revokeYes: "نعم، ألغِ الرابط", cancel: "تراجع",
    copyLink: "نسخ الرابط", copied: "نُسخ الرابط ✓", openScreen: "فتح الشاشة",
    qrAlt: "رمز QR لرابط شاشة العرض",
    settingsTitle: "إعدادات ما يظهر على الشاشة",
    modeCode: "كود قصير فقط (الأكثر خصوصية — الافتراضي)",
    modeFirst: "الاسم الأول فقط",
    modeBoth: "الكود + الاسم الأول",
    modeHint: "لا يوجد خيار لعرض الاسم الكامل أو رقم الجوال على الشاشة أبداً.",
    showService: "إظهار اسم الخدمة", showSpecialist: "إظهار اسم المختص",
    soundDefault: "تنبيه صوتي عند المناداة (يُفعَّل بضغطة على الشاشة نفسها)",
    saveSettings: "حفظ الإعدادات", saved: "حُفظت الإعدادات ✓ تظهر على الشاشة خلال ثوانٍ",
    boardTitle: "دور اليوم",
    callNextAll: "نادِ التالي (الأقدم وصولاً)",
    callNextLane: "نادِ التالي",
    reannounce: "إعادة المناداة",
    empty: "لا مواعيد مؤكدة اليوم في الدور بعد. ستظهر هنا مواعيد اليوم والحضور المباشر والمجموعات كدور واحد.",
    unassigned: "بدون مختص محدد",
    states: {
      serving: "يُخدم الآن", called: "يُنادى الآن",
      waiting: "وصل وينتظر", upcoming: "قادم",
    } as Record<string, string>,
    actions: {
      arrived: "وصل", called: "نادِ", serving: "ابدأ الخدمة",
      waiting: "رجوع للانتظار", reset: "تصفير الحالة",
    } as Record<QueueAction, string>,
    pending: "بانتظار التأكيد — أكّده أولاً",
    walkIn: "حضور مباشر",
    group: (n: number) => `مجموعة · ${n} أشخاص`,
    waitApprox: (n: number) => `انتظار تقريبي ${n} دقيقة`,
    ahead: (n: number) => n === 0 ? "التالي مباشرة" : `قبله ${n}`,
    queueEmpty: "لا أحد وصل وينتظر الآن.",
    calledOk: (label: string) => `تمت مناداة ${label} — ستومض الشاشة الآن.`,
    readOnlyLink: "إنشاء/تجديد/إلغاء رابط الشاشة وإعداداته للمالك أو المدير. يمكنك إدارة الدور من هنا.",
  },
  en: {
    title: "Queue board & TV display",
    hint: "A waiting-room TV showing now serving, next called and the waiting list — short code by default, never a phone number or a full name.",
    unavailable: "The queue board is not activated yet — it turns on with the database update. Nothing changed.",
    loadError: "Could not load the queue board. Please retry.",
    retry: "Retry", refresh: "Refresh board", loading: "Loading the queue board…",
    linkTitle: "TV display link",
    linkActive: "A display link is currently active.",
    linkNone: "No display link yet. Create one and open it on the waiting-room TV — no login needed.",
    linkOnce: "This link is shown once only because we store its hash, not the link itself. Copy it now or scan the QR from the screen; if lost, rotate and the old one stops immediately.",
    linkHidden: "The current link is not shown for security (only its hash is stored). Rotate to get a new one; the old screen stops immediately.",
    lastSeen: (when: string) => `Screen last seen: ${when}`,
    neverSeen: "The screen has not opened this link yet.",
    create: "Create display link", rotate: "Rotate link (stops the old one now)",
    revoke: "Revoke link now",
    revokeConfirm: "The current screen will stop immediately. Continue?",
    revokeYes: "Yes, revoke it", cancel: "Back",
    copyLink: "Copy link", copied: "Copied ✓", openScreen: "Open screen",
    qrAlt: "QR code for the TV display link",
    settingsTitle: "What the screen shows",
    modeCode: "Short code only (most private — default)",
    modeFirst: "First name only",
    modeBoth: "Code + first name",
    modeHint: "There is never an option to show a full name or phone number on the screen.",
    showService: "Show service name", showSpecialist: "Show specialist name",
    soundDefault: "Call chime (enabled by one tap on the screen itself)",
    saveSettings: "Save settings", saved: "Settings saved ✓ — the screen updates within seconds",
    boardTitle: "Today's queue",
    callNextAll: "Call next (earliest arrived)",
    callNextLane: "Call next",
    reannounce: "Re-announce",
    empty: "No confirmed appointments in today's queue yet. Today's bookings, walk-ins and groups (as one turn) appear here.",
    unassigned: "No specialist yet",
    states: {
      serving: "Serving now", called: "Being called",
      waiting: "Arrived, waiting", upcoming: "Upcoming",
    } as Record<string, string>,
    actions: {
      arrived: "Arrived", called: "Call", serving: "Start service",
      waiting: "Back to waiting", reset: "Reset state",
    } as Record<QueueAction, string>,
    pending: "Pending confirmation — confirm first",
    walkIn: "Walk-in",
    group: (n: number) => `Group · ${n} people`,
    waitApprox: (n: number) => `Approx. wait ${n} min`,
    ahead: (n: number) => n === 0 ? "Next up" : `${n} ahead`,
    queueEmpty: "Nobody has arrived and is waiting right now.",
    calledOk: (label: string) => `Called ${label} — the screen is flashing now.`,
    readOnlyLink: "Creating/rotating/revoking the display link and its settings is owner/manager only. You can run the queue here.",
  },
};

function timeLabel(iso: string | null, tz: string, lang: Lang) {
  if (!iso) return "";
  try {
    return new Intl.DateTimeFormat(lang === "ar" ? "ar-SA" : "en-GB", {
      timeZone: tz, hour: "numeric", minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return "";
  }
}

export default function QueuePanel({
  db, salonId, lang, tz, role,
}: {
  db: SupabaseClient;
  salonId: string;
  lang: Lang;
  tz: string;
  role: string;
}) {
  const t = copy[lang];
  const publicOrigin = usePublicOrigin();
  const canManageLink = role === "owner" || role === "manager";
  const [phase, setPhase] = useState<"loading" | "ready" | "unavailable" | "error">("loading");
  const [status, setStatus] = useState<DisplayStatus | null>(null);
  const [entries, setEntries] = useState<QueueEntry[]>([]);
  const [freshToken, setFreshToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [errorText, setErrorText] = useState("");
  const [settingsDraft, setSettingsDraft] = useState<QueueSettings | null>(null);
  const mountedRef = useRef(true);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setPhase((prev) => prev === "ready" ? prev : "loading");
    const [statusRes, boardRes] = await Promise.all([
      db.rpc("get_queue_display_status", { p_salon_id: salonId }),
      db.rpc("get_queue_board", { p_salon_id: salonId }),
    ]);
    if (!mountedRef.current) return;
    // Board failure is fatal; status failure is not — specialists get
    // their own board but may not read display-link status.
    if (boardRes.error) {
      if (isMissingQueueBackend(boardRes.error)) setPhase("unavailable");
      else if (!quiet) setPhase("error");
      return;
    }
    if (!statusRes.error && statusRes.data) {
      const nextStatus = statusRes.data as DisplayStatus;
      setStatus(nextStatus);
      setSettingsDraft((prev) => prev ?? nextStatus.settings);
    }
    setEntries(((boardRes.data as { entries?: QueueEntry[] })?.entries) ?? []);
    setPhase("ready");
  }, [db, salonId]);

  useEffect(() => {
    mountedRef.current = true;
    void load();
    const timer = window.setInterval(() => { void load(true); }, 20_000);
    return () => {
      mountedRef.current = false;
      window.clearInterval(timer);
    };
  }, [load]);

  const lanes = useMemo(() => buildQueueLanes(entries), [entries]);
  const origin = (publicOrigin || "").replace(/\/+$/, "") ||
    (typeof window !== "undefined" ? window.location.origin : "");
  const freshLink = freshToken ? buildQueueDisplayLink(origin, freshToken) : null;
  const qrImage = useMemo(
    () => freshLink ? qrSvgDataUrl(freshLink, { size: 320 }) : "",
    [freshLink],
  );

  async function run(key: string, fn: () => Promise<void>) {
    if (busyKey) return;
    setBusyKey(key);
    setErrorText("");
    try {
      await fn();
    } catch (error) {
      setErrorText(queueErrorMessage(error, lang));
    } finally {
      if (mountedRef.current) setBusyKey(null);
    }
  }

  const rotate = () => run("rotate", async () => {
    const { data, error } = await db.rpc("rotate_queue_display_token", {
      p_salon_id: salonId,
    });
    if (error) throw error;
    const token = (data as { display_token?: string })?.display_token;
    if (!token) throw new Error("QUEUE_DISPLAY_INVALID");
    setFreshToken(token);
    setCopied(false);
    setConfirmRevoke(false);
    await load(true);
  });

  const revoke = () => run("revoke", async () => {
    const { error } = await db.rpc("revoke_queue_display_token", {
      p_salon_id: salonId,
    });
    if (error) throw error;
    setFreshToken(null);
    setConfirmRevoke(false);
    await load(true);
  });

  // Settings save immediately on change (2027-01-01: a chosen mode
  // that was never saved looked broken on the TV). The button stays
  // as an explicit re-save.
  const saveSettings = (next?: QueueSettings) => run("settings", async () => {
    const draft = next ?? settingsDraft;
    if (!draft) return;
    setSettingsDraft(draft);
    const { data, error } = await db.rpc("update_queue_display_settings", {
      p_salon_id: salonId,
      p_display_mode: draft.display_mode,
      p_show_service: draft.show_service,
      p_show_specialist: draft.show_specialist,
      p_sound_default: draft.sound_default,
    });
    if (error) throw error;
    const saved = (data as { settings?: QueueSettings })?.settings;
    if (saved) setSettingsDraft(saved);
    setNotice(t.saved);
    await load(true);
  });

  const act = (entry: QueueEntry, action: QueueAction) =>
    run(`${entry.entry_key}:${action}`, async () => {
      const { error } = await db.rpc("set_queue_state", {
        p_salon_id: salonId,
        p_appointment_id: entry.appointment_id,
        p_action: action,
      });
      if (error) throw error;
      if (action === "called") {
        setNotice(t.calledOk(entry.customer_name || entry.code || ""));
      }
      await load(true);
    });

  const callNext = (barberId: string | null) =>
    run(`next:${barberId ?? "all"}`, async () => {
      const { data, error } = await db.rpc("call_next_in_queue", {
        p_salon_id: salonId,
        p_barber_id: barberId,
      });
      if (error) throw error;
      const called = (data as { called?: QueueEntry | null })?.called;
      setNotice(called
        ? t.calledOk(called.customer_name || called.code || "")
        : t.queueEmpty);
      await load(true);
    });

  async function copyLink() {
    if (!freshLink) return;
    try {
      await navigator.clipboard.writeText(freshLink);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  if (phase === "loading") {
    return <p className="owner-empty" role="status">{t.loading}</p>;
  }
  if (phase === "unavailable") {
    return <p className="owner-empty" role="status">{t.unavailable}</p>;
  }
  if (phase === "error") {
    return (
      <div>
        <p className="owner-empty" role="alert">{t.loadError}</p>
        <button type="button" className="owner-small-primary"
          onClick={() => { void load(); }}>
          {t.retry}
        </button>
      </div>
    );
  }

  const settings = settingsDraft ?? status?.settings;
  const entryActions = (entry: QueueEntry): QueueAction[] => {
    if (entry.status === "pending") return [];
    switch (entry.state) {
      case "upcoming": return ["arrived"];
      case "waiting": return ["called", "serving", "reset"];
      case "called": return ["serving", "called", "waiting"];
      case "serving": return ["waiting"];
      default: return [];
    }
  };

  return (
    <div className={styles.wrap}>
      <p className={styles.hint}>{t.hint}</p>
      {notice && <p className={styles.notice} role="status">{notice}</p>}
      {errorText && <p className={styles.error} role="alert">{errorText}</p>}

      <section className={styles.card} aria-label={t.linkTitle}>
        <h3 className={styles.cardTitle}><Tv size={18} aria-hidden="true" /> {t.linkTitle}</h3>
        <p className={styles.cardHint}>
          {status?.is_active ? t.linkActive : t.linkNone}
          {status?.is_active && (
            <> {status.last_seen_at
              ? t.lastSeen(timeLabel(status.last_seen_at, tz, lang))
              : t.neverSeen}</>
          )}
        </p>
        {freshLink ? (
          <div className={styles.linkBox}>
            <p className={styles.cardHint}>{t.linkOnce}</p>
            <p className={styles.linkText} dir="ltr">{freshLink}</p>
            {qrImage && (
              // Locally generated QR (lib/qr.mjs); the link never
              // leaves the device for a third-party QR service.
              // eslint-disable-next-line @next/next/no-img-element
              <img className={styles.qr} src={qrImage} width="160" height="160"
                alt={t.qrAlt} />
            )}
            <div className={styles.actions}>
              <button type="button" className="owner-small-primary"
                onClick={() => { void copyLink(); }}>
                <Copy size={14} aria-hidden="true" /> {copied ? t.copied : t.copyLink}
              </button>
              <a className="owner-small-primary" href={freshLink}
                target="_blank" rel="noreferrer noopener">
                <ExternalLink size={14} aria-hidden="true" /> {t.openScreen}
              </a>
            </div>
          </div>
        ) : status?.is_active ? (
          <p className={styles.cardHint}>{t.linkHidden}</p>
        ) : null}
        {canManageLink ? (
          <div className={styles.actions}>
            <button type="button" className="owner-small-primary"
              disabled={busyKey !== null}
              onClick={() => { void rotate(); }}>
              {status?.is_active ? t.rotate : t.create}
            </button>
            {status?.is_active && !confirmRevoke && (
              <button type="button" className={styles.dangerBtn}
                disabled={busyKey !== null}
                onClick={() => setConfirmRevoke(true)}>
                {t.revoke}
              </button>
            )}
            {confirmRevoke && (
              <>
                <span className={styles.confirmText}>{t.revokeConfirm}</span>
                <button type="button" className={styles.dangerBtn}
                  disabled={busyKey !== null}
                  onClick={() => { void revoke(); }}>
                  {t.revokeYes}
                </button>
                <button type="button" className="owner-small-primary"
                  onClick={() => setConfirmRevoke(false)}>
                  {t.cancel}
                </button>
              </>
            )}
          </div>
        ) : (
          <p className={styles.cardHint}>{t.readOnlyLink}</p>
        )}
      </section>

      {canManageLink && settings && (
        <section className={styles.card} aria-label={t.settingsTitle}>
          <h3 className={styles.cardTitle}>{t.settingsTitle}</h3>
          <div className={styles.radioGroup} role="radiogroup" aria-label={t.settingsTitle}>
            {([
              ["code", t.modeCode],
              ["first_name", t.modeFirst],
              ["code_first_name", t.modeBoth],
            ] as Array<[QueueDisplayMode, string]>).map(([mode, label]) => (
              <label key={mode} className={styles.radioLabel}>
                <input type="radio" name="queue-display-mode" value={mode}
                  checked={settings.display_mode === mode}
                  onChange={() => { void saveSettings({ ...settings, display_mode: mode }); }} />
                {label}
              </label>
            ))}
          </div>
          <p className={styles.cardHint}>{t.modeHint}</p>
          <label className={styles.checkLabel}>
            <input type="checkbox" checked={settings.show_service}
              onChange={(e) => { void saveSettings({ ...settings, show_service: e.target.checked }); }} />
            {t.showService}
          </label>
          <label className={styles.checkLabel}>
            <input type="checkbox" checked={settings.show_specialist}
              onChange={(e) => { void saveSettings({ ...settings, show_specialist: e.target.checked }); }} />
            {t.showSpecialist}
          </label>
          <label className={styles.checkLabel}>
            <input type="checkbox" checked={settings.sound_default}
              onChange={(e) => { void saveSettings({ ...settings, sound_default: e.target.checked }); }} />
            {t.soundDefault}
          </label>
          <div className={styles.actions}>
            <button type="button" className="owner-small-primary"
              disabled={busyKey !== null}
              onClick={() => { void saveSettings(); }}>
              {t.saveSettings}
            </button>
          </div>
        </section>
      )}

      <section className={styles.card} aria-label={t.boardTitle}>
        <div className={styles.boardHead}>
          <h3 className={styles.cardTitle}>{t.boardTitle}</h3>
          <div className={styles.actions}>
            <button type="button" className="owner-small-primary"
              disabled={busyKey !== null}
              onClick={() => { void callNext(null); }}>
              <Megaphone size={14} aria-hidden="true" /> {t.callNextAll}
            </button>
            <button type="button" className="owner-small-primary"
              disabled={busyKey !== null}
              onClick={() => { void load(); }}>
              <RefreshCw size={14} aria-hidden="true" /> {t.refresh}
            </button>
          </div>
        </div>
        {entries.length === 0 && <p className="owner-empty">{t.empty}</p>}
        {lanes.map((lane) => (
          <div key={String(lane.barber_id ?? "unassigned")} className={styles.lane}>
            <div className={styles.laneHead}>
              <h4 className={styles.laneTitle}>
                {(lang === "ar"
                  ? lane.barber_name || lane.barber_name_en
                  : lane.barber_name_en || lane.barber_name) || t.unassigned}
              </h4>
              {lane.barber_id && lane.entries.some(
                (e) => e.state === "waiting" || e.state === "called") && (
                <button type="button" className="owner-small-primary"
                  disabled={busyKey !== null}
                  onClick={() => { void callNext(lane.barber_id); }}>
                  <Megaphone size={14} aria-hidden="true" />{" "}
                  {lane.entries.some((e) => e.state === "called")
                    ? t.reannounce : t.callNextLane}
                </button>
              )}
            </div>
            <ul className={styles.entryList}>
              {lane.entries.map((entry) => (
                <li key={entry.entry_key}
                  className={`${styles.entry} ${styles[`state_${entry.state}`]}`}>
                  <div className={styles.entryMain}>
                    <span className={styles.entryName}>
                      {entry.customer_name || entry.code || "—"}
                      {entry.code && (
                        <span className={styles.entryCode} dir="ltr">{entry.code}</span>
                      )}
                    </span>
                    <span className={styles.entryMeta}>
                      {[
                        t.states[entry.state],
                        timeLabel(entry.starts_at, tz, lang),
                        (lang === "ar"
                          ? entry.service_names_ar
                          : entry.service_names_en).join(" + "),
                        entry.party_size > 1 ? t.group(entry.party_size) : null,
                        entry.source === "walk_in" ? t.walkIn : null,
                        entry.status === "pending" ? t.pending : null,
                        entry.state === "waiting" || entry.state === "called"
                          ? t.ahead(entry.position_ahead ?? 0) : null,
                        (entry.state === "waiting" || entry.state === "upcoming") &&
                          entry.estimated_wait_minutes !== undefined
                          ? t.waitApprox(entry.estimated_wait_minutes) : null,
                      ].filter(Boolean).join(" · ")}
                    </span>
                  </div>
                  <div className={styles.actions}>
                    {entryActions(entry).map((action) => (
                      <button key={action} type="button"
                        className={action === "arrived" || action === "called" ||
                          action === "serving"
                          ? "owner-small-primary" : styles.ghostBtn}
                        disabled={busyKey !== null}
                        onClick={() => { void act(entry, action); }}>
                        {action === "called" && entry.state === "called"
                          ? t.reannounce : t.actions[action]}
                      </button>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>
    </div>
  );
}
