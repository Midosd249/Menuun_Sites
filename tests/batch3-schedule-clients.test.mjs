import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const schedule = read("app/owner/specialist-schedule.tsx");
const clients = read("app/owner/client-record.tsx");
const css = read("app/owner/batch3-schedule-clients.module.css");
const globals = read("app/globals.css");
const migrationPath = "supabase/migrations/20270101090000_batch3_appointments.sql";
const migration = existsSync(new URL(`../${migrationPath}`, import.meta.url))
  ? read(migrationPath)
  : "";

// Top-level keys of the ar/en copy objects (4-space indent in both files).
function copyKeys(source) {
  const arStart = source.indexOf("\n  ar: {");
  const enStart = source.indexOf("\n  en: {");
  assert.ok(arStart > 0 && enStart > arStart, "copy ar/en blocks exist");
  const copyEnd = source.indexOf("} as const;", enStart);
  assert.ok(copyEnd > enStart, "copy object ends");
  const keysIn = (block) =>
    [...block.matchAll(/^ {4}([A-Za-z][A-Za-z0-9]*):/gm)].map((m) => m[1]).sort();
  return {
    ar: keysIn(source.slice(arStart, enStart)),
    en: keysIn(source.slice(enStart, copyEnd)),
  };
}

test("both components are client components with typed props for page wiring", () => {
  for (const source of [schedule, clients]) {
    assert.ok(source.startsWith('"use client";'));
    assert.ok(source.includes("export default function"));
    assert.ok(source.includes("db: SupabaseClient | null"));
    assert.ok(source.includes("salonId: string"));
    assert.ok(source.includes('lang: Lang'));
  }
  assert.ok(schedule.includes("specialists: ScheduleSpecialist[]"));
  assert.ok(schedule.includes("services: ScheduleService[]"));
  assert.ok(schedule.includes("salonHours?: SalonHour[]"));
  assert.ok(schedule.includes("canEdit: boolean"));
  assert.ok(clients.includes("role: string"));
  assert.ok(clients.includes("specialists: ClientSpecialist[]"));
});

test("schedule uses the batch-3 backend contract names exactly", () => {
  for (const name of [
    "barber_weekly_hours",
    "barber_time_off",
    "barber_services",
    "set_barber_weekly_hours",
    "add_barber_time_off",
    "remove_barber_time_off",
  ]) {
    assert.ok(schedule.includes(`"${name}"`), `schedule references ${name}`);
    if (migration) assert.ok(migration.includes(name), `migration defines ${name}`);
  }
  assert.ok(schedule.includes("p_rows: days.map"));
  assert.ok(schedule.includes("p_rows: []"), "clearing schedule deletes own rows");
  assert.ok(schedule.includes("is_off: d.closed"));
  assert.ok(schedule.includes("p_time_off_id: id"));
  // Links/buffers are direct manager-RLS writes; partial failure is honest.
  assert.ok(schedule.includes('.from("barber_services").insert('));
  assert.ok(schedule.includes('.update({ buffer_minutes: buffers[svc.id] })'));
  assert.ok(schedule.includes("savePartial"));
  assert.ok(schedule.includes("conflicting_appointments"), "time-off conflicts surfaced");
});

test("schedule summary mirrors backend availability semantics", () => {
  // No weekly rows => follows salon hours; no mapping anywhere => offers all.
  assert.ok(schedule.includes("يتبع ساعات الصالون"));
  assert.ok(schedule.includes("follow salon hours") || schedule.includes("follows salon hours"));
  assert.ok(schedule.includes("noMappingAnywhere"));
  assert.ok(schedule.includes("anyMapping && !linkedActiveCount"));
  assert.ok(schedule.includes("warnSalonClosed") && schedule.includes("warnClipped"));
  assert.ok(schedule.includes("summaryPreview"), "unsaved preview is labelled");
  // Weekly editing affordances required by the batch brief.
  assert.ok(schedule.includes("copyDayToWeek"), "copy a day to the rest of the week");
  assert.ok(schedule.includes("closedDay"));
  assert.ok(schedule.includes("BUFFER_CHOICES"));
  assert.ok(schedule.includes("reasonPlaceholder"));
});

test("client record uses the batch-3 RPC contract exactly", () => {
  for (const name of [
    "list_clients",
    "get_client",
    "update_client_notes",
    "export_client_data",
    "anonymize_client",
  ]) {
    assert.ok(clients.includes(`rpc("${name}"`), `clients calls ${name}`);
    if (migration) {
      assert.ok(
        migration.includes(`function public.${name}(`),
        `migration defines public.${name}`,
      );
    }
  }
  assert.ok(clients.includes("p_cursor_name") && clients.includes("p_cursor_id"));
  assert.ok(clients.includes("p_search: search.trim() || null"));
  assert.ok(clients.includes("p_confirm: true"));
  assert.ok(clients.includes("cancelled_future_appointments"));
  assert.ok(clients.includes("p_sensitivity_notes"));
  assert.ok(clients.includes("p_consent_source"));
});

test("phones are masked in lists and full only for permitted roles in the file", () => {
  assert.ok(clients.includes("export function maskPhone"));
  assert.ok(clients.includes("digits.slice(-4)"), "mask keeps only last 4 digits");
  assert.ok(
    clients.includes("phone_masked: maskPhone(String(r.phone_normalized"),
    "list rows are re-masked regardless of payload",
  );
  assert.ok(clients.includes("permissions?.fullPhone && !raw.phone_masked"));
  // The list render never prints a full number.
  const listRender = clients.slice(
    clients.indexOf("styles.clientList"),
    clients.indexOf("{detail && ("),
  );
  assert.ok(!listRender.includes("phone_full"), "no full phone in list render");
  assert.ok(listRender.includes("phone_masked"));
});

