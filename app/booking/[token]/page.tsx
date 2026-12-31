import type { Metadata } from "next";
import { cookies } from "next/headers";
import ManageBooking from "./manage-booking";
import { isManageTokenShape } from "@/lib/manage-link.mjs";

// Batch 4 — private manage link. The token in the URL is the credential:
// never index it, never cache it, never leak it via Referer. The page
// shell carries no appointment data; everything loads client-side
// through the token RPC so nothing private is in the HTML either.
export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  title: "موعدي — إدارة الحجز",
  description: "إدارة موعدك: عرض التفاصيل، إعادة الجدولة، أو الإلغاء دون حساب.",
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: { index: false, follow: false, noimageindex: true },
  },
  referrer: "no-referrer",
  alternates: { canonical: null },
  // Generic platform image only: no token, no salon, no appointment
  // data ever enters OG (a share_id was rejected — see docs/pwa-og.md).
  openGraph: {
    title: "موعدي — إدارة الحجز",
    description: "إدارة موعدك: عرض التفاصيل، إعادة الجدولة، أو الإلغاء دون حساب.",
    type: "website",
    images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: "Menuun" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "موعدي — إدارة الحجز",
    description: "إدارة موعدك: عرض التفاصيل، إعادة الجدولة، أو الإلغاء دون حساب.",
    images: ["/opengraph-image"],
  },
};

export default async function ManageBookingPage({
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
  // Validate the token shape BEFORE decoding: a malformed segment
  // (bad %-escapes, oversized junk) must not throw or reach the RPC.
  // Anything that is not exactly a 43-char base64url token renders
  // the invalid-link state with no server call at all.
  let safeToken = "";
  try {
    const decoded = decodeURIComponent(token);
    if (isManageTokenShape(decoded)) safeToken = decoded;
  } catch { safeToken = ""; }
  return <ManageBooking token={safeToken} initialLang={lang} />;
}
