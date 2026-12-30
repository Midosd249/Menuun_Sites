import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const read = (p) => readFileSync(join(root, p), "utf8");
const batch2 = read("supabase/migrations/20261231090000_batch2_studio_team.sql");
const fix = read("supabase/migrations/20261231100000_batch2_fix_list_members.sql");
const media = read("app/owner/media-editor.tsx");
const owner = read("app/owner/page.tsx");
const team = read("app/owner/team-access.tsx");

// Defect 1 (live): list_salon_members raised "structure of query does not
// match function result type" because auth.users.email is varchar(255)
// while the function declares email text.
test("list_salon_members casts auth email to text (batch2 + corrective)", () => {
  assert.ok(batch2.includes("u.email::text"), "batch2 source migration cast");
  assert.ok(fix.includes("u.email::text"), "corrective migration cast");
  assert.ok(!/then u\.email else/.test(batch2 + fix), "no uncast email return");
  assert.ok(fix.includes("kphypflbkbcvgcaupxxm"), "salons ref pinned");
  assert.ok(fix.includes("create or replace function private.list_salon_members"));
  assert.match(fix, /\nbegin;\n/);
  assert.ok(fix.trimEnd().endsWith("commit;"));
});

// Defect 2 (live): media section claimed "add services/team first" while
// the studio had 6 services and 3 profiles. Root class: a separate,
// all-or-nothing data load with premature empty states.
test("media editor seeds services/team from the studio shell", () => {
  assert.ok(media.includes("initialServices"), "seed prop services");
  assert.ok(media.includes("initialBarbers"), "seed prop barbers");
  assert.ok(media.includes("useState<ServiceAsset[]>(initialServices)"));
  assert.ok(media.includes("useState<BarberAsset[]>(initialBarbers)"));
  assert.equal(owner.split("initialServices={services}").length - 1, 2, "both mounts seeded");
  // Batch 3: columns moved to a const so buffer_minutes can be appended
  // with a pre-migration fallback; image_url must stay in the base list.
  assert.ok(owner.includes('serviceColumns = "id,image_url,name_ar'), "owner loads service image_url");
  assert.ok(owner.includes('serviceColumns + ",buffer_minutes"'), "owner loads buffer_minutes");
  assert.ok(owner.includes('select("id,image_url,display_name'), "owner loads barber image_url");
});

test("media load is fault-isolated and never fakes emptiness", () => {
  assert.ok(media.includes("const failures: string[] = []"), "per-query failures");
  assert.ok(!media.includes("if (mediaResult.error) throw"), "media failure isolated");
  assert.ok(!media.includes("if (barberResult.error) throw"), "barber failure isolated");
  assert.ok(media.includes("جارٍ تحميل الخدمات"), "loading state before empty");
  assert.ok(media.includes("loaded && services.length===0"), "empty only after load");
  assert.ok(media.includes("loaded && barbers.length===0"), "team empty only after load");
  // Inactive rows remain manageable instead of vanishing from photo editing.
  assert.ok(!media.includes('.eq("is_active", true)'), "no is_active filter hiding rows");
  assert.ok(media.includes("غير نشطة"), "inactive service labelled");
});

test("team access lists are fault-isolated", () => {
  assert.ok(!team.includes("if (memberResult.error) throw"), "members isolated");
  assert.ok(!team.includes("if (invitationResult.error) throw"), "invitations isolated");
  assert.ok(team.includes("if (!memberResult.error) setMembers"));
  assert.ok(team.includes("if (!invitationResult.error) setInvitations"));
});
