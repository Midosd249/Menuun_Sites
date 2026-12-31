import {
  Cairo,
  Fraunces,
  IBM_Plex_Sans_Arabic,
  Manrope,
  Noto_Naskh_Arabic,
} from "next/font/google";

// Batch 2 identity type system (approved spec). All fonts are self-hosted by
// next/font/google at build time — no runtime @import, no external requests.
// Arabic display: Cairo. Arabic UI: IBM Plex Sans Arabic. Latin UI/display:
// Manrope. Editorial serif accents (templates/marketing) load lazily.
//
// Preload budget: only the weights/subsets the Arabic-first pages
// actually paint first are preloaded — IBM Plex Sans Arabic 400
// (body/UI text) + 600 (buttons, nav, emphasis: the most-used
// first-paint weight) and Cairo 700 arabic subset only (display
// headings). The Cairo latin subset is NOT preloaded: Latin text
// paints in Manrope, and preloading Cairo-latin wasted ~15KB on
// every Arabic page. Every other weight/subset loads on demand
// with display:swap. Previously all Cairo/Plex/Manrope weights and
// subsets were preloaded (~228KiB competing with first paint).
// next/font preloads per font instance, so the preloaded weights are
// their own instances sharing the same CSS variables; the variable
// class must come from exactly one instance per family, so the
// preloaded instance owns the variable and the rest only contribute
// @font-face rules for their weights under the same family name.
export const cairo = Cairo({
  subsets: ["arabic"],
  weight: ["700"],
  display: "swap",
  preload: true,
  variable: "--font-display-ar",
});
export const cairoExtra = Cairo({
  subsets: ["arabic", "latin"],
  weight: ["600", "700", "800"],
  display: "swap",
  preload: false,
  // Same variable (not className): a className would set font-family
  // on <body> and fight globals.css. The variable class only
  // re-declares --font-display-ar with the same family name while
  // emitting the extra @font-face weights.
  variable: "--font-display-ar",
});

export const plexArabic = IBM_Plex_Sans_Arabic({
  subsets: ["arabic"],
  weight: ["400", "600"],
  display: "swap",
  preload: true,
  variable: "--font-ui-ar",
});
export const plexArabicExtra = IBM_Plex_Sans_Arabic({
  subsets: ["arabic"],
  weight: ["500", "700"],
  display: "swap",
  preload: false,
  variable: "--font-ui-ar",
});

export const manrope = Manrope({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  display: "swap",
  preload: false,
  variable: "--font-ui-en",
});

export const notoNaskh = Noto_Naskh_Arabic({
  subsets: ["arabic"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
  preload: false,
  variable: "--font-serif-ar",
});

export const fraunces = Fraunces({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
  preload: false,
  variable: "--font-serif-en",
});

export const fontVariables = [
  cairo.variable,
  cairoExtra.variable,
  plexArabic.variable,
  plexArabicExtra.variable,
  manrope.variable,
  notoNaskh.variable,
  fraunces.variable,
].join(" ");
