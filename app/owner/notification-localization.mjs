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

export function localizeNotification(row, locale) {
  const ar = locale === "ar";
  const payload = row?.payload && typeof row.payload === "object" ? row.payload : {};
  if (row?.kind === "appointment_created") {
    return { title: ar ? "حجز جديد" : "New booking", body: ar ? "يوجد طلب حجز جديد بانتظار المراجعة." : "A new booking request is waiting for salon confirmation." };
  }
  if (row?.kind === "appointment_updated") {
    const status = statusCopy[payload.status]?.[ar ? "ar" : "en"];
    if (status) return { title: ar ? "تحديث الموعد" : "Appointment updated", body: ar ? "حالة الموعد: " + status + "." : "Appointment status: " + status + "." };
  }
  if (row?.kind === "appointment_client_cancelled") {
    return {
      title: ar ? "ألغى العميل موعده عبر الرابط" : "Client cancelled via manage link",
      body: ar
        ? "ألغى العميل الموعد بنفسه من رابط الإدارة، وتحرر الوقت لعميل آخر."
        : "The client cancelled the appointment themselves from the manage link; the time is open again."
    };
  }
  if (row?.kind === "appointment_client_rescheduled") {
    return {
      title: ar ? "غيّر العميل موعده عبر الرابط" : "Client rescheduled via manage link",
      body: ar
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
