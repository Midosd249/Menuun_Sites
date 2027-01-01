// Queue / waiting-room display (TV board) contracts shared by the
// studio panel, the public display page and the client manage page.
//
// Mirror, never the boundary: the queue migration
// (supabase/migrations/20270112090000_queue_display.sql) enforces the
// token hashing/revocation, role checks and — critically — the
// privacy projection in the database. The anonymous display RPC only
// ever returns a short code and, if the salon opted in, a FIRST name.
// It never returns a phone number, a full name, a price or a note.
// Everything here is pure so ordering / wait estimates / the privacy
// whitelist can be unit-tested without a database, and so the TV page
// can re-whitelist whatever it received (defense in depth: even if a
// future server payload regressed, the screen still cannot render a
// phone or a full name because those fields never survive
// sanitizeQueueDisplayPayload).
//
// RPC contract (public schema, jsonb returns):
//   Studio (authenticated, role-checked in the database):
//     get_queue_display_status(p_salon_id)
//       owner/manager/receptionist -> { ok, has_token, is_active,
//         created_at, rotated_at, revoked_at, last_seen_at,
//         settings:{ display_mode, show_service, show_specialist,
//                    sound_default } }   (never the token or its hash)
//     rotate_queue_display_token(p_salon_id)
//       owner/manager -> { ok, display_token, settings }
//       Plaintext returned exactly once; the old link dies immediately.
//     revoke_queue_display_token(p_salon_id)
//       owner/manager -> { ok, revoked_at }  (screen stops at once)
//     update_queue_display_settings(p_salon_id, p_display_mode,
//       p_show_service, p_show_specialist, p_sound_default)
//       owner/manager -> { ok, settings }
//     get_queue_board(p_salon_id)
//       owner/manager/receptionist (specialist: own lane only)
//       -> { ok, generated_at, timezone, entries:[studio entries] }
//       Studio entries MAY carry the full customer name (staff screen,
//       same data as the appointments tab) but never need the phone.
//     set_queue_state(p_salon_id, p_appointment_id, p_action)
//       p_action: 'arrived' | 'called' | 'serving' | 'waiting' | 'reset'
//       Applies to the whole group when the appointment is a group
//       child. -> { ok, entry }
//     call_next_in_queue(p_salon_id, p_barber_id?)
//       -> { ok, called: entry|null, reason?: 'QUEUE_EMPTY' }
//       With a barber: re-announces that lane's already-called entry
//       (fresh called_at, so the TV flashes/chimes again) or promotes
//       the lane's earliest arrived entry. Without: promotes the
//       earliest arrived entry overall.
//   Public, no account, display token is the only credential:
//     get_queue_display(p_token)
//       -> { ok:true, generated_at, salon:{...identity only},
//            settings, lanes:[{ barber_id, barber_name,
//            barber_name_en, entries:[display entries] }] }
//          or { ok:false, error:'QUEUE_DISPLAY_INVALID' } for a
//          wrong / revoked token or inactive salon (indistinguishable),
//          or { ok:false, error:'QUEUE_DISPLAY_RATE_LIMITED' }.
//   Client (existing batch-4 manage token, no new credential):
//     get_managed_queue_position(p_token)
//       -> { ok:true, state, position_ahead, estimated_wait_minutes,
//            estimated_start_at, starts_at, code, party_size,
//            specialist_names } or the manage-link error shape.
//       Contains nothing about any other client.
//
// Queue states (derived, never stored as a status — the appointment
// lifecycle pending/confirmed/completed/... is untouched):
//   serving  serving_started_at set          «الآن يُخدم»
//   called   called_at set, not serving      «التالي — يُنادى الآن»
//   waiting  arrived_at set, not called      «وصل وينتظر»
//   upcoming none of the stamps              «قادم»
// Only confirmed / reschedule_requested appointments reach the TV;
// pending requests appear on the studio board flagged, and cannot be
// marked arrived until confirmed (QUEUE_REQUIRES_CONFIRMED).

