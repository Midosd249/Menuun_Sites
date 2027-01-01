"use client";

// «اطلب مساعدة Menuun» — fixed button in the salon owner's studio.
// Grants the Menuun team a temporary, revocable support permit under
// their OWN identity (never the owner's credentials): view or edit,
// 24h (default) or 7 days, instant revoke, audit the owner can see.
// In support mode (admin visiting) it renders the support banner.

import { useCallback, useEffect, useState } from "react";
import { LifeBuoy, ShieldCheck, X } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

type Grant = {
  id: string; level: string; topic: string;
  expires_at: string; entered_at: string | null; created_at: string;
} | null;

export default function SupportButton({
  salonId, ar, isOwner, supportMode,
}: {
  salonId: string; ar: boolean; isOwner: boolean; supportMode?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [grant, setGrant] = useState<Grant>(null);
  const [audit, setAudit] = useState<{ action: string; created_at: string; detail_keys?: string[] }[]>([]);
  const [level, setLevel] = useState("edit");
  const [hours, setHours] = useState(24);
  const [topic, setTopic] = useState("setup");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    try {
      const { data, error } = await createSupabaseBrowserClient()
        .rpc("my_support_status", { p_salon_id: salonId });
      if (error) return;
      const d = data as { grant: Grant; audit: typeof audit };
      setGrant(d.grant || null);
      setAudit(d.audit || []);
    } catch { /* backend not migrated yet: button stays, sheet explains */ }
  }, [salonId]);

  useEffect(() => { void load(); }, [load]);

  async function request() {
    setBusy(true); setNote("");
    try {
      const { error } = await createSupabaseBrowserClient().rpc("request_support", {
        p_salon_id: salonId, p_level: level, p_hours: hours,
        p_topic: topic, p_message: message.trim() || null,
      });
      if (error) throw error;
      fetch("/api/admin/dispatch", { method: "POST" }).catch(() => {});
      setNote(ar
        ? "أُرسل طلبك إلى فريق Menuun مع تصريح مؤقت. تستطيع إلغاءه في أي لحظة من هنا."
        : "Request sent with a temporary permit. You can revoke it here anytime.");
      await load();
    } catch {
      setNote(ar ? "تعذر إرسال الطلب. أعد المحاولة." : "Could not send. Retry.");
    } finally { setBusy(false); }
  }

  async function revoke() {
    if (!grant) return;
    setBusy(true);
    try {
      const { error } = await createSupabaseBrowserClient()
        .rpc("revoke_support", { p_grant_id: grant.id });
      if (error) throw error;
      setNote(ar ? "أُلغي تصريح الدعم فوراً." : "Support permit revoked.");
      await load();
    } catch {
      setNote(ar ? "تعذر الإلغاء." : "Could not revoke.");
    } finally { setBusy(false); }
  }

  if (supportMode) {
    return (
      <div role="status" style={{
        background: "#7d4a12", color: "#fff", padding: "10px 16px",
        borderRadius: 12, margin: "0 0 14px", fontSize: 13, lineHeight: 1.8,
        display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap",
      }}>
        <ShieldCheck size={17} aria-hidden="true" />
        <strong>{ar ? "وضع دعم Menuun" : "Menuun support mode"}</strong>
        <span>
          {grant
            ? (ar
              ? `${grant.level === "edit" ? "تعديل" : "مشاهدة فقط"} · ينتهي ${new Date(grant.expires_at).toLocaleString("ar-SA")} · كل تعديل مسجل ويراه المالك · جوالات العملاء مقنّعة`
              : `${grant.level} · expires ${new Date(grant.expires_at).toLocaleString("en-GB")} · audited · client phones masked`)
            : (ar ? "تصريح الدعم غير فعّال" : "Support permit inactive")}
        </span>
      </div>
    );
  }

  if (!isOwner) return null;

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} style={{
        position: "fixed", insetInlineEnd: 16, bottom: 84, zIndex: 60,
        display: "inline-flex", alignItems: "center", gap: 7,
        minHeight: 48, padding: "0 16px", borderRadius: 99, border: 0,
        background: grant ? "#7d4a12" : "#315d42", color: "#fff",
        font: "inherit", fontSize: 13, fontWeight: 700, cursor: "pointer",
        boxShadow: "0 8px 24px rgba(0,0,0,.25)",
      }}>
        <LifeBuoy size={17} aria-hidden="true" />
        {grant
          ? (ar ? "دعم Menuun مفعّل" : "Menuun support active")
          : (ar ? "اطلب مساعدة Menuun" : "Ask Menuun for help")}
      </button>

      {open && (
        <div role="dialog" aria-modal="true"
          aria-label={ar ? "طلب مساعدة Menuun" : "Ask Menuun for help"}
          style={{
            position: "fixed", inset: 0, zIndex: 80, background: "rgba(10,15,10,.55)",
            display: "grid", placeItems: "end center", padding: 12,
          }}
          onClick={() => setOpen(false)}>
          <div onClick={(e) => e.stopPropagation()} style={{
            background: "#fff", color: "#20221c", borderRadius: 18,
            padding: 20, width: "min(520px,100%)", maxHeight: "88vh", overflowY: "auto",
          }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h2 style={{ margin: 0, fontSize: 18 }}>
                {ar ? "اطلب مساعدة Menuun" : "Ask Menuun for help"}
              </h2>
              <button type="button" onClick={() => setOpen(false)}
                aria-label={ar ? "إغلاق" : "Close"}
                style={{ border: 0, background: "none", cursor: "pointer", minWidth: 44, minHeight: 44 }}>
                <X size={20} aria-hidden="true" />
              </button>
            </div>
            <p style={{ fontSize: 13, lineHeight: 1.9, color: "#59645a" }}>
              {ar
                ? "بضغطة واحدة تمنح فريق Menuun تصريحاً مؤقتاً للدخول إلى صالونك بهويتهم هم — لا نطلب كلمة مرورك أبداً. تستطيع الإلغاء في أي لحظة، وكل تعديل مسجل وتراه هنا، وأرقام جوالات عملائك مقنّعة."
                : "One tap grants the Menuun team a temporary permit under their own identity — we never ask for your password. Revoke anytime; every change is audited here; client phones are masked."}
            </p>

            {grant ? (
              <div>
                <p style={{ fontSize: 13, lineHeight: 1.9 }}>
                  <strong>{ar ? "التصريح الفعّال:" : "Active permit:"}</strong>{" "}
                  {grant.level === "edit" ? (ar ? "تعديل" : "edit") : (ar ? "مشاهدة فقط" : "view only")}
                  {" · "}{ar ? "ينتهي" : "expires"}{" "}
                  {new Date(grant.expires_at).toLocaleString(ar ? "ar-SA" : "en-GB")}
                  {grant.entered_at
                    ? (ar ? " · دخل الفريق فعلاً" : " · team has entered")
                    : (ar ? " · لم يدخل الفريق بعد" : " · team has not entered yet")}
                </p>
                <button type="button" disabled={busy} onClick={() => void revoke()} style={{
                  minHeight: 48, padding: "0 18px", borderRadius: 10, cursor: "pointer",
                  border: "1px solid #e8c4ba", background: "#fff5f2", color: "#8f3a2a",
                  font: "inherit", fontWeight: 700,
                }}>
                  {ar ? "إلغاء التصريح فوراً" : "Revoke permit now"}
                </button>
                {audit.length > 0 && (
                  <>
                    <h3 style={{ fontSize: 14 }}>{ar ? "سجل الدعم" : "Support log"}</h3>
                    <ul style={{ fontSize: 12, lineHeight: 2, paddingInlineStart: 18 }}>
                      {audit.slice(0, 10).map((a, i) => (
                        <li key={i}>{a.action}
                        {a.detail_keys?.length ? ` (${ar ? "تغيّر" : "changed"}: ${a.detail_keys.join("، ")})` : ""}
                        {" · "}{new Date(a.created_at).toLocaleString(ar ? "ar-SA" : "en-GB")}</li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            ) : (
              <div style={{ display: "grid", gap: 12 }}>
                <label style={{ display: "grid", gap: 6, fontSize: 12 }}>
                  {ar ? "ماذا تريد؟" : "What do you need?"}
                  <select value={topic} onChange={(e) => setTopic(e.target.value)}
                    style={{ minHeight: 48, borderRadius: 10, border: "1px solid #dfe4da", padding: "0 10px", font: "inherit" }}>
                    <option value="setup">{ar ? "إعداد صالوني" : "Set up my salon"}</option>
                    <option value="fix">{ar ? "إصلاح مشكلة" : "Fix a problem"}</option>
                    <option value="training">{ar ? "تدريب/شرح" : "Training"}</option>
                    <option value="other">{ar ? "أخرى" : "Other"}</option>
                  </select>
                </label>
                <label style={{ display: "grid", gap: 6, fontSize: 12 }}>
                  {ar ? "مستوى الوصول" : "Access level"}
                  <select value={level} onChange={(e) => setLevel(e.target.value)}
                    style={{ minHeight: 48, borderRadius: 10, border: "1px solid #dfe4da", padding: "0 10px", font: "inherit" }}>
                    <option value="edit">{ar ? "تعديل (يصلح ويكمل عني)" : "Edit (fix/complete for me)"}</option>
                    <option value="view">{ar ? "مشاهدة فقط" : "View only"}</option>
                  </select>
                </label>
                <label style={{ display: "grid", gap: 6, fontSize: 12 }}>
                  {ar ? "المدة" : "Duration"}
                  <select value={hours} onChange={(e) => setHours(Number(e.target.value))}
                    style={{ minHeight: 48, borderRadius: 10, border: "1px solid #dfe4da", padding: "0 10px", font: "inherit" }}>
                    <option value={24}>{ar ? "24 ساعة" : "24 hours"}</option>
                    <option value={48}>{ar ? "48 ساعة" : "48 hours"}</option>
                    <option value={168}>{ar ? "7 أيام" : "7 days"}</option>
                  </select>
                </label>
                <label style={{ display: "grid", gap: 6, fontSize: 12 }}>
                  {ar ? "رسالتك (اختياري)" : "Message (optional)"}
                  <textarea value={message} onChange={(e) => setMessage(e.target.value)}
                    rows={3} maxLength={1000}
                    style={{ borderRadius: 10, border: "1px solid #dfe4da", padding: 10, font: "inherit" }} />
                </label>
                <button type="button" disabled={busy} onClick={() => void request()} style={{
                  minHeight: 52, borderRadius: 12, border: 0, cursor: "pointer",
                  background: "#315d42", color: "#fff", font: "inherit",
                  fontWeight: 800, fontSize: 15,
                }}>
                  {ar ? "أرسل الطلب وامنح التصريح المؤقت" : "Send request & grant permit"}
                </button>
              </div>
            )}
            {note && <p role="status" style={{ fontSize: 13, lineHeight: 1.9 }}>{note}</p>}
          </div>
        </div>
      )}
    </>
  );
}
