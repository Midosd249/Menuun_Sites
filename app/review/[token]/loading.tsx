export default function Loading() {
  return (
    <main dir="rtl" lang="ar" role="status" aria-label="جارٍ التحميل" style={{
      minHeight: "50dvh", display: "grid", placeItems: "center", padding: 24,
    }}>
      <p style={{ fontSize: 18 }}>جارٍ التحميل…</p>
    </main>
  );
}
