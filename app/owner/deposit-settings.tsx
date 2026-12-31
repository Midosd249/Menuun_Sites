"use client";

// Guarded manual deposit settings (readiness close). Default OFF.
// When on, public bookings are held awaiting a deposit transferred
// directly to the salon; the studio confirms/rejects with one tap
// from the appointment card, and the hold auto-cancels at the
// deadline. The platform never receives the money.

import { useCallback, useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Lang } from "./appointments-data";
import { requestSalonRevalidate } from "@/lib/revalidate-salon-client";

type Settings = {
  enabled: boolean; amount_sar: number; hold_hours: number;
  instructions: string;
};

const copy = {
  ar: {
    title: "عربون الحجز (اختياري)",
    hint: "عند التفعيل يُحجز موعد العميلة مؤقتاً بانتظار عربون تحوّله إلى صالونك مباشرة (لا إلى المنصة). تؤكد الاستلام أو ترفض بنقرة من بطاقة الموعد، وإن انتهت المهلة دون تأكيد يُلغى الحجز تلقائياً ويتحرر الوقت. الحجوزات اليدوية والهاتفية لا تتأثر.",
    enabled: "طلب عربون لحجوزات الموقع",
    amount: "قيمة العربون (ر.س)",
    hold: "مهلة التحويل (ساعات)",
    instructions: "تعليمات التحويل للعميلة (تظهر عند الحجز)",
    instructionsPlaceholder: "مثال: حوّلي إلى حسابنا في بنك … آيبان … ثم أرسلي الإشعار واتساب.",
    save: "حفظ إعدادات العربون", saving: "جارٍ الحفظ…", saved: "حُفظت إعدادات العربون.",
    loading: "جارٍ تحميل إعدادات العربون…",
    unavailable: "إعدادات العربون غير متاحة بعد — تُفعَّل مع تحديث قاعدة البيانات.",
    error: "تعذر حفظ إعدادات العربون. تحقق من القيم وحاول مجدداً.",
    readonly: "تعديل العربون للمالك والمدير فقط.",
  },
  en: {
    title: "Booking deposit (optional)",
    hint: "When on, a client's slot is held awaiting a deposit transferred directly to your salon (never to the platform). You confirm receipt or reject with one tap from the appointment card; if the deadline passes unconfirmed, the hold auto-cancels and the slot frees. Manual and phone bookings are unaffected.",
    enabled: "Require a deposit for website bookings",
    amount: "Deposit amount (SAR)",
    hold: "Transfer deadline (hours)",
    instructions: "Transfer instructions for the client (shown at booking)",
    instructionsPlaceholder: "e.g. Transfer to our account at … IBAN … then send the notice on WhatsApp.",
    save: "Save deposit settings", saving: "Saving…", saved: "Deposit settings saved.",
    loading: "Loading deposit settings…",
    unavailable: "Deposit settings are not available yet — they activate with the database update.",
    error: "Could not save deposit settings. Check the values and retry.",
    readonly: "Only the owner and manager can change the deposit.",
  },
} as const;

export function DepositSettings({ db, salonId, lang, canEdit }: {
  db: SupabaseClient; salonId: string; lang: Lang; canEdit: boolean;
}) {
  const t = copy[lang];
  const [settings, setSettings] = useState<Settings | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "unavailable">("loading");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const { data, error: rpcError } = await db.rpc(
      "get_salon_deposit_settings", { p_salon_id: salonId });
    if (rpcError || !data) { setState("unavailable"); return; }
    const row = data as Record<string, unknown>;
    setSettings({
      enabled: row.enabled === true,
      amount_sar: Number(row.amount_sar ?? 50),
      hold_hours: Number(row.hold_hours ?? 2),
      instructions: typeof row.instructions === "string" ? row.instructions : "",
    });
    setState("ready");
  }, [db, salonId]);

  useEffect(() => { void load(); }, [load]);

  async function save() {
    if (!settings || busy) return;
    setBusy(true); setError(""); setNotice("");
    const { data, error: rpcError } = await db.rpc(
      "update_salon_deposit_settings", {
        p_salon_id: salonId,
        p_enabled: settings.enabled,
        p_amount_sar: settings.amount_sar,
        p_hold_hours: settings.hold_hours,
        p_instructions: settings.instructions,
      });
    setBusy(false);
    if (rpcError || !data) { setError(t.error); return; }
    // Deposit shows on the public booking form (volatile cache).
    requestSalonRevalidate({ salonId });
    setNotice(t.saved);
    void load();
  }

  return (
    <section className="owner-panel" aria-label={t.title}>
      <h2>{t.title}</h2>
      <p className="appt-hint">{t.hint}</p>
      {state === "loading" && <p role="status">{t.loading}</p>}
      {state === "unavailable" && <p role="status">{t.unavailable}</p>}
      {state === "ready" && settings && (
        <div className="owner-form-grid">
          <label>
            <span>
              <input
                type="checkbox"
                checked={settings.enabled}
                disabled={!canEdit}
                onChange={(e) => setSettings({ ...settings, enabled: e.target.checked })}
              />{" "}{t.enabled}
            </span>
          </label>
          <label>{t.amount}
            <input
              type="number" min={1} max={100000} step="0.01"
              value={settings.amount_sar} disabled={!canEdit}
              onChange={(e) => setSettings({ ...settings, amount_sar: Number(e.target.value) })}
            />
          </label>
          <label>{t.hold}
            <input
              type="number" min={1} max={72} step={1}
              value={settings.hold_hours} disabled={!canEdit}
              onChange={(e) => setSettings({ ...settings, hold_hours: Number(e.target.value) })}
            />
          </label>
          <label>{t.instructions}
            <textarea
              rows={3} maxLength={1000}
              value={settings.instructions} disabled={!canEdit}
              placeholder={t.instructionsPlaceholder}
              onChange={(e) => setSettings({ ...settings, instructions: e.target.value })}
            />
          </label>
          {!canEdit && <p className="appt-hint">{t.readonly}</p>}
          {error && <p role="alert">{error}</p>}
          {notice && <p role="status">{notice}</p>}
          <button
            type="button" className="owner-primary"
            disabled={!canEdit || busy} onClick={() => void save()}
          >
            {busy ? t.saving : t.save}
          </button>
        </div>
      )}
    </section>
  );
}
