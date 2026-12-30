import type { Metadata } from "next";
import LegalPage from "@/app/components/legal-page";
import { REFUNDS } from "@/app/components/legal-content";

export const metadata: Metadata = {
  title: "سياسة الاسترداد والإلغاء | Refund & cancellation — Menuun",
  description: "استرداد اشتراك Menuun المدفوع بتحويل بنكي: كامل قبل التفعيل وخلال أول 7 أيام، وإلغاء تجديد بلا رسوم.",
};

export default async function RefundsPage({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string }>;
}) {
  const english = (await searchParams)?.lang === "en";
  return (
    <LegalPage
      doc={english ? REFUNDS.en : REFUNDS.ar}
      english={english}
      path="/refunds/"
    />
  );
}
