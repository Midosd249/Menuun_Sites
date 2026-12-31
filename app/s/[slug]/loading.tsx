// Salon skeleton on the default template's dark ground (atelier):
// masthead plate, header row, hero copy + visual, service cards —
// same silhouette as the page, no white flash before a dark salon.
export default function Loading() {
  const block = (height: number, width = "100%") => ({
    height, width, borderRadius: 16, background: "rgba(255,255,255,0.10)",
  } as const);
  return (
    <main dir="rtl" lang="ar" role="status" aria-label="جارٍ تحميل صفحة الصالون"
      style={{ minHeight: "100dvh", background: "#171815", color: "#ece9df" }}>
      <style>{"@keyframes menuun-skel{0%,100%{opacity:.55}50%{opacity:1}}.menuun-skel{animation:menuun-skel 1.4s ease-in-out infinite}.menuun-salon-skel-hero{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(320px,.95fr);gap:clamp(35px,7vw,100px);align-items:center;padding:clamp(56px,8vw,118px) clamp(18px,8vw,120px)}@media(max-width:900px){.menuun-salon-skel-hero{grid-template-columns:1fr;padding-top:60px}}@media(prefers-reduced-motion:reduce){.menuun-skel{animation:none}}"}</style>
      <div aria-hidden="true" style={{ padding: "24px clamp(18px,6vw,72px) 0", display: "grid", gap: 18 }}>
        <div className="menuun-skel" style={block(200)} />
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16 }}>
          <div className="menuun-skel" style={block(56, "220px")} />
          <div className="menuun-skel" style={block(42, "150px")} />
        </div>
      </div>
      <div className="menuun-salon-skel-hero" aria-hidden="true">
        <div style={{ display: "grid", gap: 18, alignContent: "start" }}>
          <div className="menuun-skel" style={block(20, "36%")} />
          <div className="menuun-skel" style={block(150)} />
          <div className="menuun-skel" style={block(64, "78%")} />
          <div className="menuun-skel" style={block(50, "54%")} />
        </div>
        <div className="menuun-skel" style={block(440)} />
      </div>
      <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden" }}>جارٍ التحميل…</span>
    </main>
  );
}
