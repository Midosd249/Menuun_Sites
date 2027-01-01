import type { Metadata } from "next";
import { safeRedirectPath } from "@/lib/auth/redirect.mjs";
import ConfirmedView, { type ConfirmedStatus } from "./confirmed-view";

export const metadata: Metadata = {
  title: "تأكيد البريد | Menuun",
  description: "تأكيد بريدك الإلكتروني في Menuun ومتابعة تفعيل صالونك.",
  robots: { index: false, follow: false },
};

type ConfirmedSearchParams = {
  status?: string;
  flow?: string;
  next?: string | string[];
  lang?: string;
};

export default async function ConfirmedPage({
  searchParams,
}: {
  searchParams: Promise<ConfirmedSearchParams>;
}) {
  const params = await searchParams;
  const status: ConfirmedStatus =
    params.status === "success" || params.status === "expired"
      ? params.status
      : "invalid";
  const flow = params.flow === "recovery" ? "recovery" : "signup";
  const candidate = Array.isArray(params.next) ? params.next[0] : params.next;
  const nextPath = safeRedirectPath(candidate, "/owner/");
  return (
    <ConfirmedView
      status={status}
      flow={flow}
      nextPath={nextPath}
      initialLang={params.lang === "en" ? "en" : "ar"}
    />
  );
}
