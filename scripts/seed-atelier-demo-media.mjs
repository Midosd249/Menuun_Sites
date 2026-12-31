#!/usr/bin/env node
// Safe seeding plan for Atelier 09 demo photos (Pexels set, see
// docs/salon-demo-content.md). DRY-RUN BY DEFAULT: prints the
// inventory and the exact changes it would make, writes nothing.
//
// Apply (only after Ahmed previews and approves):
//   MENUUN_DEMO_SEED_CONFIRM=atelier-09 \
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
//   node scripts/seed-atelier-demo-media.mjs --apply
//
// Safety rules enforced here:
// - slug must be exactly "atelier-09" (the demo salon);
// - inventory first (current media/services/team printed);
// - uploads WebP (stored as .webp.b64 Base64 text, decoded here)
//   from public/assets/demo/atelier-09/ to the
//   salon-public-media bucket under <salon_id>/demo/;
// - updates image_url ONLY on services/barbers (by sort_order);
// - media_assets: inserts new hero/location/gallery rows with alt
//   "صورة توضيحية تجريبية", deactivates old rows of those kinds
//   (is_active/is_public = false) — never deletes rows or files;
// - never touches appointments/bookings/clients/payments;
// - service-role key comes from the environment, is never printed.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";

const SLUG = "atelier-09";
// Pinned to the SALON Supabase project only. Any other project ref
// (including the restaurant Menu_V3 project) is refused outright.
const EXPECTED_PROJECT_REF = "kphypflbkbcvgcaupxxm";
const ALT_AR = "صورة توضيحية تجريبية";
const ALT_EN = "Illustrative demo photo";
const ASSET_DIR = join(process.cwd(), "public/assets/demo/atelier-09");
const apply = process.argv.includes("--apply");

const files = readdirSync(ASSET_DIR).filter((f) => f.endsWith(".webp.b64"))
  .map((f) => f.slice(0, -4)).sort();
const byRole = (prefix) => files.filter((f) => f.startsWith(prefix));
const plan = {
  hero: byRole("hero-"),
  location: byRole("location-"),
  services: byRole("service-"),
  work: byRole("work-"),
  team: byRole("team-"),
};
console.log("Local assets:", plan);

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.log(
    "Dry-run only: set SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY to " +
    "inventory the demo salon. Nothing was written.");
  process.exit(0);
}
if (apply && process.env.MENUUN_DEMO_SEED_CONFIRM !== SLUG) {
  console.error(`Refusing --apply: set MENUUN_DEMO_SEED_CONFIRM=${SLUG}`);
  process.exit(1);
}
let projectRef = null;
try {
  projectRef = new URL(url).hostname.split(".")[0];
} catch { /* handled below */ }
if (projectRef !== EXPECTED_PROJECT_REF) {
  console.error(
    `Refusing: SUPABASE_URL project ref "${projectRef}" is not the ` +
    `pinned salon project ${EXPECTED_PROJECT_REF}. Nothing written.`);
  process.exit(1);
}

const db = createClient(url, key, { auth: { persistSession: false } });
const { data: salon, error: salonError } = await db
  .from("salons").select("id,slug,name_ar,is_published")
  .eq("slug", SLUG).maybeSingle();
if (salonError || !salon) {
  console.error("Demo salon not found:", salonError?.message || SLUG);
  process.exit(1);
}
console.log("Salon:", salon);
if (apply) {
  // The operator must pin the exact salon id they previewed in the
  // dry-run inventory; a slug collision can never redirect writes.
  const expectedId = process.env.MENUUN_DEMO_SALON_ID;
  if (!expectedId || expectedId !== salon.id) {
    console.error(
      "Refusing --apply: set MENUUN_DEMO_SALON_ID to the salon id " +
      `from the dry-run inventory (${salon.id}). Nothing written.`);
    process.exit(1);
  }
}

const [media, services, barbers] = await Promise.all([
  db.from("media_assets")
    .select("id,kind,storage_path,is_active,is_public,sort_order")
    .eq("salon_id", salon.id).order("kind").order("sort_order"),
  db.from("services").select("id,name_ar,image_url,sort_order")
    .eq("salon_id", salon.id).order("sort_order"),
  db.from("barbers").select("id,display_name,image_url,sort_order")
    .eq("salon_id", salon.id).order("sort_order"),
]);
console.log("Current media_assets:", media.data);
console.log("Current services:", services.data);
console.log("Current barbers:", barbers.data);

if (!apply) {
  console.log(
    "Dry-run complete. Re-run with --apply (and the confirm env) " +
    "after preview approval. Nothing was written.");
  process.exit(0);
}

async function upload(file) {
  const path = `${salon.id}/demo/${file}`;
  const bytes = Buffer.from(
    readFileSync(join(ASSET_DIR, file + ".b64"), "utf8").replace(/\s/g, ""),
    "base64");
  const { error } = await db.storage.from("salon-public-media")
    .upload(path, bytes, { contentType: "image/webp", upsert: true });
  if (error) throw error;
  return {
    path,
    publicUrl: db.storage.from("salon-public-media")
      .getPublicUrl(path).data.publicUrl,
    size: bytes.length,
  };
}

// 1) hero + location + gallery media_assets. Rerun-safe: previous
// demo rows (alt marker) are deactivated first and storage paths
// are deterministic with upsert, so rerunning replaces the set
// instead of accumulating gallery rows. Non-demo rows of the same
// kind are deactivated (never deleted) as before.
{
  const { error } = await db.from("media_assets")
    .update({ is_active: false, is_public: false })
    .eq("salon_id", salon.id).eq("alt_ar", ALT_AR);
  if (error) throw error;
}
for (const [kind, list] of [
  ["hero_poster", plan.hero],
  ["location_image", plan.location],
  ["gallery", plan.work],
]) {
  const { error: deactivateError } = await db.from("media_assets")
    .update({ is_active: false, is_public: false })
    .eq("salon_id", salon.id).eq("kind", kind).eq("is_active", true);
  if (deactivateError) throw deactivateError;
  for (const [index, file] of list.entries()) {
    const uploaded = await upload(file);
    const { error } = await db.from("media_assets").insert({
      salon_id: salon.id, kind, storage_path: uploaded.path,
      public_url: uploaded.publicUrl, mime_type: "image/webp",
      byte_size: uploaded.size, alt_ar: ALT_AR, alt_en: ALT_EN,
      sort_order: index, is_active: true, is_public: true,
    });
    if (error) throw error;
    console.log("media_assets +", kind, file);
  }
}

// 2) service + team image_url only, matched by sort_order
for (const [rows, list, table] of [
  [services.data || [], plan.services, "services"],
  [barbers.data || [], plan.team, "barbers"],
]) {
  for (const [index, row] of rows.entries()) {
    const file = list[index];
    if (!file) break;
    const uploaded = await upload(file);
    const { error } = await db.from(table)
      .update({ image_url: uploaded.publicUrl })
      .eq("id", row.id).eq("salon_id", salon.id);
    if (error) throw error;
    console.log(table, row.id, "image_url <-", file);
  }
}
console.log("Done. Bookings were not touched; old media rows deactivated, not deleted.");
