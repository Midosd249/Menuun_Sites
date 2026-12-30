// Regression tests for the independent batch-1 security review fixes:
// concurrency-safe flood limits, AI claim/record exposure, media read
// policy scope, AI guard bypasses, consent column grants, fail-closed
// publish, OG/JSON-LD images, expired pending in the owner panel.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const read = (p) => readFileSync(join(root, p), "utf8");
const sql = read("supabase/migrations/20261230090000_batch1_trust_fixes.sql");

const { validateAssistantAnswer, convertWrittenNumbers } =
  await import("../lib/ai-guard.mjs");
const { evaluatePublishReadiness } = await import("../lib/publish-readiness.mjs");

const salonData = {
  phone: "+966549598318", whatsapp: "966549598318",
  services: [
    { name_ar: "قص", name_en: "Cut", price_sar: 60, duration_minutes: 30 },
    { name_ar: "لحية", name_en: "Beard", price_sar: 50.5, duration_minutes: 20 },
  ],
};

test("AI guard rejects written-out numbers, bare prices, any availability, invented policies", () => {
  for (const answer of [
    "بخمسين ريالاً",
    "السعر 999",
    "الموعد شاغر",
    "يوجد موعد اليوم",
    "There is a slot tomorrow",
    "نقبل الدفع بالبطاقة وكاش",
    "الإلغاء مجاني قبل يوم",
    "سعر القص مئة وخمسين ريالاً",
    "المدة خمسة عشر دقيقة",
    "خصم عشرين بالمئة",
    "خدمة اللحية بسعر 60 ر.س.", // another service's price
    "خدمة القص مدتها 20 دقيقة", // another service's duration
  ]) {
    assert.equal(validateAssistantAnswer(answer, salonData).ok, false, answer);
  }
});

test("AI guard still accepts grounded answers", () => {
  for (const answer of [
    "قص الشعر بستين ريالاً ومدته ثلاثين دقيقة",
    "خدمة القص بسعر 60 ر.س. ومدتها 30 دقيقة.",
    "يمكنك الحجز من نموذج الحجز في الصفحة لمعرفة الأوقات المتاحة.",
    "الخدمات المتاحة هي القص واللحية.",
    "لا أملك معلومات عن سياسة الإلغاء، تواصل مع الصالون.",
    "لا أستطيع إلغاء حجزك من هنا.",
    "اتصل على 0549598318",
    "The haircut is 60 SAR and takes 30 minutes.",
  ]) {
    assert.equal(validateAssistantAnswer(answer, salonData).ok, true, answer);
  }
  assert.equal(convertWrittenNumbers("خمسه وخمسين"), "55");
  assert.equal(convertWrittenNumbers("احد عشر"), "11");
});

test("flood limits are serialized with advisory locks (salon/phone/IP/account/AI)", () => {
  for (const key of [
    "menuun:salon-limit:", "menuun:booking:salon:", "menuun:booking:phone:",
    "menuun:booking:ip:", "menuun:ai:salon:", "menuun:ai:ip:",
  ]) assert.ok(sql.includes(`hashtextextended('${key}`), key);
  assert.ok((sql.match(/pg_advisory_xact_lock/g) || []).length >= 6);
});

