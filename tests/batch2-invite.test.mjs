import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const page = readFileSync(join(root, "app/invite/page.tsx"), "utf8");

test("invite page: token comes from the URL hash, never the query string", () => {
  assert.match(page, /window\.location\.hash/);
  assert.match(page, /\^\[0-9a-f\]\{64\}\$/);
  assert.ok(!page.includes("searchParams"), "token must not ride in searchParams");
  assert.ok(!page.includes("useSearchParams"), "token must not ride in the query");
});

test("invite page: preview and accept go through the batch-2 RPCs", () => {
  assert.match(page, /rpc\("get_invitation_preview", \{ p_token: token \}\)/);
  assert.match(page, /rpc\("accept_salon_invitation", \{\s*p_token: token,?\s*\}\)/);
  assert.match(page, /createSupabaseBrowserClient/);
});

test("invite page: signed-out visitors get login/signup, then return", () => {
  assert.match(page, /href="\/login\/\?next=%2Finvite%2F"/);
  assert.match(page, /href="\/signup\/"/);
  // Token survives the sign-in round trip in this tab only.
  assert.match(page, /sessionStorage\.setItem\(STORAGE_KEY, token\)/);
  assert.match(page, /sessionStorage\.removeItem\(STORAGE_KEY\)/);
});

test("invite page: honest states, no claim an email was sent", () => {
  for (const status of ["invalid", "expired", "revoked", "accepted"]) {
    assert.ok(page.includes(`${status}:`), `status copy for ${status}`);
  }
  for (const code of [
    "ALREADY_MEMBER",
    "INVITATION_EMAIL_MISMATCH",
    "EMAIL_NOT_CONFIRMED",
    "INVITATION_EXPIRED",
    "BARBER_ALREADY_LINKED",
  ]) {
    assert.ok(page.includes(code), `error copy for ${code}`);
  }
  // Pre-migration the RPCs are missing: say so instead of pretending.
  assert.match(page, /PGRST202/);
  assert.match(page, /not activated yet/);
  assert.match(page, /غير مفعّلة بعد/);
  // Never claim an invitation email was sent.
  assert.ok(!/email (was|has been) sent/i.test(page));
  assert.ok(!/أرسلنا (لك )?بريد/.test(page));
  assert.ok(!/تم إرسال الدعوة/.test(page));
});

test("invite page: bilingual with direction switching", () => {
  assert.match(page, /dir=\{lang === "ar" \? "rtl" : "ltr"\}/);
  assert.match(page, /قبول الدعوة والانضمام/);
  assert.match(page, /Accept invitation and join/);
});
