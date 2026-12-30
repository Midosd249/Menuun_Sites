#!/usr/bin/env node
// Generate restore SQL from a Menuun salon backup JSON.
//
// Usage:
//   node scripts/restore-salon-backup.mjs <backup.json> [restore.sql]
//
// The generated SQL is one transaction. Run it against the SALON
// Supabase project only (ref kphypflbkbcvgcaupxxm), e.g. through the
// dashboard SQL editor or the salon connector helper:
//   python3 ~/workspace/custom-connectors/custom.supabase-salon/bin/supabase_salon.py query < restore.sql
// Members are not restored (export carries no user ids): re-invite
// the team afterwards. See docs/ops/weekly-operations.md.

import { readFileSync, writeFileSync } from "node:fs";
import {
  backupCounts, buildRestoreSql, validateBackup,
} from "../lib/backup-restore.mjs";

const [input, output, ownerUserId] = process.argv.slice(2);
if (!input) {
  console.error("usage: node scripts/restore-salon-backup.mjs <backup.json> <restore.sql> <owner-auth-user-id>");
  process.exit(2);
}
const backup = JSON.parse(readFileSync(input, "utf8"));
const validation = validateBackup(backup);
if (!validation.ok) {
  console.error(`invalid backup: ${validation.error}`);
  process.exit(1);
}
if (validation.truncatedSections.length) {
  console.error(
    `WARNING: export was truncated in: ${validation.truncatedSections.join(", ")} — restore will be partial.`);
}
const counts = backupCounts(backup);
console.error(`salon: ${backup.salon.slug} (${backup.salon.id})`);
for (const [key, count] of Object.entries(counts)) {
  console.error(`  ${key}: ${count}`);
}
const sql = buildRestoreSql(backup, { ownerUserId });
if (output) {
  writeFileSync(output, sql);
  console.error(`wrote ${output} (${sql.length} bytes)`);
} else {
  process.stdout.write(sql);
}
