"use client";

// Team access: current members (roles + deactivation) and invitations.
//
// Contracts (built in parallel, do not redefine here):
// - RPC list_salon_members(p_salon_id)
// - RPC set_member_role(p_salon_id, p_member_id, p_role, p_barber_id)
// - RPC set_member_active(p_salon_id, p_member_id, p_is_active)
// - RPC create_salon_invitation(p_salon_id, p_email, p_role, p_barber_id)
//     -> { invitation_id, token, expires_at }
// - RPC list_salon_invitations(p_salon_id)
// - RPC revoke_salon_invitation(p_salon_id, p_invitation_id)
//
// There is no invitation email: creating an invitation returns a link the
// owner copies and sends themselves (/invite#token). The UI says exactly
// that and never claims an email was sent. Before the batch-2 migration the
// RPCs may not exist; the panel then shows an activation message instead of
// crashing or pretending.

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Copy, Link2, ShieldCheck, UserPlus } from "lucide-react";

type Lang = "ar" | "en";
export type InviteRole = "manager" | "receptionist" | "specialist";
export type TeamProfile = {
  id: string;
  display_name: string;
  display_name_en: string | null;
  is_active: boolean;
};

type Member = {
  id: string;
  email: string | null;
  displayName: string | null;
  role: string;
  barberId: string | null;
  isActive: boolean;
  isSelf: boolean;
};

type Invitation = {
  id: string;
  email: string | null;
  role: string;
  barberId: string | null;
  expiresAt: string | null;
  status: string | null;
};

