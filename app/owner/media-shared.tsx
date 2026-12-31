"use client";

// Shared studio-media UX (Ahmed fixes 2026-12-31):
// - ONE publishing-rights consent shared by every media editor copy
//   (the studio mounts the editor twice plus the video editor; each
//   used to keep its own silent gate that disabled uploads with no
//   visible reason). Consent is per salon, kept for the browser
//   session only, and asked at the moment of upload when missing.
// - A thumb-reach toast for outcomes (the old notice sat far below
//   the fold), with an optional undo action.
// - An in-app bottom sheet for destructive confirmation instead of
//   window.confirm (which some in-app browsers silently suppress).

import {
  useCallback, useEffect, useRef, useState, useSyncExternalStore,
  type ReactNode,
} from "react";
import { ShieldCheck, Trash2, X } from "lucide-react";
import styles from "./media-shared.module.css";

// --- shared consent store -------------------------------------------------
const listeners = new Set<() => void>();
const consentBySalon = new Map<string, boolean>();

function consentKey(salonId: string) {
  return "menuun-media-consent:" + salonId;
}
function readConsent(salonId: string): boolean {
  if (consentBySalon.has(salonId)) return consentBySalon.get(salonId)!;
  let value = false;
  try {
    value = window.sessionStorage.getItem(consentKey(salonId)) === "1";
  } catch { value = false; }
  consentBySalon.set(salonId, value);
  return value;
}
export function setMediaConsent(salonId: string, value: boolean) {
  consentBySalon.set(salonId, value);
  try {
    if (value) window.sessionStorage.setItem(consentKey(salonId), "1");
    else window.sessionStorage.removeItem(consentKey(salonId));
  } catch { /* private mode: in-memory only */ }
  for (const listener of listeners) listener();
}
export function useMediaConsent(salonId: string): [boolean, (v: boolean) => void] {
  const subscribe = useCallback((listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, []);
  const consent = useSyncExternalStore(
    subscribe,
    () => readConsent(salonId),
    () => false,
  );
  const set = useCallback(
    (value: boolean) => setMediaConsent(salonId, value), [salonId]);
  return [consent, set];
}

// Escape, scroll lock and initial focus for bottom sheets.
function useSheetA11y(open: boolean, onClose: () => void, busy?: boolean) {
  const ref = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const previouslyFocused = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>(
      "button:not([disabled])")?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
      if (event.key === "Tab" && ref.current) {
        const focusable = Array.from(ref.current.querySelectorAll<HTMLElement>(
          "button:not([disabled]), input:not([disabled])"));
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault(); last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault(); first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKey);
      previouslyFocused?.focus?.();
    };
  }, [open, onClose, busy]);
  return ref;
}

// --- deferred deletion registry -------------------------------------------
// Files survive the undo window, then are removed. If the tab closes
// first, pagehide flushes pending deletions best-effort so storage
// orphans are the exception, not the rule. (A hard kill can still
// orphan a file; it stays inactive/unpublished, never public.)
const pendingDeletions = new Set<() => void>();
let pagehideBound = false;
export function scheduleDeferredDelete(
  run: () => void, delayMs = 32000,
): () => void {
  const entry = () => { pendingDeletions.delete(entry); run(); };
  pendingDeletions.add(entry);
  const timer = window.setTimeout(entry, delayMs);
  if (!pagehideBound) {
    pagehideBound = true;
    window.addEventListener("pagehide", () => {
      for (const flush of Array.from(pendingDeletions)) flush();
    });
  }
  return () => {
    window.clearTimeout(timer);
    pendingDeletions.delete(entry);
  };
}

// --- consent sheet (asked at upload moment) -------------------------------
export function ConsentSheet(props: {
  open: boolean;
  lang: "ar" | "en";
  onConfirm: () => void;
  onClose: () => void;
}) {
  const sheetRef = useSheetA11y(props.open, props.onClose);
  if (!props.open) return null;
  const ar = props.lang === "ar";
  return (
    <div className={styles.sheetBackdrop} role="presentation"
      onClick={props.onClose}>
      <section ref={sheetRef} className={styles.sheet} role="dialog" aria-modal="true"
        aria-label={ar ? "تأكيد حق النشر" : "Publishing rights"}
        dir={ar ? "rtl" : "ltr"}
        onClick={(e) => e.stopPropagation()}>
        <div className={styles.sheetHead}>
          <strong><ShieldCheck size={18} aria-hidden />
            {ar ? "قبل الرفع: حق النشر" : "Before uploading: publishing rights"}</strong>
          <button type="button" className={styles.sheetClose}
            aria-label={ar ? "إغلاق" : "Close"} onClick={props.onClose}>
            <X size={17} aria-hidden />
          </button>
        </div>
        <p>{ar
          ? "أؤكد أن لدي حق نشر الصور والفيديو التي أرفعها، بما فيها موافقة الأشخاص الظاهرين فيها. يُحفظ هذا التأكيد لجلسة المتصفح الحالية فقط ويشمل كل أقسام الصور والفيديو."
          : "I confirm I have the right to publish the photos and video I upload, including consent of anyone shown. This is kept for this browser session only and covers every photo/video section."}</p>
        <div className={styles.sheetActions}>
          <button type="button" className={styles.sheetPrimary}
            onClick={props.onConfirm}>
            {ar ? "أؤكد، تابع الرفع" : "I confirm, continue"}
          </button>
          <button type="button" className={styles.sheetSecondary}
            onClick={props.onClose}>
            {ar ? "ليس الآن" : "Not now"}
          </button>
        </div>
      </section>
    </div>
  );
}

