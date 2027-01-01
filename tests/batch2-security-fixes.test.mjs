import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { localizeNotification } from "../app/owner/notification-localization.mjs";

const root = new URL("..", import.meta.url).pathname;
const read = (rel) => readFileSync(join(root, rel), "utf8");
const page = read("app/owner/page.tsx");
const stats = read("app/owner/notifications-stats.tsx");
const media = read("app/owner/media-editor.tsx");

test("new notification kinds localize from payload in both languages", () => {
  assert.deepEqual(
    localizeNotification({ kind: "team_invitation_accepted", payload: { role: "specialist" } }, "ar"),
    { title: "انضم عضو جديد إلى الفريق", body: "قبل عضو جديد دعوة الانضمام بدور: مختص." },
  );
  assert.deepEqual(
    localizeNotification({ kind: "team_invitation_accepted", payload: { role: "receptionist" } }, "en"),
    { title: "New team member joined", body: "A new member accepted the invitation as: Receptionist." },
  );
  assert.deepEqual(
    localizeNotification({ kind: "team_role_changed", payload: { old_role: "receptionist", new_role: "manager" } }, "ar"),
    { title: "تغيّر دورك في الفريق", body: "أصبح دورك: مدير (كان: موظف استقبال)." },
  );
  assert.deepEqual(
    localizeNotification({ kind: "team_role_changed", payload: { old_role: "manager", new_role: "specialist" } }, "en"),
    { title: "Your team role changed", body: "Your role is now: Specialist (was: Manager)." },
  );
  assert.deepEqual(
    localizeNotification({ kind: "slug_changed", payload: { old_slug: "old-salon", new_slug: "new-salon" } }, "ar"),
    { title: "تغيّر رابط الصالون", body: "الرابط الجديد: /s/new-salon (كان: /s/old-salon، ويبقى الرابط القديم محوَّلاً إليه)." },
  );
  assert.deepEqual(
    localizeNotification({ kind: "slug_changed", payload: { old_slug: "old-salon", new_slug: "new-salon" } }, "en"),
    { title: "Salon link changed", body: "The new link is /s/new-salon (was /s/old-salon, which keeps redirecting to it)." },
  );
});

test("new notification kinds degrade safely without a usable payload", () => {
  for (const kind of ["team_invitation_accepted", "team_role_changed", "slug_changed"]) {
    for (const locale of ["ar", "en"]) {
      const copy = localizeNotification({ kind, payload: {}, title: kind, body: kind }, locale);
      assert.ok(copy.title && copy.title !== kind, `${kind}/${locale} title`);
      assert.ok(copy.body && copy.body !== kind, `${kind}/${locale} body`);
    }
  }
  // Arbitrary stored payload text is never echoed into copy.
  const evil = localizeNotification(
    { kind: "slug_changed", payload: { old_slug: "x", new_slug: "<script>alert(1)</script>" } },
    "en",
  );
  assert.ok(!evil.body.includes("<script>"));
  const evilRole = localizeNotification(
    { kind: "team_role_changed", payload: { new_role: "owner<script>" } },
    "ar",
  );
  assert.ok(!evilRole.body.includes("<script>"));
});

test("notifications-stats knows the new kinds and has no appointments Realtime", () => {
  for (const kind of ["team_invitation_accepted", "team_role_changed", "slug_changed"]) {
    assert.ok(stats.includes(`item.kind === "${kind}"`), `stats knows ${kind}`);
  }
  assert.ok(!stats.includes('table:"appointments"'), "no appointments realtime subscription");
  assert.ok(stats.includes('table:"notifications"'), "notifications realtime stays");
  // Polling is unconditional (visible tab), not gated on realtime health.
  assert.ok(!stats.includes("realtimeReady"), "poll not gated on realtimeReady");
  assert.match(stats, /setInterval\(\(\) => \{ if \(document\.visibilityState === "visible"\)/);
});

test("studio language toggle persists locale via set_my_locale, silently pre-migration", () => {
  assert.ok(page.includes('db?.rpc("set_my_locale", { p_locale: next })'));
  assert.match(page, /set_my_locale[\s\S]{0,120}\.then\(\(\) => \{\}, \(\) => \{\}\)/);
});

test("complete dialog: no payment UI for specialists, payments unproven by default", () => {
  assert.ok(page.includes("useState(false)") && page.includes("const [paymentsAvailable, setPaymentsAvailable] = useState(false);"));
  assert.ok(!page.includes("useState(true);\n  const [businessHours"), "paymentsAvailable must not start true");
  assert.ok(page.includes('const canPay = !supportMode && role !== "specialist" &&'));
  assert.ok(page.includes("canPay={canPay}"), "dialog receives canPay");
  const complete = page.slice(page.indexOf('if (dialog.type === "complete")'), page.indexOf('return (\n    <Dialog title={t.paymentTitle}'));
  assert.ok(complete.includes("{canPay && (paymentsAvailable ? ("), "payment fields gated on canPay");
  assert.ok(complete.includes("{canPay && ("), "complete-and-pay button gated on canPay");
  assert.ok(complete.includes("canPay ? t.completeOnly : t.complete"), "specialist gets a plain complete button");
});

test("IdentitySection reports saved state only after the write succeeds", () => {
  const identity = page.slice(page.indexOf("function IdentitySection"), page.indexOf("function SlugSection"));
  const errorBranch = identity.indexOf("if (extrasError || !extrasData)");
  const extrasSaved = identity.indexOf("onSaved(p, {");
  assert.ok(errorBranch >= 0 && extrasSaved > errorBranch, "extras onSaved only in the success branch");
  assert.ok(identity.includes("onSaved(p);"), "name-only patch on partial failure");
  // Raw pre-migration permission denied becomes the honest batch-2 message.
  assert.ok(page.includes("function isBatch2BackendError"));
  assert.ok(page.includes('error.code === "42501"'));
  assert.ok(identity.includes("isBatch2BackendError(extrasError) ? t.batch2"));
});

test("appointments load is windowed so upcoming rows cannot be crowded out", () => {
  // H2 (batch 8): upcoming+pending load separately from capped
  // history, with a visible truncation notice — never silent.
  assert.match(page, /status\.eq\.pending/);
  assert.match(page, /appointmentsTruncated/);
  assert.ok(!page.includes('.order("starts_at").limit(200)'), "old unbounded-history cap gone");
});

test("media-editor edits X and YouTube with a pre-migration fallback", () => {
  assert.ok(media.includes('name="x_url"'));
  assert.ok(media.includes('name="youtube_url"'));
  assert.ok(media.includes("x_url,youtube_url"), "reads the new columns");
  assert.ok(media.includes("extendedLinksAvailable"), "fallback state");
  assert.match(media, /\/x_url\|youtube_url\/\.test\(socialResult\.error\.message/);
  assert.ok(media.includes("payload.x_url = normalizeUrl(links.x_url)"));
  assert.ok(media.includes("payload.youtube_url = normalizeUrl(links.youtube_url)"));
  assert.ok(media.includes("legacyPayload"), "save retries without the new columns");
});