const copy = {
  ar: {
    title: "الأدوار والدعوات",
    intro:
      "الأدوار تحدد ما يراه كل عضو في الاستوديو. الدعوة تنشئ رابطاً تنسخه وترسله بنفسك — لا نرسل بريداً نيابة عنك.",
    unavailable:
      "إدارة الأدوار والدعوات غير مفعّلة بعد — فعّل الدفعة 2 (تحديث قاعدة البيانات) ثم أعد تحميل الصفحة.",
    members: "الأعضاء الحاليون",
    membersEmpty: "لا أعضاء بعد غيرك. ادعُ أول عضو من النموذج بالأسفل.",
    invitations: "الدعوات المعلقة",
    invitationsEmpty: "لا دعوات معلقة الآن. الدعوات التي تنشئها ستظهر هنا حتى تُقبل أو تنتهي.",
    invite: "دعوة عضو جديد",
    email: "البريد الإلكتروني للمدعو",
    linkedProfile: "ملف الفريق المرتبط",
    linkedProfileHint: "إلزامي لدور المختص/المختصة حتى يرى مواعيده فقط.",
    chooseProfile: "اختر ملفاً…",
    create: "إنشاء رابط الدعوة",
    creating: "جارٍ الإنشاء…",
    copyLink: "نسخ الرابط",
    copied: "تم النسخ ✓",
    copyFailed: "تعذر النسخ التلقائي — حدّد الرابط وانسخه يدوياً.",
    linkReady: "رابط الدعوة جاهز. انسخ الرابط وأرسله إلى المدعو بنفسك (واتساب أو بريد)؛ لم يُرسل أي بريد تلقائياً.",
    expires: "ينتهي في",
    revoke: "إلغاء الدعوة",
    revoked: "تم إلغاء الدعوة.",
    roleSaved: "تم تحديث الدور.",
    deactivated: "تم تعطيل العضو؛ لن يتمكن من دخول الاستوديو.",
    reactivated: "تمت إعادة تفعيل العضو.",
    deactivate: "تعطيل",
    reactivate: "إعادة تفعيل",
    active: "نشط",
    inactive: "معطّل",
    you: "أنت",
    role: "الدور",
    saveRole: "حفظ الدور",
    ownerOnly: "تغيير الأدوار وتعطيل الأعضاء للمالك فقط.",
    specialistNeedsProfile: "اختر ملف الفريق المرتبط قبل إنشاء دعوة مختص/مختصة.",
    invalidEmail: "أدخل بريداً إلكترونياً صحيحاً.",
    error: "تعذر إكمال العملية.",
    roles: {
      owner: { name: "المالك", desc: "كل الصلاحيات: النشر، الأدوار، الإيرادات، تغيير الرابط." },
      manager: { name: "مدير", desc: "يدير المحتوى والمواعيد ويرى الإيرادات والأداء." },
      receptionist: { name: "استقبال", desc: "يدير المواعيد والتأكيدات والدفع، دون تحرير المحتوى أو رؤية الإيرادات." },
      specialist: { name: "مختص/مختصة", desc: "يرى مواعيده المرتبطة بملفه فقط ويحدّث حالتها." },
    } as Record<string, { name: string; desc: string }>,
  },
  en: {
    title: "Roles & invitations",
    intro:
      "Roles decide what each member sees in the studio. An invitation creates a link you copy and send yourself — we do not email it for you.",
    unavailable:
      "Role and invitation management is not enabled yet — activate batch 2 (database update), then reload this page.",
    members: "Current members",
    membersEmpty: "No members besides you yet. Invite the first one with the form below.",
    invitations: "Pending invitations",
    invitationsEmpty: "No pending invitations. Invitations you create will appear here until accepted or expired.",
    invite: "Invite a new member",
    email: "Invitee email",
    linkedProfile: "Linked team profile",
    linkedProfileHint: "Required for the specialist role so they only see their own appointments.",
    chooseProfile: "Choose a profile…",
    create: "Create invitation link",
    creating: "Creating…",
    copyLink: "Copy link",
    copied: "Copied ✓",
    copyFailed: "Automatic copy failed — select the link and copy it manually.",
    linkReady: "Your invitation link is ready. Copy the link and send it to the invitee yourself (WhatsApp or email); no email was sent automatically.",
    expires: "Expires",
    revoke: "Revoke invitation",
    revoked: "Invitation revoked.",
    roleSaved: "Role updated.",
    deactivated: "Member deactivated; they can no longer enter the studio.",
    reactivated: "Member reactivated.",
    deactivate: "Deactivate",
    reactivate: "Reactivate",
    active: "Active",
    inactive: "Deactivated",
    you: "You",
    role: "Role",
    saveRole: "Save role",
    ownerOnly: "Changing roles and deactivating members is owner-only.",
    specialistNeedsProfile: "Choose the linked team profile before inviting a specialist.",
    invalidEmail: "Enter a valid email address.",
    error: "Could not complete the operation.",
    roles: {
      owner: { name: "Owner", desc: "Everything: publishing, roles, revenue, slug changes." },
      manager: { name: "Manager", desc: "Manages content and appointments and sees revenue and performance." },
      receptionist: { name: "Receptionist", desc: "Manages appointments, confirmations and payments; no content editing or revenue." },
      specialist: { name: "Specialist", desc: "Sees only appointments linked to their profile and updates their status." },
    } as Record<string, { name: string; desc: string }>,
  },
} as const;

const INVITE_ROLES: InviteRole[] = ["manager", "receptionist", "specialist"];

function isMissingBackend(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const message = error.message || "";
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    /does not exist|schema cache|Could not find the function/i.test(message)
  );
}

function rows(data: unknown): Record<string, unknown>[] {
  if (Array.isArray(data)) return data as Record<string, unknown>[];
  if (data && typeof data === "object") return [data as Record<string, unknown>];
  return [];
}