import { isSafeManageOrigin } from "./manage-link.mjs";

export const QUEUE_STATES = ["serving", "called", "waiting", "upcoming"];
export const QUEUE_ACTIONS = ["arrived", "called", "serving", "waiting", "reset"];

// What the TV may show for a person. 'code' is the default and the
// safest: a short code the client already knows from their booking
// confirmation. There is deliberately NO 'full_name' mode.
export const DISPLAY_MODES = ["code", "first_name", "code_first_name"];
export const DEFAULT_QUEUE_SETTINGS = Object.freeze({
  display_mode: "code",
  show_service: true,
  show_specialist: true,
  sound_default: false,
});

// Same shape as the batch-4 manage token: 32 random bytes, base64url.
export const QUEUE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export function isQueueTokenShape(token) {
  return typeof token === "string" && QUEUE_TOKEN_PATTERN.test(token);
}

// https://salon.menuun.com/queue/<token>. Null for a malformed token
// or unsafe origin, mirroring buildManageLink.
export function buildQueueDisplayLink(origin, token) {
  if (!isQueueTokenShape(token)) return null;
  if (!isSafeManageOrigin(origin)) return null;
  return `${new URL(String(origin)).origin}/queue/${token}`;
}

// First whitespace-delimited token only. "أحمد محمد علي" -> "أحمد".
// Strips control/bidi characters so a crafted name cannot reorder the
// TV layout, and caps length.
export function firstNameOf(name) {
  const cleaned = String(name ?? "")
    .replace(/[\u0000-\u001f\u007f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, " ")
    .trim();
  if (!cleaned) return null;
  const first = cleaned.split(/\s+/)[0];
  // A name typed as a phone number or a long unspaced full name must
  // never reach the TV: reject digit runs and over-long tokens.
  if (!first || first.length > 16 || /[0-9\u0660-\u0669\u06f0-\u06f9]{5,}/.test(first)) return null;
  return first;
}

// Booking codes look like "M-AB12CD34"; the TV shows a short form the
// client can match against their confirmation: "AB12". Anything that
// is not code-shaped collapses to null rather than leaking raw text.
export function shortQueueCode(bookingCode) {
  const raw = String(bookingCode ?? "").trim().toUpperCase();
  const match = raw.match(/^(?:M-)?([A-Z0-9]{4,8})$/);
  if (!match) return null;
  return match[1].slice(0, 4);
}

export function deriveQueueState(entry = {}) {
  if (entry.serving_started_at) return "serving";
  if (entry.called_at) return "called";
  if (entry.arrived_at) return "waiting";
  return "upcoming";
}

const STATE_RANK = { serving: 0, called: 1, waiting: 2, upcoming: 3 };

function toMs(value) {
  const ms = Date.parse(String(value ?? ""));
  return Number.isFinite(ms) ? ms : null;
}

function sortStamp(entry) {
  // Within a state, the fairest order: who has been in that state
  // longest; upcoming by appointment time.
  const stamp =
    entry.state === "serving" ? entry.serving_started_at
    : entry.state === "called" ? entry.called_at
    : entry.state === "waiting" ? entry.arrived_at
    : entry.starts_at;
  return toMs(stamp) ?? toMs(entry.starts_at) ?? 0;
}

export function compareQueueEntries(a, b) {
  const rank = (STATE_RANK[a.state] ?? 9) - (STATE_RANK[b.state] ?? 9);
  if (rank !== 0) return rank;
  const stamp = sortStamp(a) - sortStamp(b);
  if (stamp !== 0) return stamp;
  const start = (toMs(a.starts_at) ?? 0) - (toMs(b.starts_at) ?? 0);
  if (start !== 0) return start;
  return String(a.entry_key ?? "").localeCompare(String(b.entry_key ?? ""));
}

const uniq = (list) => [...new Set(list.filter(Boolean))];
const minIso = (list) => {
  const ms = list.map(toMs).filter((v) => v !== null);
  return ms.length ? new Date(Math.min(...ms)).toISOString() : null;
};
const maxIso = (list) => {
  const ms = list.map(toMs).filter((v) => v !== null);
  return ms.length ? new Date(Math.max(...ms)).toISOString() : null;
};

// Collapse appointment-level rows into queue entries: a group booking
// is ONE turn with a party size, however many children it has.
// Parallel groups occupy their specialists at once, so the entry
// duration is the longest child; sequential groups add up. The lane
// is the root child's specialist (position 0); every specialist name
// is still listed on the entry.
export function collapseQueueRows(rows = []) {
  const byKey = new Map();
  for (const row of rows || []) {
    if (!row || typeof row !== "object") continue;
    const key = row.group_id ? `g:${row.group_id}` : `a:${row.id}`;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(row);
  }
  const entries = [];
  for (const children of byKey.values()) {
    const sorted = [...children].sort(
      (a, b) =>
        (Number(a.group_position ?? 0) - Number(b.group_position ?? 0)) ||
        String(a.id).localeCompare(String(b.id)),
    );
    const root = sorted[0];
    const durations = sorted.map(
      (c) => Math.max(5, Number(c.duration_minutes ?? c.duration_minutes_snapshot) || 30) +
        Math.max(0, Number(c.buffer_minutes ?? c.buffer_minutes_snapshot) || 0),
    );
    const parallel = root.mode_used === "parallel";
    const entry = {
      entry_key: root.group_id ? String(root.group_id) : String(root.id),
      appointment_id: root.id,
      appointment_ids: sorted.map((c) => c.id),
      group_id: root.group_id ?? null,
      party_size: sorted.length,
      customer_name: root.responsible_name || root.customer_name || null,
      booking_code: root.booking_code ?? null,
      code: shortQueueCode(root.booking_code),
      barber_id: root.barber_id ?? null,
      barber_names: uniq(sorted.map((c) => c.barber_name)),
      barber_names_en: uniq(sorted.map((c) => c.barber_name_en)),
      service_names_ar: uniq(sorted.map((c) => c.service_name_ar ?? c.service_name_ar_snapshot)),
      service_names_en: uniq(sorted.map((c) => c.service_name_en ?? c.service_name_en_snapshot)),
      starts_at: minIso(sorted.map((c) => c.starts_at)),
      ends_at: maxIso(sorted.map((c) => c.ends_at)),
      duration_minutes: parallel ? Math.max(...durations) : durations.reduce((a, b) => a + b, 0),
      status: root.status ?? null,
      source: root.source ?? null,
      arrived_at: minIso(sorted.map((c) => c.arrived_at)),
      called_at: maxIso(sorted.map((c) => c.called_at)),
      serving_started_at: minIso(sorted.map((c) => c.serving_started_at)),
    };
    entry.first_name = firstNameOf(entry.customer_name);
    entry.state = deriveQueueState(entry);
    entries.push(entry);
  }
  return entries;
}

// Remaining minutes of an in-progress service, from its real start
// and booked duration; never negative, never more than the booking.
export function servingRemainingMinutes(entry, now = Date.now()) {
  const started = toMs(entry?.serving_started_at);
  const duration = Math.max(5, Number(entry?.duration_minutes) || 30);
  if (started === null) return duration;
  const elapsed = (now - started) / 60000;
  return Math.min(duration, Math.max(0, Math.ceil(duration - elapsed)));
}

// Order entries into specialist lanes and annotate each with its
// position and a wait estimate built from real service durations:
//   waiting/called: serving remainder + durations of everyone ahead
//     in the lane who is already here (called/waiting).
//   upcoming: never earlier than the appointment time itself, and
//     pushed by the people physically ahead; earlier upcoming
//     bookings count too, since they hold their slot.
// Estimates are honest approximations — the UI labels them «تقريبي».
export function buildQueueLanes(entries = [], now = Date.now()) {
  const lanes = new Map();
  for (const entry of entries || []) {
    const laneKey = entry.barber_id ? String(entry.barber_id) : "unassigned";
    if (!lanes.has(laneKey)) {
      lanes.set(laneKey, {
        barber_id: entry.barber_id ?? null,
        barber_name: entry.barber_names?.[0] ?? null,
        barber_name_en: entry.barber_names_en?.[0] ?? null,
        entries: [],
      });
    }
    lanes.get(laneKey).entries.push({ ...entry });
  }
  const result = [...lanes.values()];
  for (const lane of result) {
    lane.entries.sort(compareQueueEntries);
    let aheadMinutes = 0;
    let position = 0;
    for (const entry of lane.entries) {
      if (entry.state === "serving") {
        entry.position = 0;
        entry.position_ahead = 0;
        entry.estimated_wait_minutes = 0;
        entry.estimated_start_at = entry.serving_started_at ?? null;
        aheadMinutes += servingRemainingMinutes(entry, now);
        continue;
      }
      position += 1;
      entry.position = position;
      entry.position_ahead = position - 1;
      const queueReadyAt = now + aheadMinutes * 60000;
      const startsMs = toMs(entry.starts_at);
      const estimatedStart =
        entry.state === "upcoming" && startsMs !== null
          ? Math.max(startsMs, queueReadyAt)
          : queueReadyAt;
      entry.estimated_start_at = new Date(estimatedStart).toISOString();
      entry.estimated_wait_minutes = Math.max(
        0, Math.ceil((estimatedStart - now) / 60000),
      );
      aheadMinutes += Math.max(5, Number(entry.duration_minutes) || 30);
    }
  }
  // Lanes with someone serving/called first, then by next start;
  // the unassigned lane always last.
  result.sort((a, b) => {
    const aUn = a.barber_id === null ? 1 : 0;
    const bUn = b.barber_id === null ? 1 : 0;
    if (aUn !== bUn) return aUn - bUn;
    const aFirst = a.entries[0];
    const bFirst = b.entries[0];
    return compareQueueEntries(
      aFirst ?? { state: "upcoming" }, bFirst ?? { state: "upcoming" },
    );
  });
  return result;
}

// The privacy projection. Picks ONLY whitelisted fields; display_name
// exists only when the salon chose a first-name mode, and is always
// re-derived through firstNameOf so a full name can never slip in
// even if the caller passed one.
export function toDisplayEntry(entry = {}, settings = DEFAULT_QUEUE_SETTINGS) {
  const mode = DISPLAY_MODES.includes(settings?.display_mode)
    ? settings.display_mode : "code";
  // The public RPC sends the already-projected `display_name`; the
  // studio shape carries first_name/customer_name. Reading only the
  // latter silently dropped every name on the TV (2027-01-01 defect:
  // «الاسم والكود» showed code only). Accept all three, re-derive the
  // first name either way so a full name still cannot slip through.
  const first = firstNameOf(
    entry.display_name ?? entry.first_name ?? entry.customer_name);
  return {
    entry_key: entry.entry_key ?? null,
    code: shortQueueCode(entry.code ?? entry.booking_code),
    display_name: mode === "code" ? null : first,
    state: QUEUE_STATES.includes(entry.state) ? entry.state : deriveQueueState(entry),
    position: Number.isFinite(Number(entry.position)) ? Number(entry.position) : null,
    position_ahead: Number.isFinite(Number(entry.position_ahead))
      ? Number(entry.position_ahead) : null,
    party_size: Math.max(1, Number(entry.party_size) || 1),
    service_names_ar: settings?.show_service === false
      ? [] : uniq(entry.service_names_ar ?? []),
    service_names_en: settings?.show_service === false
      ? [] : uniq(entry.service_names_en ?? []),
    specialist_names: settings?.show_specialist === false
      ? [] : uniq(entry.barber_names ?? entry.specialist_names ?? []),
    specialist_names_en: settings?.show_specialist === false
      ? [] : uniq(entry.barber_names_en ?? entry.specialist_names_en ?? []),
    starts_at: entry.starts_at ?? null,
    estimated_wait_minutes: Number.isFinite(Number(entry.estimated_wait_minutes))
      ? Number(entry.estimated_wait_minutes) : null,
    estimated_start_at: entry.estimated_start_at ?? null,
    called_at: entry.called_at ?? null,
  };
}

// Re-whitelist a whole display payload on the TV before rendering.
export function sanitizeQueueDisplayPayload(payload) {
  if (!payload || payload.ok !== true) return null;
  const settings = {
    display_mode: DISPLAY_MODES.includes(payload.settings?.display_mode)
      ? payload.settings.display_mode : "code",
    show_service: payload.settings?.show_service !== false,
    show_specialist: payload.settings?.show_specialist !== false,
    sound_default: payload.settings?.sound_default === true,
  };
  const salon = payload.salon ?? {};
  const color = (v, fallback) =>
    /^#[0-9A-Fa-f]{6}$/.test(String(v ?? "")) ? String(v) : fallback;
  return {
    ok: true,
    generated_at: payload.generated_at ?? null,
    settings,
    salon: {
      name_ar: salon.name_ar ?? null,
      name_en: salon.name_en ?? null,
      slug: salon.slug ?? null,
      logo_url: typeof salon.logo_url === "string" && /^https:\/\//.test(salon.logo_url)
        ? salon.logo_url : null,
      primary_color: color(salon.primary_color, "#171815"),
      accent_color: color(salon.accent_color, "#d3f36b"),
      template_key: typeof salon.template_key === "string" ? salon.template_key : null,
      timezone: typeof salon.timezone === "string" ? salon.timezone : "Asia/Riyadh",
    },
    lanes: (Array.isArray(payload.lanes) ? payload.lanes : []).map((lane) => ({
      barber_id: lane?.barber_id ?? null,
      barber_name: settings.show_specialist ? (lane?.barber_name ?? null) : null,
      barber_name_en: settings.show_specialist ? (lane?.barber_name_en ?? null) : null,
      entries: (Array.isArray(lane?.entries) ? lane.entries : [])
        .map((entry) => toDisplayEntry(entry, settings)),
    })),
  };
}

// Entries that were newly called (or re-announced with a fresher
// called_at) since the previous poll — drives the TV flash + chime.
export function detectNewCalls(previousLanes = [], nextLanes = []) {
  const before = new Map();
  for (const lane of previousLanes || []) {
    for (const entry of lane.entries || []) {
      before.set(entry.entry_key, entry);
    }
  }
  const fresh = [];
  for (const lane of nextLanes || []) {
    for (const entry of lane.entries || []) {
      if (entry.state !== "called") continue;
      const prev = before.get(entry.entry_key);
      if (!prev || prev.state !== "called" ||
          String(prev.called_at ?? "") !== String(entry.called_at ?? "")) {
        fresh.push(entry);
      }
    }
  }
  return fresh;
}

// Pre-migration tolerance: the queue RPCs simply do not exist yet.
// The studio/TV must say «غير مفعّلة بعد» instead of breaking.
export function isMissingQueueBackend(error) {
  if (!error) return false;
  return error.code === "PGRST202" || error.code === "PGRST205" ||
    error.code === "42P01" || error.code === "42883" ||
    error.code === "42703" ||
    /does not exist|schema cache|Could not find the (table|function|column)/i
      .test(error.message || "");
}

export const QUEUE_ERROR_MESSAGES = {
  QUEUE_DISPLAY_INVALID: {
    ar: "رابط شاشة العرض غير صالح أو أُلغي. أنشئ رابطاً جديداً من الاستوديو.",
    en: "This display link is invalid or was revoked. Create a new one from the studio.",
  },
  QUEUE_DISPLAY_RATE_LIMITED: {
    ar: "محاولات كثيرة الآن. حاول بعد قليل.",
    en: "Too many attempts right now. Try again shortly.",
  },
  QUEUE_REQUIRES_CONFIRMED: {
    ar: "أكّد الموعد أولاً قبل تعليمه كواصل أو مناداته.",
    en: "Confirm the appointment before marking it arrived or calling it.",
  },
  QUEUE_EMPTY: {
    ar: "لا أحد وصل وينتظر الآن.",
    en: "Nobody has arrived and is waiting right now.",
  },
  QUEUE_NOT_ACTIVATED: {
    ar: "لوحة الدور غير مفعّلة بعد — تُفعَّل مع تحديث قاعدة البيانات. لم يتغير شيء.",
    en: "The queue board is not activated yet — it turns on with the database update. Nothing changed.",
  },
};

export function queueErrorMessage(error, locale = "ar") {
  const text = String((error && (error.error || error.message || error.code)) || error || "");
  for (const [code, messages] of Object.entries(QUEUE_ERROR_MESSAGES)) {
    if (text.includes(code)) return messages[locale] || messages.ar;
  }
  if (isMissingQueueBackend(error)) return QUEUE_ERROR_MESSAGES.QUEUE_NOT_ACTIVATED[locale];
  return locale === "en"
    ? "Something went wrong. Please try again."
    : "حدث خطأ. حاول مرة أخرى.";
}

// What the board prints for a person, honouring the salon's chosen
// mode exactly: code only, first name only, or name + code. A missing
// name falls back to the code (never blank, never a full name).
export function displayLabel(entry = {}, mode = "code") {
  const name = firstNameOf(entry.display_name ?? entry.first_name);
  const code = shortQueueCode(entry.code ?? entry.booking_code);
  if (mode === "first_name") return name || code || "—";
  if (mode === "code_first_name") {
    if (name && code) return `${name} · ${code}`;
    return name || code || "—";
  }
  return code || name || "—";
}

// Defensive board ordering for the TV: entries inside a lane by state
// (serving, called, waiting, upcoming) then queue position then
// appointment time; lanes by their most urgent/earliest entry, so a
// 18:30 lane never sits above an 18:00 lane just because its
// specialist name sorts first alphabetically (2027-01-01 screenshot).
export function sortDisplayLanes(lanes = []) {
  const entryOrder = (a, b) =>
    ((STATE_RANK[a.state] ?? 9) - (STATE_RANK[b.state] ?? 9)) ||
    ((a.position ?? 99) - (b.position ?? 99)) ||
    ((toMs(a.starts_at) ?? 0) - (toMs(b.starts_at) ?? 0));
  const sorted = (lanes || []).map((lane) => ({
    ...lane,
    entries: [...(lane.entries || [])].sort(entryOrder),
  }));
  return sorted.sort((a, b) => {
    const aUn = a.barber_id == null ? 1 : 0;
    const bUn = b.barber_id == null ? 1 : 0;
    if (aUn !== bUn) return aUn - bUn;
    const ea = a.entries[0];
    const eb = b.entries[0];
    if (!ea && !eb) return 0;
    if (!ea) return 1;
    if (!eb) return -1;
    return entryOrder(ea, eb);
  });
}

// Headline counts + the single next person, for the summary strip and
// the «التالي» ticker. Pure; carries only display-safe entries.
export function queueSummary(lanes = []) {
  const all = (lanes || []).flatMap((lane) =>
    (lane.entries || []).map((entry) => ({ entry, lane })));
  const byState = (state) => all.filter(({ entry }) => entry.state === state);
  const waiting = byState("waiting");
  const upcoming = byState("upcoming")
    .sort((a, b) => (toMs(a.entry.starts_at) ?? 0) - (toMs(b.entry.starts_at) ?? 0));
  return {
    serving: byState("serving"),
    called: byState("called"),
    waitingCount: waiting.length,
    upcomingCount: upcoming.length,
    total: all.length,
    // The called person already owns the hero card; the ticker
    // announces who follows them.
    next: waiting
      .sort((a, b) => (a.entry.position ?? 99) - (b.entry.position ?? 99))[0]
      ?? upcoming[0] ?? null,
  };
}
