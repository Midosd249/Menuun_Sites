import type { Metadata } from "next";
import ReviewTicket from "./review-ticket";

// Secure one-time review link (batch 8). Token validation, expiry and
// one-time use are enforced server-side by submit_review; the page
// itself reveals nothing about the appointment before submission.
// noindex + no-referrer: private links never enter search or leak.
export const metadata: Metadata = {
  title: "تقييم زيارتك | Menuun",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
export const dynamic = "force-dynamic";

export default async function ReviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ lang?: string }>;
}) {
  const [{ token }, search] = await Promise.all([params, searchParams]);
  const lang = search?.lang === "en" ? "en" : "ar";
  return <ReviewTicket lang={lang} token={token} />;
}
