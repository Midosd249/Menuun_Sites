import type { Metadata } from "next";
import LegalPage from "@/app/components/legal-page";
import { PRIVACY } from "@/app/components/legal-content";

export const metadata: Metadata = {
  title: "سياسة الخصوصية | Privacy policy — Menuun",
  description: "ما تجمعه Menuun من بيانات ولماذا، وحقوقك وفق نظام حماية البيانات الشخصية السعودي.",
};

export default async function PrivacyPage({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string }>;
}) {
  const english = (await searchParams)?.lang === "en";
  return (
    <LegalPage
      doc={english ? PRIVACY.en : PRIVACY.ar}
      english={english}
      path="/privacy/"
    />
  );
}
