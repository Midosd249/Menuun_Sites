const statusCopy = {
  pending: { ar: "قيد الانتظار", en: "Pending" },
  confirmed: { ar: "مؤكد", en: "Confirmed" },
  completed: { ar: "مكتمل", en: "Completed" },
  cancelled: { ar: "ملغي", en: "Cancelled" },
  no_show: { ar: "لم يحضر", en: "No-show" },
  reschedule_requested: { ar: "طلب تغيير الموعد", en: "Reschedule requested" }
};

const roleCopy = {
  owner: { ar: "المالك", en: "Owner" },
  manager: { ar: "مدير", en: "Manager" },
  receptionist: { ar: "موظف استقبال", en: "Receptionist" },
  specialist: { ar: "مختص", en: "Specialist" }
};

// Payload values are rendered into notification copy, so only accept the
// shapes the database actually writes: known role codes, and slugs in the
// platform slug charset. Anything else falls back to copy without the value
// instead of echoing arbitrary stored text.
function roleLabel(value, ar) {
  return typeof value === "string" ? roleCopy[value]?.[ar ? "ar" : "en"] : undefined;
}

function slugLabel(value) {
  return typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,62}$/.test(value) ? value : undefined;
}


// Detail line for client-change notifications. Payload fields are
// server-written (normalize trigger + reschedule RPC); anything of an
// unexpected shape is dropped rather than echoed.
function cleanText(value, max = 120) {
  return typeof value === "string" && value.trim()
    ? value.trim().slice(0, max) : null;
}
function fmtWhen(value, ar, timezone) {
  const date = typeof value === "string" ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return null;
  try {
    return new Intl.DateTimeFormat(ar ? "ar-SA-u-ca-gregory" : "en-GB", {
      timeZone: typeof timezone === "string" && timezone ? timezone : "Asia/Riyadh",
      weekday: "short", day: "numeric", month: "short",
      hour: "numeric", minute: "2-digit",
    }).format(date);
  } catch { return null; }
}
function changeDetails(payload, ar) {
  const parts = [];
  const name = cleanText(payload.customer_name);
  const service = cleanText(ar ? payload.service_name_ar : payload.service_name_en)
    || cleanText(payload.service_name_ar);
  const label = cleanText(payload.participant_label, 60);
  const groupSize = Number.isInteger(payload.group_size) && payload.group_size > 1
    ? payload.group_size : null;
  if (name) parts.push(name);
  if (label) parts.push(label);
  if (service) parts.push(service);
  if (groupSize) parts.push(ar ? `حجز جماعي (${groupSize})` : `Group booking (${groupSize})`);
  return parts;
}

export function localizeNotification(row, locale) {
  const ar = locale === "ar";
  const payload = row?.payload && typeof row.payload === "object" ? row.payload : {};
  if (row?.kind === "appointment_created") {
    const details = changeDetails(payload, ar);
    const when = fmtWhen(payload.starts_at, ar, payload.timezone);
    if (when) details.push(when);
    const group = Number.isInteger(payload.group_size) && payload.group_size > 1;
    return {
      title: group ? (ar ? "حجز جماعي جديد" : "New group booking") : (ar ? "حجز جديد" : "New booking"),
      body: details.length
        ? details.join(" · ") + (ar ? " — بانتظار المراجعة." : " — awaiting review.")
        : ar ? "يوجد طلب حجز جديد بانتظار المراجعة." : "A new booking request is waiting for salon confirmation."
    };
  }
  if (row?.kind === "appointment_updated") {
    const status = statusCopy[payload.status]?.[ar ? "ar" : "en"];
    if (status) return { title: ar ? "تحديث الموعد" : "Appointment updated", body: ar ? "حالة الموعد: " + status + "." : "Appointment status: " + status + "." };
  }
  if (row?.kind === "appointment_client_cancelled") {
    const when = fmtWhen(payload.starts_at, ar, payload.timezone);
    const details = changeDetails(payload, ar);
    if (when) details.push((ar ? "كان: " : "Was: ") + when);
    return {
      title: ar ? "ألغى العميل موعده عبر الرابط" : "Client cancelled via manage link",
      body: details.length
        ? details.join(" · ") + (ar ? " — تحرر الوقت لعميل آخر." : " — the time is open again.")
        : ar
          ? "ألغى العميل الموعد بنفسه من رابط الإدارة، وتحرر الوقت لعميل آخر."
          : "The client cancelled the appointment themselves from the manage link; the time is open again."
    };
  }
  if (row?.kind === "appointment_client_rescheduled") {
    const oldWhen = fmtWhen(payload.old_starts_at, ar, payload.timezone);
    const newWhen = fmtWhen(payload.new_starts_at || payload.starts_at, ar, payload.timezone);
    const details = changeDetails(payload, ar);
    if (oldWhen && newWhen) {
      details.push(ar ? `${oldWhen} ← ${newWhen}` : `${oldWhen} → ${newWhen}`);
    } else if (newWhen) {
      details.push((ar ? "الوقت الجديد: " : "New time: ") + newWhen);
    }
    return {
      title: ar ? "غيّر العميل موعده عبر الرابط" : "Client rescheduled via manage link",
      body: details.length
        ? details.join(" · ")
        : ar
          ? "نقل العميل موعده بنفسه من رابط الإدارة إلى وقت جديد."
          : "The client moved their appointment themselves from the manage link to a new time."
    };
  }
  if (row?.kind === "team_invitation_accepted") {
    const role = roleLabel(payload.role, ar);
    return {
      title: ar ? "انضم عضو جديد إلى الفريق" : "New team member joined",
      body: role
        ? (ar ? "قبل عضو جديد دعوة الانضمام بدور: " + role + "." : "A new member accepted the invitation as: " + role + ".")
        : (ar ? "قبل عضو جديد دعوة الانضمام إلى الفريق." : "A new member accepted the team invitation.")
    };
  }
  if (row?.kind === "team_role_changed") {
    const oldRole = roleLabel(payload.old_role, ar);
    const newRole = roleLabel(payload.new_role, ar);
    return {
      title: ar ? "تغيّر دورك في الفريق" : "Your team role changed",
      body: newRole
        ? (ar
          ? "أصبح دورك: " + newRole + (oldRole ? " (كان: " + oldRole + ")" : "") + "."
          : "Your role is now: " + newRole + (oldRole ? " (was: " + oldRole + ")" : "") + ".")
        : (ar ? "غيّر المالك دورك في هذا الصالون." : "The owner changed your role in this salon.")
    };
  }
  if (row?.kind === "slug_changed") {
    const oldSlug = slugLabel(payload.old_slug);
    const newSlug = slugLabel(payload.new_slug);
    return {
      title: ar ? "تغيّر رابط الصالون" : "Salon link changed",
      body: newSlug
        ? (ar
          ? "الرابط الجديد: /s/" + newSlug + (oldSlug ? " (كان: /s/" + oldSlug + "، ويبقى الرابط القديم محوَّلاً إليه)" : "") + "."
          : "The new link is /s/" + newSlug + (oldSlug ? " (was /s/" + oldSlug + ", which keeps redirecting to it)" : "") + ".")
        : (ar ? "غيّر المالك رابط صفحة الصالون، والرابط القديم يبقى محوَّلاً إلى الجديد." : "The owner changed the salon page link; the old link keeps redirecting to the new one.")
    };
  }
  return { title: row?.title || (ar ? "إشعار" : "Notification"), body: row?.body || (ar ? "لديك إشعار جديد." : "You have a new notification.") };
}
