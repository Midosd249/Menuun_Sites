// Automated WCAG contrast gate for the text/background pairs that actually
// ship on the marketing page, the four salon templates and the studio.
// Run: node scripts/check-contrast.mjs  (exit 1 on any failure)
// The pairs mirror the audit of 2026-12-30, including the 1.07:1 hours
// heading that was invisible on the live Forge template.

export const CONTRAST_PAIRS = [
  // Marketing (app/globals.css)
  { label: "marketing body", fg: "#20231d", bg: "#f7f6f1", min: 4.5 },
  { label: "marketing nav link", fg: "#60645b", bg: "#f7f6f1", min: 4.5 },
  { label: "marketing eyebrow", fg: "#52715f", bg: "#f7f6f1", min: 4.5 },
  { label: "marketing hero description", fg: "#6b7066", bg: "#f7f6f1", min: 4.5 },
  { label: "marketing muted", fg: "#5f6459", bg: "#f7f6f1", min: 4.5 },
  { label: "marketing muted on white", fg: "#5f6459", bg: "#ffffff", min: 4.5 },
  { label: "marketing muted on faq", fg: "#5f6459", bg: "#f0efe7", min: 4.5 },
  { label: "marketing primary button", fg: "#ffffff", bg: "#183d31", min: 4.5 },
  { label: "marketing oasis template label", fg: "#425c3d", bg: "#e6e9dc", min: 4.5 },
  // Atelier template (dark)
  { label: "atelier body", fg: "#ece9df", bg: "#171815", min: 4.5 },
  { label: "atelier accent", fg: "#d3f36b", bg: "#171815", min: 4.5 },
  { label: "atelier muted", fg: "#a9a69c", bg: "#171815", min: 4.5 },
  { label: "atelier faint", fg: "#8e9086", bg: "#171815", min: 4.5 },
  { label: "atelier info heading", fg: "#171815", bg: "#e9e5dc", min: 4.5 },
  { label: "atelier info text", fg: "#5d6258", bg: "#e9e5dc", min: 4.5 },
  { label: "atelier info eyebrow", fg: "#4d6a38", bg: "#e9e5dc", min: 4.5 },
  // Oasis template (light)
  { label: "oasis body", fg: "#252c25", bg: "#f3f0e6", min: 4.5 },
  { label: "oasis accent text", fg: "#526d4c", bg: "#f3f0e6", min: 4.5 },
  { label: "oasis primary button", fg: "#fffdf7", bg: "#526d4c", min: 4.5 },
  // Forge Men template (charcoal/copper)
  { label: "forge body", fg: "#f2eee4", bg: "#202421", min: 4.5 },
  { label: "forge muted", fg: "#b8b8aa", bg: "#202421", min: 4.5 },
  { label: "forge secondary text", fg: "#c0c0b4", bg: "#202421", min: 4.5 },
  { label: "forge eyebrow copper", fg: "#c58b63", bg: "#202421", min: 4.5 },
  { label: "forge action copper", fg: "#d29a70", bg: "#202421", min: 4.5 },
  { label: "forge primary button", fg: "#202421", bg: "#c58b63", min: 4.5 },
  { label: "forge hours heading (was 1.07:1)", fg: "#252823", bg: "#ebe6dc", min: 4.5 },
  { label: "forge info text", fg: "#5d6258", bg: "#ebe6dc", min: 4.5 },
  { label: "forge info eyebrow", fg: "#526b4a", bg: "#ebe6dc", min: 4.5 },
  // Batch-1 visual QA: empty-hours text on the light hours card,
  // location eyebrow ("موقعنا"), identity-card caption (was dimmed by overlay)
  { label: "atelier hours empty state", fg: "#5d6258", bg: "#f1eee5", min: 4.5 },
  { label: "forge hours empty state (was 1.63:1)", fg: "#5d6258", bg: "#f5f1e8", min: 4.5 },
  { label: "oasis hours empty state", fg: "#5d6258", bg: "#f5f5ed", min: 4.5 },
  { label: "atelier location eyebrow (was 1.01:1)", fg: "#4d6a38", bg: "#e9e5dc", min: 4.5 },
  { label: "oasis location eyebrow", fg: "#526d4c", bg: "#f3f0e6", min: 4.5 },
  { label: "forge location eyebrow", fg: "#d29a70", bg: "#252a26", min: 4.5 },
  { label: "atelier identity caption", fg: "#c9c6bc", bg: "#292a22", min: 4.5 },
  { label: "forge identity caption", fg: "#ddd3bf", bg: "#343a33", min: 4.5 },
  { label: "oasis identity caption", fg: "#43543f", bg: "#c9d0c0", min: 4.5 },
  // QR panel
  { label: "qr panel text", fg: "#20221b", bg: "#f0ede5", min: 4.5 },
  { label: "qr panel muted", fg: "#64665d", bg: "#f0ede5", min: 4.5 },
  // Batch 8 (pine/bone/brass)
  { label: "batch8 body on card", fg: "#20231d", bg: "#fffcf5", min: 4.5 },
  { label: "batch8 muted on card", fg: "#5f6459", bg: "#fffcf5", min: 4.5 },
  { label: "batch8 pine heading on card", fg: "#183d31", bg: "#fffcf5", min: 4.5 },
  { label: "batch8 brass on card", fg: "#7a4d0e", bg: "#fffcf5", min: 4.5 },
  { label: "batch8 brass badge", fg: "#7a4d0e", bg: "#fbf0da", min: 4.5 },
  { label: "batch8 white on pine", fg: "#ffffff", bg: "#183d31", min: 4.5 },
  { label: "batch8 bone on pine", fg: "#f7f6f1", bg: "#183d31", min: 4.5 },
  { label: "batch8 pine-card muted", fg: "#d8e2d4", bg: "#183d31", min: 4.5 },
  { label: "batch8 lime on pine", fg: "#d5f278", bg: "#183d31", min: 4.5 },
  { label: "batch8 pine on lime", fg: "#183d31", bg: "#d5f278", min: 4.5 },
  { label: "batch8 ok badge", fg: "#1f5c3d", bg: "#e2f0e4", min: 4.5 },
  { label: "batch8 danger badge", fg: "#9c3427", bg: "#fbe9e4", min: 4.5 },
  { label: "batch8 danger on white", fg: "#9c3427", bg: "#ffffff", min: 4.5 },
  // Audit 2026-12-30: public reviews panel (own bone surface on all
  // templates; was pine-on-dark 1.4:1), location/info per template,
  // Oasis secondary text, stars, studio slug strip, subscription hints.
  { label: "reviews heading on panel", fg: "#183d31", bg: "#f7f6f1", min: 4.5 },
  { label: "reviews muted on panel", fg: "#5f6459", bg: "#f7f6f1", min: 4.5 },
  { label: "reviews eyebrow on panel", fg: "#7a4d0e", bg: "#f7f6f1", min: 4.5 },
  { label: "reviews body on card", fg: "#20231d", bg: "#fffcf5", min: 4.5 },
  { label: "reviews muted on card", fg: "#5f6459", bg: "#fffcf5", min: 4.5 },
  { label: "star off on card (was 2.42:1)", fg: "#6f7264", bg: "#fffcf5", min: 4.5 },
  { label: "star pick off on white (was 2.77:1)", fg: "#6b6e60", bg: "#ffffff", min: 4.5 },
  { label: "forge location heading", fg: "#17211B", bg: "#F2EDE0", min: 4.5 },
  { label: "forge location text", fg: "#46523F", bg: "#F2EDE0", min: 4.5 },
  { label: "forge location eyebrow", fg: "#1E4D3B", bg: "#F2EDE0", min: 4.5 },
  { label: "atelier location heading", fg: "#2A2118", bg: "#F4EFE3", min: 4.5 },
  { label: "atelier location text", fg: "#5C5142", bg: "#F4EFE3", min: 4.5 },
  { label: "atelier location eyebrow", fg: "#8A5A2B", bg: "#F4EFE3", min: 4.5 },
  { label: "oasis location heading", fg: "#26332A", bg: "#EFE9DC", min: 4.5 },
  { label: "oasis location text", fg: "#4E5D50", bg: "#EFE9DC", min: 4.5 },
  { label: "oasis location eyebrow", fg: "#8A4F3A", bg: "#EFE9DC", min: 4.5 },
  { label: "oasis muted on bg", fg: "#4E5D50", bg: "#F4EFE3", min: 4.5 },
  { label: "oasis muted on surface", fg: "#4E5D50", bg: "#FFFCF5", min: 4.5 },
  { label: "oasis eyebrow clay on bg", fg: "#8A4F3A", bg: "#F4EFE3", min: 4.5 },
  { label: "oasis accent on bg", fg: "#405C46", bg: "#F4EFE3", min: 4.5 },
  { label: "forge muted on bg", fg: "#B9C0B2", bg: "#101613", min: 4.5 },
  { label: "forge muted on surface", fg: "#B9C0B2", bg: "#171E1A", min: 4.5 },
  { label: "atelier muted on bg", fg: "#C9BFA9", bg: "#211D19", min: 4.5 },
  { label: "atelier muted on surface", fg: "#C9BFA9", bg: "#2A251F", min: 4.5 },
  { label: "atelier accent on surface", fg: "#E0A878", bg: "#2A251F", min: 4.5 },
  { label: "studio slug on dark strip (was 2.38:1)", fg: "#C4C9BC", bg: "#102A22", min: 4.5 },
  { label: "subscription hint on white (was 3.2:1)", fg: "#5f6459", bg: "#ffffff", min: 4.5 },
  // Majlis premium template (stone ivory / warm charcoal / palm / copper)
  { label: "majlis body on bg", fg: "#1C1A17", bg: "#F3EEE6", min: 4.5 },
  { label: "majlis body on surface", fg: "#1C1A17", bg: "#FBF8F1", min: 4.5 },
  { label: "majlis muted on bg", fg: "#57534A", bg: "#F3EEE6", min: 4.5 },
  { label: "majlis muted on surface", fg: "#57534A", bg: "#FBF8F1", min: 4.5 },
  { label: "majlis muted on surface-2", fg: "#57534A", bg: "#EAE2D2", min: 4.5 },
  { label: "majlis palm text on bg", fg: "#24382E", bg: "#F3EEE6", min: 4.5 },
  { label: "majlis primary button", fg: "#F3EEE6", bg: "#24382E", min: 4.5 },
  { label: "majlis copper eyebrow on bg", fg: "#7C4F28", bg: "#F3EEE6", min: 4.5 },
  { label: "majlis copper on surface", fg: "#7C4F28", bg: "#FBF8F1", min: 4.5 },
  { label: "majlis copper on surface-2", fg: "#7C4F28", bg: "#EAE2D2", min: 4.5 },
  { label: "majlis info muted on palm", fg: "#D9D2BF", bg: "#24382E", min: 4.5 },
  { label: "majlis topline on palm", fg: "#E8DFC9", bg: "#24382E", min: 4.5 },
  { label: "majlis copper-on-dark eyebrow on palm", fg: "#C89B6A", bg: "#24382E", min: 4.5 },
  { label: "majlis booking error", fg: "#9C3427", bg: "#FBE9E4", min: 4.5 },
  { label: "majlis disabled submit", fg: "#5B665C", bg: "#E8E3D6", min: 4.5 },
  // Majlis reviews variant (batch8 .majlisPanel on stone ivory)
  { label: "majlis reviews body", fg: "#1C1A17", bg: "#FBF8F1", min: 4.5 },
  { label: "majlis reviews muted", fg: "#57534A", bg: "#FBF8F1", min: 4.5 },
  { label: "majlis reviews copper stars", fg: "#7C4F28", bg: "#FBF8F1", min: 4.5 },
  { label: "majlis reviews star off", fg: "#6F7264", bg: "#FBF8F1", min: 4.5 },
  { label: "majlis reviews reply", fg: "#1C1A17", bg: "#F3EEE6", min: 4.5 },
];

function luminance(hex) {
  const value = hex.replace("#", "");
  const channels = [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

export function contrastRatio(fg, bg) {
  const a = luminance(fg);
  const b = luminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let failures = 0;
  for (const pair of CONTRAST_PAIRS) {
    const ratio = contrastRatio(pair.fg, pair.bg);
    const ok = ratio >= pair.min;
    if (!ok) failures += 1;
    console.log(`${ok ? "PASS" : "FAIL"} ${pair.label}: ${pair.fg} on ${pair.bg} = ${ratio.toFixed(2)}:1 (min ${pair.min})`);
  }
  console.log(failures ? `${failures} contrast failure(s)` : `All ${CONTRAST_PAIRS.length} contrast pairs pass`);
  process.exit(failures ? 1 : 0);
}
