import { cookies } from "next/headers";

export const metadata = {
  title: "الصفحة غير موجودة",
  robots: { index: false, follow: false },
};

export default async function NotFound() {
  const english = (await cookies()).get("menuun-locale")?.value === "en";
  return (
    <main
      dir={english ? "ltr" : "rtl"}
      lang={english ? "en" : "ar"}
      style={{
        minHeight: "100vh", display: "grid", placeItems: "center",
        padding: "32px 20px", background: "#f7f6f1", color: "#20231d",
        fontFamily: "var(--font-cairo), sans-serif", textAlign: "center",
      }}
    >
      <div>
        <img
          src={english ? "/assets/brand/menuun/final/menuun-logo-en.svg" : "/assets/brand/menuun/final/menuun-logo-ar.svg"}
          alt="Menuun"
          style={{ width: 190, maxWidth: "70vw", height: "auto", margin: "0 auto 28px", display: "block" }}
        />
        <p style={{ fontSize: 13, letterSpacing: 2, color: "#52715f", margin: "0 0 10px", fontWeight: 700 }}>404</p>
        <h1 style={{ fontSize: 32, margin: "0 0 12px" }}>
          {english ? "Page not found" : "الصفحة غير موجودة"}
        </h1>
        <p style={{ fontSize: 15, lineHeight: 2, color: "#5f6459", margin: "0 auto 28px", maxWidth: 440 }}>
          {english
            ? "This page may have moved, or the salon link is not published yet. Check the link and try again."
            : "ربما نُقلت هذه الصفحة، أو أن رابط الصالون لم يُنشر بعد. تحقق من الرابط وحاول مرة أخرى."}
        </p>
        <a
          href="/"
          style={{
            display: "inline-block", padding: "13px 26px", borderRadius: 8,
            background: "#183d31", color: "#ffffff", fontWeight: 700,
            fontSize: 14, textDecoration: "none",
          }}
        >
          {english ? "Back to the homepage" : "العودة إلى الصفحة الرئيسية"}
        </a>
      </div>
    </main>
  );
}
