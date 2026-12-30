import test from "node:test";
import assert from "node:assert/strict";

// Live check is opt-in: set MENUUN_PUBLIC_COPY_URL to run it. The
// default suite must stay deterministic and offline.
const pageUrl = process.env.MENUUN_PUBLIC_COPY_URL || "";
const forbidden = /\bdemo\b|\blorem\b|\bplaceholder\b|تجريبي|تجريبية|نموذج|لوريم/i;
const stripUrls = value => value.replace(/https?:[/][/][^\s"'<>]+/gi, " ");

test("public page excludes demo copy from visible text, alt text, metadata, JSON-LD and comments", { skip: pageUrl ? false : "MENUUN_PUBLIC_COPY_URL not set (opt-in live check)" }, async () => {
  const response = await fetch(pageUrl, { signal: AbortSignal.timeout(15000) });
  assert.equal(response.status, 200, "public salon page should return HTTP 200");
  const html = await response.text();
  const comments = [...html.matchAll(/<!--[\s\S]*?-->/g)].map(match => match[0]).join(" ");
  const jsonLd = [...html.matchAll(/<script\b[^>]*type=["']application[/]ld[+]json["'][^>]*>([\s\S]*?)<[/]script>/gi)].map(match => match[1]).join(" ");
  const metadata = [...html.matchAll(/<title\b[^>]*>[\s\S]*?<[/]title>|<meta\b[^>]*>/gi)].map(match => match[0]).join(" ");
  const altText = [...html.matchAll(/\balt\s*=\s*(["'])(.*?)\1/gi)].map(match => match[2]).join(" ");
  const visible = html
    .replace(/<script\b(?![^>]*application[/]ld[+]json)[\s\S]*?<[/]script>/gi, " ")
    .replace(/<style\b[\s\S]*?<[/]style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, " ");
  for (const [section, value] of Object.entries({ visible, altText, metadata, jsonLd, comments })) {
    assert.doesNotMatch(stripUrls(value), forbidden, "forbidden copy found in " + section);
  }
});