function str(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

export default function TeamAccess({
  db,
  salonId,
  lang,
  myRole,
  myEmail,
  profiles,
}: {
  db: SupabaseClient;
  salonId: string;
  lang: Lang;
  myRole: string;
  myEmail: string;
  profiles: TeamProfile[];
}) {
  const t = copy[lang];
  const isOwner = myRole === "owner";
  const [members, setMembers] = useState<Member[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [available, setAvailable] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [inviteRole, setInviteRole] = useState<InviteRole>("receptionist");
  const [inviteLink, setInviteLink] = useState("");
  const [inviteExpires, setInviteExpires] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [roleDrafts, setRoleDrafts] = useState<Record<string, string>>({});
  const [profileDrafts, setProfileDrafts] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    const [memberResult, invitationResult] = await Promise.all([
      db.rpc("list_salon_members", { p_salon_id: salonId }),
      db.rpc("list_salon_invitations", { p_salon_id: salonId }),
    ]);
    if (isMissingBackend(memberResult.error) && isMissingBackend(invitationResult.error)) {
      setAvailable(false);
      return;
    }
    // Fault-isolated: one failing RPC must not empty the other list.
    const failures = [memberResult.error, invitationResult.error].filter(Boolean);
    if (failures.length) setNotice(failures.map((e) => e?.message || t.error).join(" · "));
    setAvailable(true);
    if (!memberResult.error) setMembers(
      rows(memberResult.data)
        .map((row) => {
          const email = str(row.email);
          return {
            id: str(row.member_id) || str(row.id) || "",
            email,
            displayName: str(row.display_name) || str(row.name),
            role: str(row.role) || "specialist",
            barberId: str(row.barber_id),
            isActive: row.is_active !== false,
            isSelf: Boolean(email && myEmail && email.toLowerCase() === myEmail.toLowerCase()),
          };
        })
        .filter((m) => m.id),
    );
    if (!invitationResult.error) setInvitations(
      rows(invitationResult.data)
        .map((row) => ({
          id: str(row.invitation_id) || str(row.id) || "",
          email: str(row.email),
          role: str(row.role) || "specialist",
          barberId: str(row.barber_id),
          expiresAt: str(row.expires_at),
          status: str(row.status),
        }))
        .filter((i) => i.id && (!i.status || i.status === "pending")),
    );
  }, [db, salonId, myEmail]);

  useEffect(() => {
    setMembers([]);
    setInvitations([]);
    setNotice("");
    setInviteLink("");
    load().catch((error: { message?: string }) => setNotice(error?.message || t.error));
    // t.error is stable per lang; reload only when the salon/db changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  async function run(action: () => Promise<string>) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      const message = await action();
      await load();
      if (message) setNotice(message);
    } catch (error) {
      const e = error as { code?: string; message?: string };
      if (isMissingBackend(e)) {
        setAvailable(false);
        setNotice(t.unavailable);
      } else {
        setNotice(e?.message || t.error);
      }
    } finally {
      setBusy(false);
    }
  }

  async function createInvitation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const email = String(data.get("email") || "").trim().toLowerCase();
    const barberId = String(data.get("barber_id") || "") || null;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setNotice(t.invalidEmail);
      return;
    }
    if (inviteRole === "specialist" && !barberId) {
      setNotice(t.specialistNeedsProfile);
      return;
    }
    setCopied(false);
    await run(async () => {
      const { data: result, error } = await db.rpc("create_salon_invitation", {
        p_salon_id: salonId,
        p_email: email,
        p_role: inviteRole,
        p_barber_id: inviteRole === "specialist" ? barberId : null,
      });
      if (error) throw error;
      const row = rows(result)[0] || {};
      const token = str(row.token);
      if (!token) throw new Error(t.error);
      setInviteLink(`${window.location.origin}/invite#${token}`);
      setInviteExpires(str(row.expires_at));
      form.reset();
      return t.linkReady;
    });
  }

  async function copyInviteLink() {
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopied(true);
    } catch {
      setCopied(false);
      setNotice(t.copyFailed);
    }
  }

  const profileName = (id: string | null) => {
    const profile = profiles.find((p) => p.id === id);
    if (!profile) return null;
    return lang === "ar" ? profile.display_name : profile.display_name_en || profile.display_name;
  };

  const formatExpiry = (value: string | null) =>
    value
      ? new Intl.DateTimeFormat(lang === "ar" ? "ar-SA" : "en-GB", {
          dateStyle: "medium",
          timeStyle: "short",
        }).format(new Date(value))
      : null;

  return (
    <section className="owner-panel owner-team-access" aria-label={t.title}>
      <div className="owner-section-head">
        <ShieldCheck size={18} aria-hidden="true" />
        <h2>{t.title}</h2>
      </div>
      <p className="owner-section-intro">{t.intro}</p>
      {!available && (
        <p className="owner-notice" role="status">
          {t.unavailable}
        </p>
      )}
      {available && !isOwner && <p className="owner-readonly-reason">{t.ownerOnly}</p>}

      <h3 className="owner-subhead" id="owner-focus-members">{t.members}</h3>
      {members.length ? (
        <div className="owner-data-list">
          {members.map((member) => {
            const draftRole = roleDrafts[member.id] || member.role;
            const draftProfile = profileDrafts[member.id] ?? member.barberId ?? "";
            const roleChanged =
              draftRole !== member.role ||
              (draftRole === "specialist" && draftProfile !== (member.barberId || ""));
            return (
              <article className="owner-data-row owner-member-row" key={member.id}>
                <div className="owner-row-copy">
                  <strong>
                    {member.displayName || member.email || member.id}
                    {member.isSelf && <span className="owner-badge"> {t.you}</span>}
                  </strong>
                  <small>
                    {member.email || "—"} · {t.roles[member.role]?.name || member.role}
                    {member.barberId && profileName(member.barberId)
                      ? ` · ${profileName(member.barberId)}`
                      : ""}{" "}
                    · {member.isActive ? t.active : t.inactive}
                  </small>
                </div>
                {isOwner && member.role !== "owner" && (
                  <div className="owner-member-actions">
                    <label className="owner-member-role">
                      {t.role}
                      <select
                        value={draftRole}
                        disabled={busy || !available}
                        onChange={(e) =>
                          setRoleDrafts((drafts) => ({ ...drafts, [member.id]: e.target.value }))
                        }
                      >
                        {INVITE_ROLES.map((role) => (
                          <option key={role} value={role}>
                            {t.roles[role].name}
                          </option>
                        ))}
                      </select>
                    </label>
                    {draftRole === "specialist" && (
                      <label className="owner-member-role">
                        {t.linkedProfile}
                        <select
                          value={draftProfile}
                          disabled={busy || !available}
                          onChange={(e) =>
                            setProfileDrafts((drafts) => ({
                              ...drafts,
                              [member.id]: e.target.value,
                            }))
                          }
                        >
                          <option value="">{t.chooseProfile}</option>
                          {profiles.map((profile) => (
                            <option key={profile.id} value={profile.id}>
                              {profileName(profile.id)}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <button
                      type="button"
                      className="owner-small-primary"
                      disabled={
                        busy || !available || !roleChanged ||
                        (draftRole === "specialist" && !draftProfile)
                      }
                      onClick={() =>
                        void run(async () => {
                          const { error } = await db.rpc("set_member_role", {
                            p_salon_id: salonId,
                            p_member_id: member.id,
                            p_role: draftRole,
                            p_barber_id: draftRole === "specialist" ? draftProfile : null,
                          });
                          if (error) throw error;
                          return t.roleSaved;
                        })
                      }
                    >
                      {t.saveRole}
                    </button>
                    <button
                      type="button"
                      className={member.isActive ? "owner-small-danger" : "owner-small-primary"}
                      disabled={busy || !available}
                      onClick={() =>
                        void run(async () => {
                          const { error } = await db.rpc("set_member_active", {
                            p_salon_id: salonId,
                            p_member_id: member.id,
                            p_is_active: !member.isActive,
                          });
                          if (error) throw error;
                          return member.isActive ? t.deactivated : t.reactivated;
                        })
                      }
                    >
                      {member.isActive ? t.deactivate : t.reactivate}
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      ) : (
        available && <p className="owner-empty">{t.membersEmpty}</p>
      )}

      <h3 className="owner-subhead" id="owner-focus-invitations">{t.invitations}</h3>
      {invitations.length ? (
        <div className="owner-data-list">
          {invitations.map((invitation) => (
            <article className="owner-data-row owner-invitation-row" key={invitation.id}>
              <div className="owner-row-copy">
                <strong>{invitation.email || "—"}</strong>
                <small>
                  {t.roles[invitation.role]?.name || invitation.role}
                  {invitation.barberId && profileName(invitation.barberId)
                    ? ` · ${profileName(invitation.barberId)}`
                    : ""}
                  {formatExpiry(invitation.expiresAt)
                    ? ` · ${t.expires} ${formatExpiry(invitation.expiresAt)}`
                    : ""}
                </small>
              </div>
              {isOwner && (
                <button
                  type="button"
                  className="owner-small-danger"
                  disabled={busy || !available}
                  onClick={() =>
                    void run(async () => {
                      const { error } = await db.rpc("revoke_salon_invitation", {
                        p_salon_id: salonId,
                        p_invitation_id: invitation.id,
                      });
                      if (error) throw error;
                      return t.revoked;
                    })
                  }
                >
                  {t.revoke}
                </button>
              )}
            </article>
          ))}
        </div>
      ) : (
        available && <p className="owner-empty">{t.invitationsEmpty}</p>
      )}

      {isOwner && (
        <>
          <h3 className="owner-subhead">
            <UserPlus size={16} aria-hidden="true" /> {t.invite}
          </h3>
          <form className="owner-invite-form" onSubmit={createInvitation}>
            <label>
              {t.email}
              <input
                name="email"
                type="email"
                required
                dir="ltr"
                autoComplete="email"
                disabled={busy || !available}
                placeholder="name@example.com"
              />
            </label>
            <div className="owner-role-cards" role="radiogroup" aria-label={t.role}>
              {INVITE_ROLES.map((role) => (
                <button
                  key={role}
                  type="button"
                  role="radio"
                  aria-checked={inviteRole === role}
                  className={
                    inviteRole === role ? "owner-role-card is-selected" : "owner-role-card"
                  }
                  disabled={busy || !available}
                  onClick={() => setInviteRole(role)}
                >
                  <strong>{t.roles[role].name}</strong>
                  <small>{t.roles[role].desc}</small>
                </button>
              ))}
            </div>
            {inviteRole === "specialist" && (
              <label>
                {t.linkedProfile}
                <select name="barber_id" required disabled={busy || !available} defaultValue="">
                  <option value="" disabled>
                    {t.chooseProfile}
                  </option>
                  {profiles.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profileName(profile.id)}
                      {!profile.is_active ? ` · ${t.inactive}` : ""}
                    </option>
                  ))}
                </select>
                <small className="owner-field-hint">{t.linkedProfileHint}</small>
              </label>
            )}
            <button type="submit" className="owner-primary" disabled={busy || !available}>
              <Link2 size={16} aria-hidden="true" />
              {busy ? t.creating : t.create}
            </button>
          </form>
          {inviteLink && (
            <div className="owner-invite-link" role="status">
              <p>{t.linkReady}</p>
              <div className="owner-invite-link-row">
                <input readOnly dir="ltr" value={inviteLink} onFocus={(e) => e.target.select()} />
                <button type="button" className="owner-small-primary" onClick={() => void copyInviteLink()}>
                  <Copy size={14} aria-hidden="true" />
                  {copied ? t.copied : t.copyLink}
                </button>
              </div>
              {formatExpiry(inviteExpires) && (
                <small>
                  {t.expires} {formatExpiry(inviteExpires)}
                </small>
              )}
            </div>
          )}
        </>
      )}
      {notice && (
        <p className="owner-notice" role="status">
          {notice}
        </p>
      )}
    </section>
  );
}
