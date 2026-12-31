// Shared Open Graph rendering (1200x630). Server-only: signed media
// URLs are consumed here and never appear in any output — only
// pixels leave. Arabic text uses the bundled Cairo/IBM Plex TTFs so
// names render shaped with no runtime font request.
import { ImageResponse } from "next/og";
import { CAIRO_BOLD_B64, PLEX_ARABIC_SEMIBOLD_B64 } from "@/lib/og-fonts-data";

export const OG_SIZE = { width: 1200, height: 630 };
export const OG_CACHE_HEADERS = {
  "Cache-Control":
    "public, max-age=300, s-maxage=300, stale-while-revalidate=3600",
};

// Fonts ride as Base64 text (lib/og-fonts-data.ts) because the
// snapshot push channel is text-only; decoded once, server-side.
let fontsCache: { name: string; data: Buffer; weight: 700 }[] | null = null;
function loadFonts() {
  fontsCache ??= [
    { name: "Cairo", data: Buffer.from(CAIRO_BOLD_B64, "base64"), weight: 700 as const },
    { name: "IBM Plex Sans Arabic", data: Buffer.from(PLEX_ARABIC_SEMIBOLD_B64, "base64"), weight: 700 as const },
  ];
  return Promise.resolve(fontsCache);
}


// Satori lays text out LTR: Arabic word order comes out reversed.
// Render Arabic runs as a wrapping row-reverse of word spans so the
// visual order reads correctly right-to-left.
function OgText({ text, style }: {
  text: string; style: Record<string, unknown>;
}) {
  const arabic = /[\u0600-\u06FF]/.test(text);
  if (!arabic) return <div style={style}>{text}</div>;
  return (
    <div style={{
      ...style, display: "flex", flexDirection: "row-reverse",
      flexWrap: "wrap", columnGap: 10, rowGap: 4, justifyContent: "flex-start",
    }}>
      {text.split(/\s+/).filter(Boolean).map((word, i) => (
        <span key={i} style={{ display: "flex" }}>{word}</span>
      ))}
    </div>
  );
}

export async function renderOgImage(options: {
  title: string;
  subtitle?: string | null;
  imageUrl?: string | null;
  imageFit?: "cover" | "contain";
  accent?: string | null;
}) {
  const fonts = await loadFonts();
  const accent = /^#[0-9a-fA-F]{6}$/.test(options.accent || "")
    ? options.accent! : "#FB5817";
  const title = options.title.slice(0, 80);
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%", height: "100%", display: "flex",
          background: "#102A22", color: "#F6F1E7",
          fontFamily: "Cairo, IBM Plex Sans Arabic, sans-serif",
        }}
      >
        <div style={{
          flex: 1, display: "flex", flexDirection: "column",
          justifyContent: "center", padding: "64px 56px", gap: 22,
        }}>
          <div style={{
            display: "flex", alignItems: "center", gap: 12,
            fontSize: 26, letterSpacing: 2, color: "#D9D2BF",
          }}>
            <span style={{
              width: 16, height: 16, borderRadius: 999,
              background: accent, display: "flex",
            }} />
            <span>Menuun · صالونات</span>
          </div>
          <OgText text={title} style={{
            fontSize: title.length > 28 ? 56 : 72, fontWeight: 700,
            lineHeight: 1.25, display: "flex",
          }} />
          {options.subtitle ? (
            <OgText text={options.subtitle.slice(0, 90)} style={{
              fontSize: 34, color: "#D9D2BF", display: "flex",
            }} />
          ) : null}
          <div style={{
            marginTop: 18, width: 120, height: 8, borderRadius: 999,
            background: accent, display: "flex",
          }} />
        </div>
        {options.imageUrl ? (
          <div style={{
            width: 520, height: "100%", display: "flex",
            // Logo (contain) sits on a split dark/cream panel so a
            // white/transparent logo never vanishes on light, nor a
            // dark logo on dark.
            background: options.imageFit === "contain"
              ? "linear-gradient(180deg, #102A22 50%, #F6F1E7 50%)"
              : "#F6F1E7",
            alignItems: "center",
            justifyContent: "center", overflow: "hidden",
            padding: options.imageFit === "contain" ? 48 : 0,
          }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={options.imageUrl}
              alt=""
              width={520}
              height={630}
              style={{
                width: "100%", height: "100%",
                objectFit: options.imageFit || "cover",
              }}
            />
          </div>
        ) : (
          <div style={{
            width: 520, height: "100%", display: "flex",
            background: "#F6F1E7", alignItems: "center",
            justifyContent: "center", flexDirection: "column", gap: 8,
          }}>
            <div style={{
              fontSize: 96, fontWeight: 700, color: "#1F2022",
              display: "flex", letterSpacing: 1,
            }}>
              menuun
            </div>
          </div>
        )}
      </div>
    ),
    { ...OG_SIZE, fonts, headers: OG_CACHE_HEADERS },
  );
}
