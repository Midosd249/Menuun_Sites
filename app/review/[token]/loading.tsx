// Review-ticket skeleton: bone background, centred ticket card with
// a pine top band and star row silhouette.
export default function Loading() {
  const block = (height: number, width = "100%") => ({
    height, width, borderRadius: 12, background: "rgba(24,61,49,0.10)",
  } as const);
  return (
    <main dir="rtl" lang="ar" role="status" aria-label="جارٍ تحميل تذكرة التقييم"
      style={{ minHeight: "100dvh", background: "#f7f6f1", padding: "24px 16px 40px" }}>
      <style>{"@keyframes menuun-skel{0%,100%{opacity:.55}50%{opacity:1}}.menuun-skel{animation:menuun-skel 1.4s ease-in-out infinite}@media(prefers-reduced-motion:reduce){.menuun-skel{animation:none}}"}</style>
      <div aria-hidden="true" style={{ width: "min(520px,100%)", marginInline: "auto", background: "#fffdf7", border: "1px solid #e7e6dd", borderRadius: 20, overflow: "hidden" }}>
        <div style={{ background: "#17382d", padding: "22px", display: "grid", gap: 12 }}>
          <div className="menuun-skel" style={{ height: 18, width: "44%", borderRadius: 8, background: "rgba(255,255,255,0.22)" }} />
          <div className="menuun-skel" style={{ height: 34, width: "70%", borderRadius: 8, background: "rgba(255,255,255,0.22)" }} />
        </div>
        <div style={{ padding: 22, display: "grid", gap: 16 }}>
          <div style={{ display: "flex", gap: 10, justifyContent: "center" }}>
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="menuun-skel" style={block(48, "48px")} />
            ))}
          </div>
          <div className="menuun-skel" style={block(96)} />
          <div className="menuun-skel" style={block(52)} />
        </div>
      </div>
      <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden" }}>جارٍ التحميل…</span>
    </main>
  );
}
