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
export const cairo = Cairo({
  subsets: ["arabic", "latin"],
  weight: ["600", "700", "800"],
  display: "swap",
  preload: true,
  variable: "--font-display-ar",
});

export const plexArabic = IBM_Plex_Sans_Arabic({
  subsets: ["arabic"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
  preload: true,
  variable: "--font-ui-ar",
});

export const manrope = Manrope({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  display: "swap",
  preload: true,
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
  plexArabic.variable,
  manrope.variable,
  notoNaskh.variable,
  fraunces.variable,
].join(" ");