test("AI claim inserts nothing on rejection and record needs the claim token", () => {
  assert.doesNotMatch(sql, /values \(v_salon_id, 'capped'\)/);
  assert.match(sql, /outcome <> 'capped'/);
  assert.match(sql, /record_token/);
  assert.match(sql, /record_token_hash = encode/);
  assert.match(sql, /menuun:ai:ip:/); // per-IP cap inside the RPC
  const route = read("app/api/public-salon-assistant/route.ts");
  assert.match(route, /p_record_token: recordToken/);
  assert.match(route, /p_attempts: attempts/);
  // Batch 7: availability path also records (answered/fallback) — but
  // never one record per rejected provider attempt.
  assert.ok((route.match(/await recordUsage\(/g) || []).length >= 2);
  assert.doesNotMatch(route, /recordUsage\(provider\.name, "rejected"\)/);
});

test("media read policy is bound to a public active record or reference", () => {
  assert.match(sql, /is_public_media_object/);
  assert.match(sql, /m\.is_public and m\.is_active/);
  assert.match(sql, /m\.storage_path = p_name/);
  assert.match(sql, /using \(private\.is_public_media_object\(bucket_id, name\)\)/);
  const hero = read("app/owner/hero-video-editor.tsx");
  assert.match(hero, /crypto\.randomUUID\(\)/);
  assert.doesNotMatch(hero, /Date\.now\(\)/);
});

test("phone normalization and salted IP hashing", () => {
  assert.match(sql, /normalize_phone/);
  assert.match(sql, /\^00966\[0-9\]\{9\}\$/);
  assert.match(sql, /rate_limit_config/);
  assert.match(sql, /ip_hash_salt/);
  assert.match(sql, /pg_catalog\.sha256/);
  assert.doesNotMatch(sql, /md5\(/);
});

test("media consent columns are not exposed to anon; only owner grants consent", () => {
  assert.match(sql, /revoke select on public\.salons from anon, authenticated/);
  const anonGrant = sql.match(/grant select \(([\s\S]*?)\) on public\.salons to anon;/)[1];
  assert.doesNotMatch(anonGrant, /media_consent/);
  const authGrant = sql.match(/grant select \(([\s\S]*?)\) on public\.salons to authenticated;/)[1];
  assert.match(authGrant, /media_consent_at/);
  assert.doesNotMatch(authGrant, /media_consent_by/);
  assert.match(sql, /MEDIA_CONSENT_OWNER_REQUIRED/);
  // Unpublish clears consent so republish needs a fresh owner consent.
  assert.match(sql, /media_consent_at = null,\s*\n\s*media_consent_by = null/);
});

test("DB readiness matches UI: inactive, reserved slug, closes after opens", () => {
  assert.match(sql, /'inactive'/);
  assert.match(sql, /h\.closes_at > h\.opens_at/);
  const ready = {
    salon: { name_ar: "صالون النخبة", slug: "elite", is_active: true, phone: "1", address_ar: "الرياض", logo_url: "x" },
    services: [{ is_active: true }], team: [{ is_active: true }],
    hours: [{ is_closed: false, opens_at: "10:00", closes_at: "22:00" }],
  };
  assert.equal(evaluatePublishReadiness(ready).canPublish, true);
  assert.ok(evaluatePublishReadiness({ ...ready, salon: { ...ready.salon, is_active: false } })
    .blockers.includes("inactive"));
  assert.ok(evaluatePublishReadiness({ ...ready, hours: [{ is_closed: false, opens_at: "22:00", closes_at: "10:00" }] })
    .blockers.includes("hours"));
});

test("publish fails closed before the migration (no legacy RPC fallback)", () => {
  const panel = read("app/owner/publish-panel.tsx");
  assert.doesNotMatch(panel, /Pre-migration fallback/);
  assert.equal((panel.match(/db\.rpc\("publish_salon_site"/g) || []).length, 1);
  // Notice copy lives in lib/publish-notice.mjs (bilingual, localized at render).
  assert.match(read("lib/publish-notice.mjs"), /لم يُنشر شيء/);
  assert.match(panel, /publishErrorNotice/);
});

test("OG and JSON-LD carry no raw or expiring signed media image", () => {
  // Salon media lives in private buckets: a raw stored URL is dead and a
  // signed URL expires, so metadata honestly omits the image (the platform
  // wordmark must not be injected into salon templates either).
  const page = (read("app/s/[slug]/page.tsx") + read("app/s/[slug]/public-salon-view.tsx"));
  assert.doesNotMatch(page, /images:result\.salon\.logo_url/);
  assert.doesNotMatch(page, /image: logoUrl/);
  assert.doesNotMatch(page, /openGraph:\{[^}]*images:/);
});

test("migration is re-runnable and owner trigger covers DELETE", () => {
  for (const name of ["insert", "update", "delete"]) {
    assert.match(sql, new RegExp(`drop policy if exists salon_members_${name}_owner`));
  }
  assert.match(sql, /before insert or update or delete on public\.salon_members/);
  assert.match(sql, /tg_op = 'DELETE'/);
  assert.match(sql, /drop policy if exists salon_public_media_published_read/);
});

test("expired pending requests show as expired in the owner panel", () => {
  const owner = read("app/owner/page.tsx");
  assert.match(owner, /isExpiredPending/);
  assert.match(owner, /منتهي/);
  assert.match(owner, /created_at,status/);
});

test("docs state the live domain and migration-before-deploy rule", () => {
  // Domain attached and live since 2026-12-30 (readiness close); the
  // surviving contract is migration-before-deploy + marker verification.
  assert.match(read("README.md"), /salon\.menuun\.com/);
  assert.match(read("README.md"), /[Dd]o not deploy code that depends on a migration/);
  assert.match(read("PROJECT_STATE.md"), /LIVE at salon\.menuun\.com/);
});