// --- destructive confirm sheet ---------------------------------------------
export function ConfirmSheet(props: {
  open: boolean;
  lang: "ar" | "en";
  title: string;
  body: string;
  confirmLabel: string;
  busy?: boolean;
  thumbUrl?: string | null;
  itemName?: string | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const sheetRef = useSheetA11y(props.open, props.onClose, props.busy);
  if (!props.open) return null;
  const ar = props.lang === "ar";
  const close = () => { if (!props.busy) props.onClose(); };
  return (
    <div className={styles.sheetBackdrop} role="presentation"
      onClick={close}>
      <section ref={sheetRef} className={styles.sheet} role="alertdialog" aria-modal="true"
        aria-label={props.title} dir={ar ? "rtl" : "ltr"}
        onClick={(e) => e.stopPropagation()}>
        <div className={styles.sheetHead}>
          <strong><Trash2 size={18} aria-hidden /> {props.title}</strong>
          <button type="button" className={styles.sheetClose}
            disabled={props.busy}
            aria-label={ar ? "إغلاق" : "Close"} onClick={close}>
            <X size={17} aria-hidden />
          </button>
        </div>
        {(props.thumbUrl || props.itemName) && (
          <div className={styles.sheetItem}>
            {props.thumbUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={props.thumbUrl} alt="" width={72} height={72} />
            )}
            {props.itemName && <strong>{props.itemName}</strong>}
          </div>
        )}
        <p>{props.body}</p>
        <div className={styles.sheetActions}>
          <button type="button" className={styles.sheetDanger}
            disabled={props.busy} onClick={props.onConfirm}>
            {props.busy ? (ar ? "جارٍ التنفيذ…" : "Working…") : props.confirmLabel}
          </button>
          <button type="button" className={styles.sheetSecondary}
            disabled={props.busy} onClick={close}>
            {ar ? "إلغاء" : "Cancel"}
          </button>
        </div>
      </section>
    </div>
  );
}

// --- toast near the thumb ---------------------------------------------------
// A QUEUE: a new notice never erases a previous undo. Errors and
// successes look different; undo shows its remaining seconds.
export type ToastItem = {
  id: number;
  text: string;
  kind: "success" | "error";
  undo?: (() => void) | null;
  expiresAt: number;
};

export function useMediaToast() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timers = useRef(new Map<number, number>());
  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id);
    if (timer) window.clearTimeout(timer);
    timers.current.delete(id);
    setToasts((current) => current.filter((t) => t.id !== id));
  }, []);
  const show = useCallback((
    text: string,
    undo?: (() => void) | null,
    kind: "success" | "error" = "success",
  ) => {
    const id = Date.now() + Math.random();
    const ttl = undo ? 30000 : 7000;
    setToasts((current) => [
      ...current.slice(-2),
      { id, text, kind, undo: undo || null, expiresAt: Date.now() + ttl },
    ]);
    timers.current.set(id, window.setTimeout(() => dismiss(id), ttl));
  }, [dismiss]);
  useEffect(() => () => {
    for (const timer of timers.current.values()) window.clearTimeout(timer);
  }, []);
  return { toasts, show, dismiss };
}

export function MediaToast(props: {
  toasts: ToastItem[];
  lang: "ar" | "en";
  onDismiss: (id: number) => void;
}) {
  const [, setTick] = useState(0);
  const hasUndo = props.toasts.some((t) => t.undo);
  useEffect(() => {
    if (!hasUndo) return;
    const timer = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, [hasUndo]);
  if (!props.toasts.length) return null;
  const ar = props.lang === "ar";
  return (
    <div className={styles.toastStack} dir={ar ? "rtl" : "ltr"}>
      {props.toasts.map((toast) => {
        const remaining = Math.max(
          0, Math.ceil((toast.expiresAt - Date.now()) / 1000));
        return (
          <div key={toast.id}
            className={styles.toast}
            data-kind={toast.kind}
            role={toast.kind === "error" ? "alert" : "status"}
            aria-live="polite">
            <span>{toast.text}</span>
            {toast.undo && (
              <button type="button" className={styles.toastUndo}
                onClick={() => {
                  toast.undo?.();
                  props.onDismiss(toast.id);
                }}>
                {ar ? `تراجع (${remaining})` : `Undo (${remaining})`}
              </button>
            )}
            <button type="button" className={styles.toastClose}
              aria-label={ar ? "إغلاق" : "Close"}
              onClick={() => props.onDismiss(toast.id)}>
              <X size={16} aria-hidden />
            </button>
          </div>
        );
      })}
    </div>
  );
}

// --- sticky consent bar -------------------------------------------------------
export function ConsentBar(props: {
  lang: "ar" | "en";
  consent: boolean;
  canEdit: boolean;
  onChange: (value: boolean) => void;
}): ReactNode {
  const ar = props.lang === "ar";
  return (
    <label className={styles.consentBar} data-consented={props.consent}>
      <input type="checkbox" checked={props.consent}
        disabled={!props.canEdit}
        onChange={(e) => props.onChange(e.target.checked)} />
      <span>
        {props.consent
          ? (ar
            ? "حق النشر مؤكد لهذه الجلسة — الرفع مفعّل في كل أقسام الصور والفيديو."
            : "Publishing rights confirmed for this session — uploads are enabled everywhere.")
          : (ar
            ? "أؤكد أن لدي حق نشر الصور والفيديو التي أرفعها، بما فيها موافقة الأشخاص الظاهرين. بدون هذا التأكيد لن يبدأ أي رفع — وسيُطلب منك عند أول محاولة رفع."
            : "I confirm I have the right to publish what I upload, including consent of anyone shown. Without this, uploads will not start — you will be asked at your first upload attempt.")}
      </span>
    </label>
  );
}
