import type { Metadata } from "next";
import LegalPage from "@/app/components/legal-page";
import { TERMS } from "@/app/components/legal-content";

export const metadata: Metadata = {
  title: "شروط الاستخدام | Terms of use — Menuun",
  description: "شروط استخدام منصة Menuun لصالونات الحجز والمواعيد: التجربة والاشتراك والأسعار النهائية وحدود المسؤولية.",
};

export default async function TermsPage({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string }>;
}) {
  const english = (await searchParams)?.lang === "en";
  return (
    <LegalPage
      doc={english ? TERMS.en : TERMS.ar}
      english={english}
      path="/terms/"
    />
  );
}
