// Marketing skeleton: paper background, sticky topbar silhouette and
// hero grid — same background/shape as the page it precedes.
export default function Loading() {
  const block = (height: number, width = "100%") => ({
    height, width, borderRadius: 14, background: "rgba(24,61,49,0.10)",
  } as const);
  return (
    <main dir="rtl" lang="ar" role="status" aria-label="جارٍ التحميل"
      style={{ minHeight: "100dvh", background: "#f7f6f1", color: "#20231d" }}>
      <style>{"@keyframes menuun-skel{0%,100%{opacity:.55}50%{opacity:1}}.menuun-skel{animation:menuun-skel 1.4s ease-in-out infinite}.menuun-skel-hero{display:grid;grid-template-columns:1fr 1fr;gap:56px;align-items:center;width:min(1200px,calc(100% - 64px));margin-inline:auto;padding-block:70px}@media(max-width:780px){.menuun-skel-hero{grid-template-columns:1fr;gap:32px;padding-block:44px}}@media(prefers-reduced-motion:reduce){.menuun-skel{animation:none}}"}</style>
      <div style={{ height: 82, borderBottom: "1px solid #e7e6dd", display: "flex", alignItems: "center", justifyContent: "space-between", paddingInline: "max(32px,calc((100vw - 1200px)/2))" }}>
        <div className="menuun-skel" style={block(44, "160px")} />
        <div className="menuun-skel" style={block(40, "120px")} />
      </div>
      <div className="menuun-skel-hero">
        <div style={{ display: "grid", gap: 18, alignContent: "start" }}>
          <div className="menuun-skel" style={block(20, "38%")} />
          <div className="menuun-skel" style={block(150)} />
          <div className="menuun-skel" style={block(64, "82%")} />
          <div className="menuun-skel" style={block(48, "52%")} />
        </div>
        <div className="menuun-skel" style={{ ...block(490), borderRadius: 24 }} />
      </div>
      <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden" }}>جارٍ التحميل…</span>
    </main>
  );
}
