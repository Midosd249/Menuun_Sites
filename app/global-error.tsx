"use client";
export default function GlobalError({ reset }: { error: Error; reset: () => void }) {
  return (
    <html lang="ar" dir="rtl">
      <body style={{ fontFamily: "system-ui, sans-serif", textAlign: "center", padding: 40 }}>
        <h1>حدث خطأ غير متوقع</h1>
        <p>لم تُفقد بياناتك. أعد المحاولة.</p>
        <button type="button" onClick={reset}
          style={{ padding: "12px 28px", borderRadius: 999, minHeight: 48, cursor: "pointer" }}>
          إعادة المحاولة
        </button>
      </body>
    </html>
  );
}
