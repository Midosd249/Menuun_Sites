import test from "node:test";
import assert from "node:assert/strict";
import {
  ratingSummary, loyaltyProgress, periodDelta, commissionFor, buildCsv, REVIEW_PUBLIC_THRESHOLD,
} from "../lib/batch8.mjs";
import { parseOwnerTab, ownerTabHref } from "../lib/owner-tabs.mjs";
import { visibleTabs } from "../lib/roles.mjs";

test("batch8 reviews: no public average below threshold", () => {
  assert.equal(REVIEW_PUBLIC_THRESHOLD, 3);
  const below = ratingSummary([5, 5]);
  assert.equal(below.publicReady, false);
  assert.equal(below.average, null);
  assert.equal(below.needed, 1);
  assert.equal(ratingSummary([5, 5, 5]).publicReady, true);
  const ready = ratingSummary([5, 5, 4, 5, 3, 9, -1]);
  assert.equal(ready.publicReady, true);
  assert.equal(ready.count, 5);
  assert.equal(ready.average, 4.4);
  assert.equal(ready.distribution.find((d) => d.star === 5).count, 3);
});

test("batch8 loyalty: progress, redeemable, remainder", () => {
  assert.deepEqual(loyaltyProgress(5, 6).remaining, 1);
  assert.equal(loyaltyProgress(6, 6).canRedeem, true);
  assert.equal(loyaltyProgress(13, 6).redeemable, 2);
  assert.equal(loyaltyProgress(13, 6).inCycle, 1);
  assert.equal(loyaltyProgress(-3, 0).balance, 0);
});

test("batch8 reports: delta is honest when previous is zero", () => {
  assert.equal(periodDelta(100, 0), null);
  assert.deepEqual(periodDelta(120, 100), { pct: 20, direction: "up" });
  assert.equal(periodDelta(90, 100).direction, "down");
});

test("batch8 commissions: only completed+collected rows count", () => {
  const result = commissionFor([
    { status: "completed", collectedSar: 1000 },
    { status: "completed", collectedSar: 500 },
    { status: "no_show", collectedSar: 800 },
    { status: "cancelled", collectedSar: 800 },
    { status: "completed", collectedSar: 0 },
  ], 20);
  assert.equal(result.appointments, 2);
  assert.equal(result.collectedSar, 1500);
  assert.equal(result.commissionSar, 300);
});

test("batch8: session packages are absent until their backend exists", () => {
  assert.equal(parseOwnerTab("?tab=growth&section=packages", "owner").section, null);
});

test("batch8 csv: BOM, quoting, formula-injection guard", () => {
  const csv = buildCsv(["الخدمة", "المحصّل"], [["قصّة, وتدرّج", 100], ["=SUM(A1)", 5], ['قال "مرحباً"', 3]]);
  assert.ok(csv.startsWith("﻿"));
  assert.ok(csv.includes('"قصّة, وتدرّج",100'));
  assert.ok(csv.includes("'=SUM(A1),5"));
  assert.ok(csv.includes('"قال ""مرحباً""",3'));
});

test("batch8 growth tab: deep links and role visibility", () => {
  assert.equal(parseOwnerTab("?tab=growth&section=reports", "owner").section, "reports");
  assert.equal(parseOwnerTab("?tab=growth&section=bogus", "owner").section, null);
  assert.equal(ownerTabHref("growth", { section: "loyalty" }), "/owner/?tab=growth&section=loyalty");
  assert.ok(visibleTabs("specialist").includes("growth"));
  assert.ok(visibleTabs("receptionist").includes("growth"));
});

test("marketing: every feature/proof item has an icon (page must not crash)", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
  const srcEn = await readFile(new URL("../app/home-copy-en.ts", import.meta.url), "utf8");
  const icons = src.match(/const featureIcons = \[([^\]]+)\]/)[1].split(",").filter((s) => s.trim()).length;
  const featureLists = [...(src + srcEn).matchAll(/features: \[([\s\S]*?)\n\s+\],/g)];
  assert.equal(featureLists.length, 2);
  for (const [, list] of featureLists) {
    const items = (list.match(/^\s+\["/gm) || []).length;
    assert.ok(icons >= items, `featureIcons ${icons} < features ${items}`);
  }
  assert.ok(src.includes("featureIcons[index] ?? BadgeCheck"));
});
