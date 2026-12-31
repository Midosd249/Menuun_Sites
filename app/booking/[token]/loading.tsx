// Manage-booking skeleton: bone background, centred 560px ticket
// shell with a pine header card — the shape of the real page.
export default function Loading() {
  const block = (height: number, width = "100%") => ({
    height, width, borderRadius: 14, background: "rgba(24,61,49,0.10)",
  } as const);
  return (
    <main dir="rtl" lang="ar" role="status" aria-label="جارٍ تحميل موعدك"
      style={{ minHeight: "100dvh", background: "#f7f6f1", padding: "18px 16px 40px" }}>
      <style>{"@keyframes menuun-skel{0%,100%{opacity:.55}50%{opacity:1}}.menuun-skel{animation:menuun-skel 1.4s ease-in-out infinite}@media(prefers-reduced-motion:reduce){.menuun-skel{animation:none}}"}</style>
      <div aria-hidden="true" style={{ width: "min(560px,100%)", marginInline: "auto", display: "grid", gap: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div className="menuun-skel" style={block(40, "150px")} />
          <div className="menuun-skel" style={block(40, "90px")} />
        </div>
        <div className="menuun-skel" style={{ height: 150, borderRadius: 20, background: "#17382d" }} />
        <div className="menuun-skel" style={{ ...block(260), borderRadius: 20, background: "#fffdf7", border: "1px solid #e7e6dd" }} />
        <div className="menuun-skel" style={block(52)} />
      </div>
      <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden" }}>جارٍ التحميل…</span>
    </main>
  );
}
