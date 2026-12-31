import type { Metadata } from "next";
import { cookies } from "next/headers";
import QueueDisplay from "./queue-display";
import { isQueueTokenShape } from "@/lib/queue-display.mjs";

// Queue display (waiting-room TV). The token in the URL is the only
// credential: never index it, never cache it, never leak it via
// Referer. The shell carries no queue data; everything loads
// client-side through the token RPC, whose payload is privacy-
// projected in the database (short code / first name only).
export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  title: "لوحة الدور — Menuun",
  description: "شاشة عرض دور الانتظار في الصالون.",
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: { index: false, follow: false, noimageindex: true },
  },
  referrer: "no-referrer",
  alternates: { canonical: null },
  openGraph: {
    title: "لوحة الدور — Menuun",
    description: "شاشة عرض دور الانتظار في الصالون.",
    type: "website",
    images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: "Menuun" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "لوحة الدور — Menuun",
    description: "شاشة عرض دور الانتظار في الصالون.",
    images: ["/opengraph-image"],
  },
};

export default async function QueueDisplayPage({
  params, searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ lang?: string }>;
}) {
  const [{ token }, search, cookieStore] = await Promise.all([
    params, searchParams, cookies(),
  ]);
  const lang = search?.lang === "en" ||
    (!search?.lang && cookieStore.get("menuun-locale")?.value === "en")
    ? "en" : "ar";
  // Validate the token shape before decoding: anything that is not a
  // 43-char base64url token renders the invalid-link state with no
  // server call at all.
  let safeToken = "";
  try {
    const decoded = decodeURIComponent(token);
    if (isQueueTokenShape(decoded)) safeToken = decoded;
  } catch { safeToken = ""; }
  return <QueueDisplay token={safeToken} initialLang={lang} />;
}
