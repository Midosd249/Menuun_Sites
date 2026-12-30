// Salon backup restore (readiness close, 2026-12-30).
//
// Turns a `menuun-salon-export-v1` JSON backup (the studio's
// "Download full backup", private.export_salon_data) into a single
// transactional SQL script that rebuilds the salon in a database
// where the migrations have already run. Pure and testable: the CLI
// wrapper is scripts/restore-salon-backup.mjs, and the round-trip is
// proven in tests/readiness-close.test.mjs against real PostgreSQL
// (PGlite) — export from one isolated database, restore into a
// second, compare counts.
//
// Restore semantics, deliberately conservative:
//  * One transaction; any failure rolls everything back.
//  * User triggers are disabled on the restored tables for the
//    duration, so insert-time triggers (deposit hold, policy
//    snapshot, client auto-link, event log) do not rewrite the
//    backed-up state. Foreign keys stay enforced, so table order
//    below is dependency order.
//  * `on conflict do nothing` per primary key: re-running a restore,
//    or restoring over a partially present salon, never duplicates.
//    A slug collision with a DIFFERENT salon id still fails loudly
//    (unique slug) and rolls back — rename the slug in the JSON or
//    restore into a clean database.
//  * Members are NOT restored: the export deliberately carries no
//    user ids, so the owner re-invites the team after a restore.
//    Media rows restore their metadata/URLs; the storage objects
//    themselves live in Supabase Storage, not in this JSON.

export const BACKUP_FORMAT = "menuun-salon-export-v1";

// [export key, table, conflict target] in FK dependency order.
export const RESTORE_TABLES = [
  ["salon", "salons", "id"],
  ["barbers", "barbers", "id"],
  ["services", "services", "id"],
  ["business_hours", "business_hours", "id"],
  ["media_assets", "media_assets", "id"],
  ["client_policy", "salon_client_policies", "salon_id"],
  ["deposit_settings", "salon_deposit_settings", "salon_id"],
  ["clients", "salon_clients", "id"],
  ["appointments", "appointments", "id"],
  ["appointment_items", "appointment_items", "id"],
  ["appointment_events", "appointment_events", "id"],
  ["loyalty_settings", "salon_loyalty_settings", "salon_id"],
  ["loyalty_transactions", "loyalty_transactions", "id"],
  ["reviews", "salon_reviews", "id"],
  ["commission_rules", "commission_rules", "id"],
  ["commission_entries", "commission_entries", "id"],
];

const SINGLE_ROW_KEYS = new Set([
  "salon", "client_policy", "deposit_settings", "loyalty_settings",
]);

export function validateBackup(backup) {
  if (!backup || typeof backup !== "object" || Array.isArray(backup)) {
    return { ok: false, error: "backup is not a JSON object" };
  }
  if (backup.format !== BACKUP_FORMAT) {
    return { ok: false, error: `format must be ${BACKUP_FORMAT}` };
  }
  if (!backup.salon || typeof backup.salon !== "object"
      || typeof backup.salon.id !== "string"
      || typeof backup.salon.slug !== "string") {
    return { ok: false, error: "backup.salon with id and slug is required" };
  }
  const truncated = backup.truncated ?? {};
  const truncatedSections = Object.entries(truncated)
    .filter(([, value]) => value === true)
    .map(([key]) => key);
  return { ok: true, truncatedSections };
}

export function backupCounts(backup) {
  const counts = {};
  for (const [key] of RESTORE_TABLES) {
    const value = backup?.[key];
    counts[key] = Array.isArray(value)
      ? value.length
      : value && typeof value === "object" ? 1 : 0;
  }
  return counts;
}

function sqlJsonLiteral(value) {
  // Dollar-quote with a tag that cannot appear in the payload.
  const json = JSON.stringify(value);
  let tag = "menuun_backup";
  while (json.includes(`$${tag}$`)) tag += "_x";
  return `$${tag}$${json}$${tag}$::jsonb`;
}

// User-id references in the export (decided_by, cancelled_by, event
// actors, media creators) may not exist in the target database, so
// they are nulled on restore. The one exception is salons.created_by
// (NOT NULL): the operator passes the owner's auth user id, which
// also recreates the owner membership row.
const USER_REF_KEYS = new Set([
  "created_by", "updated_by", "cancelled_by", "deposit_decided_by",
  "actor_user_id", "media_consent_by", "notes_consent_by",
]);

function sanitizeRows(rows, ownerUserId, isSalon) {
  return rows.map((row) => {
    const clean = { ...row };
    for (const key of USER_REF_KEYS) {
      if (key in clean) clean[key] = null;
    }
    if (isSalon) clean.created_by = ownerUserId;
    return clean;
  });
}

export function buildRestoreSql(backup, { ownerUserId } = {}) {
  const validation = validateBackup(backup);
  if (!validation.ok) throw new Error(validation.error);
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(backup.salon.id)) throw new Error("backup.salon.id is not a uuid");
  if (!ownerUserId || !uuid.test(ownerUserId)) {
    throw new Error(
      "ownerUserId is required (salons.created_by is NOT NULL and the export strips it)");
  }
  const lines = [
    "-- Menuun salon backup restore (menuun-salon-export-v1)",
    `-- salon slug: ${backup.salon.slug}`,
    `-- exported_at: ${backup.exported_at ?? "unknown"}`,
    "-- Run ONCE against the salon database (migrations applied).",
    "-- One transaction: failure rolls back everything.",
    "begin;",
  ];
  const tables = [...RESTORE_TABLES.map(([, table]) => table), "salon_members"];
  for (const table of tables) {
    lines.push(`alter table public.${table} disable trigger user;`);
  }
  for (const [key, table, conflict] of RESTORE_TABLES) {
    const raw = backup[key];
    const rows = Array.isArray(raw)
      ? raw
      : raw && typeof raw === "object" ? [raw] : [];
    if (!rows.length) {
      lines.push(`-- ${key}: 0 rows, skipped`);
      continue;
    }
    lines.push(
      `insert into public.${table}`,
      `select * from pg_catalog.jsonb_populate_recordset(`,
      `  null::public.${table}, ${sqlJsonLiteral(sanitizeRows(rows, ownerUserId, key === "salon"))})`,
      `on conflict (${conflict}) do nothing;`,
    );
  }
  lines.push(
    "insert into public.salon_members (salon_id, user_id, role, is_active)",
    `values ('${backup.salon.id}', '${ownerUserId}', 'owner', true)`,
    "on conflict do nothing;",
  );
  for (const table of [...tables].reverse()) {
    lines.push(`alter table public.${table} enable trigger user;`);
  }
  lines.push("commit;", "");
  return lines.join("\n");
}

export { SINGLE_ROW_KEYS };
