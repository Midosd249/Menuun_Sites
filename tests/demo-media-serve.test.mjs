import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const route = readFileSync("app/api/demo-media/[file]/route.ts", "utf8");
const data = readFileSync("lib/demo-media-data.ts", "utf8");

test("demo media route serves only the allowlisted embedded assets", () => {
  assert.match(route, /DEMO_MEDIA\[file\]/);
  assert.match(route, /status: 404/);
  assert.match(route, /image\/webp/);
  assert.match(route, /immutable/);
  const files = readdirSync("public/assets/demo/atelier-09")
    .filter((f) => f.endsWith(".webp.b64"))
    .map((f) => f.slice(0, -4))
    .sort();
  assert.equal(files.length, 19);
  for (const name of files) {
    assert.ok(data.includes(JSON.stringify(name) + ":"), name);
  }
});
