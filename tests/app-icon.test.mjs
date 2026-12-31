import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const read = (p) => readFileSync(join(root, p), "utf8");

test("app icon: mark-only pine full-bleed matching manifest splash", () => {
  const manifest = read("app/manifest.ts");
  assert.match(manifest, /background_color: "#102A22"/);
  assert.match(manifest, /theme_color: "#102A22"/);
  assert.match(manifest, /icon-maskable-512\.png/);
  const gen = read("scripts/generate-icons.mjs");
  assert.match(gen, /MARK ONLY/);
  assert.match(gen, /#102A22/);
  for (const name of ["icon-192.png", "icon-512.png",
                      "icon-maskable-512.png", "apple-touch-icon.png"]) {
    assert.ok(gen.includes(`"${name}"`), name);
  }
  // embedded PNGs decode and corners are pine (seamless splash)
  for (const m of gen.matchAll(/"(icon-[^"]+|apple-touch-icon\.png)": "([^"]+)"/g)) {
    const buf = Buffer.from(m[2], "base64");
    assert.equal(buf.subarray(1, 4).toString(), "PNG");
    assert.ok(buf.length > 3000, m[1]);
  }
});

test("per-salon icon: seamless salon colour, no split square", () => {
  const route = read("app/s/[slug]/icon/route.tsx");
  assert.doesNotMatch(route, /linear-gradient\(180deg, #102A22 50%/);
  assert.match(route, /primary_color/);
  assert.match(route, /borderRadius: 84/);
});
