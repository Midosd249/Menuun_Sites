import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const view = readFileSync("app/s/[slug]/public-salon-view.tsx", "utf8");
const css = readFileSync("app/s/[slug]/public-salon.module.css", "utf8");
const picker = readFileSync("app/owner/template-picker.tsx", "utf8");
const media = readFileSync("app/owner/media-editor.tsx", "utf8");

test("templates reborn: new names, pearl women-only, keys unchanged", () => {
  assert.match(picker, /id: "rose", name: "النصل — The Blade"/);
  assert.match(picker, /id: "oasis", name: "لؤلؤة — Lulua", label: "للصالونات النسائية فقط"/);
  assert.match(picker, /id: "atelier", name: "المسرح — The Stage"/);
  assert.match(picker, /id: "majlis"/);
});

test("logo always fills its plate with cover in every template", () => {
  assert.match(css, /\.mastheadPlate img\{[^}]*object-fit:cover/);
  assert.match(css, /\.majlisLogoPlate img\{width:100%;max-width:none;[^}]*object-fit:cover/);
  for (const f of ["blade", "pearl", "stage"]) {
    const tpl = readFileSync(`app/s/[slug]/${f}.css`, "utf8");
    assert.match(tpl, /mastheadPlate/, f);
    assert.match(tpl, /object-fit:\s*cover/, f);
  }
  assert.match(view, /styles\.mastheadPlate/);
});

test("logo upload guidance for future clients", () => {
  assert.match(media, /1600×600/);
  assert.match(media, /تملأ لوحة الهوية كاملة/);
  assert.match(media, /transparent PNG preferred/);
});