test("role matrix fails closed and matches the server rules", () => {
  const matrix = clients.slice(
    clients.indexOf("export const CLIENT_PERMISSIONS"),
    clients.indexOf("type ClientRow"),
  );
  assert.ok(matrix.includes("owner: { fullPhone: true, editNotes: true, exportData: true, requestDeletion: true"));
  assert.ok(matrix.includes("receptionist: { fullPhone: true, editNotes: true, exportData: false, requestDeletion: false"));
  assert.ok(matrix.includes("specialist: { fullPhone: false, editNotes: false, exportData: false, requestDeletion: false, ownClientsOnly: true }"));
  assert.ok(clients.includes("role in CLIENT_PERMISSIONS ? CLIENT_PERMISSIONS[role as SalonRole] : null"));
  assert.ok(clients.includes("if (!permissions)"), "unknown role gets no access panel");
  assert.ok(clients.includes("roleSpecialist") && clients.includes("roleReceptionist"));
});

test("notes require explicit consent; deletion is explained before execution", () => {
  assert.ok(clients.includes("consentRequired"));
  assert.ok(clients.includes("hasNotes && notesChanged && !consent"));
  assert.ok(clients.includes("CLIENT_NOTES_CONSENT_REQUIRED"));
  assert.ok(clients.includes("consentLabel"));
  assert.ok(clients.includes("deleteAck") && clients.includes("disabled={deleting || !deleteAck}"));
  assert.ok(clients.includes("deleteDialogBody(detail.display_name)"));
  // Honest copy: anonymisation is immediate + irreversible, not a request.
  assert.ok(clients.includes("التنفيذ فوري ولا يمكن التراجع عنه"));
  assert.ok(clients.includes("immediate and irreversible"));
});

test("honest degradation: missing backend never fakes success", () => {
  for (const source of [schedule, clients]) {
    assert.ok(source.includes("isMissingBackend"));
    assert.ok(source.includes("PGRST202") && source.includes("42P01"));
  }
  assert.ok(schedule.includes("hoursUnavailable") && schedule.includes("timeOffUnavailable"));
  assert.ok(clients.includes('mode === "derived"'));
  assert.ok(clients.includes("derivedTruncated"));
  assert.ok(clients.includes("notesUnavailable") && clients.includes("exportUnavailable"));
  assert.ok(clients.includes("deleteUnavailable"));
  // Loading / empty / error states are designed in both.
  for (const source of [schedule, clients]) {
    assert.ok(source.includes("styles.skeleton"));
    assert.ok(source.includes("styles.stateBox"));
    assert.ok(source.includes("retry"));
  }
});

test("Arabic and English copy have identical keys in both components", () => {
  for (const [name, source] of [["schedule", schedule], ["clients", clients]]) {
    const { ar, en } = copyKeys(source);
    assert.ok(ar.length >= 40, `${name} ar copy is complete (${ar.length} keys)`);
    assert.deepEqual(ar, en, `${name} ar/en copy keys match`);
  }
});

function token(name) {
  const match = globals.match(new RegExp(`${name}:(#[0-9A-Fa-f]{6})`));
  assert.ok(match, `token ${name} exists`);
  return match[1];
}
function luminance(hex) {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test("module CSS: batch-2 tokens, AA contrast pairs, 44px targets, RTL-safe", () => {
  const pairs = [
    ["--ink", "--surface"], ["--ink-2", "--surface"], ["--ink-2", "--surface-2"],
    ["--muted", "--surface"], ["--muted", "--bg"],
    ["--warning", "--warning-bg"], ["--danger", "--danger-bg"],
    ["--info", "--info-bg"], ["--success", "--success-bg"],
    ["--dark-ink", "--brand-900"], ["--dark-muted", "--brand-900"],
    ["--brand-700", "--surface"], ["--danger", "--surface"],
  ];
  for (const [fg, bg] of pairs) {
    assert.ok(
      contrast(token(fg), token(bg)) >= 4.5,
      `${fg} on ${bg} contrast ${contrast(token(fg), token(bg)).toFixed(2)} >= 4.5`,
    );
  }
  // No hard-coded hex colours in the module (tokens only).
  assert.ok(!/#[0-9A-Fa-f]{6}\b/.test(css), "no hard-coded hex in module CSS");
  // Touch targets.
  assert.ok(css.includes("min-height:48px"), "inputs are 48px");
  assert.ok(css.includes("min-height:44px"), "interactive rows/labels are >=44px");
  assert.ok(css.includes("width:24px;height:24px"), "consent checkbox is large");
  // RTL: logical properties only, no physical left/right spacing.
  assert.ok(!/margin-(left|right)|padding-(left|right)|text-align:(left|right)/.test(css));
  assert.ok(css.includes("margin-inline-start"));
  assert.ok(css.includes("prefers-reduced-motion"));
  assert.ok(css.includes(":focus-visible") || css.includes("outline:3px solid var(--focus)"));
  // Phone-first: single column defaults, widening via min-width queries.
  assert.ok(css.includes("@media (min-width:720px)"));
  assert.ok(!css.includes("@media (max-width"), "phone-first, no max-width breakpoints");
});
