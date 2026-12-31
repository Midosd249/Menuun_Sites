// Studio skeleton matching the real shell: dark sidebar + light main
// on desktop; on phones NO sidebar — the real studio uses a fixed
// bottom nav, so the skeleton shows a bottom bar instead.
export default function Loading() {
  const light = (height: number, width = "100%") => ({
    height, width, borderRadius: 14, background: "rgba(24,61,49,0.10)",
  } as const);
  const dark = (height: number, width = "100%") => ({
    height, width, borderRadius: 10, background: "rgba(255,255,255,0.14)",
  } as const);
  return (
    <main dir="rtl" lang="ar" role="status" aria-label="جارٍ تحميل مساحة المالك"
      style={{ minHeight: "100dvh", background: "#f5f6f1", color: "#202b25" }}>
      <style>{"@keyframes menuun-skel{0%,100%{opacity:.55}50%{opacity:1}}.menuun-skel{animation:menuun-skel 1.4s ease-in-out infinite}.menuun-owner-skel{display:grid;grid-template-columns:248px minmax(0,1fr);min-height:100dvh}.menuun-owner-skel-side{background:#17382d;padding:32px 18px 20px;display:grid;gap:10px;align-content:start}.menuun-owner-skel-main{padding:28px;display:grid;gap:16px;align-content:start}.menuun-owner-skel-bottom{display:none}@media(max-width:1100px){.menuun-owner-skel{grid-template-columns:210px minmax(0,1fr)}}@media(max-width:760px){.menuun-owner-skel{grid-template-columns:minmax(0,1fr)}.menuun-owner-skel-side{display:none}.menuun-owner-skel-main{padding:20px 14px 104px}.menuun-owner-skel-bottom{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:6px;position:fixed;inset:auto 0 0;z-index:30;background:#17382d;padding:10px 8px calc(10px + env(safe-area-inset-bottom))}}@media(prefers-reduced-motion:reduce){.menuun-skel{animation:none}}"}</style>
      <div className="menuun-owner-skel">
        <div className="menuun-owner-skel-side" aria-hidden="true">
          <div className="menuun-skel" style={dark(52, "72%")} />
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="menuun-skel" style={dark(46)} />
          ))}
        </div>
        <div className="menuun-owner-skel-main" aria-hidden="true">
          <div className="menuun-skel" style={light(52, "42%")} />
          <div className="menuun-skel" style={light(64)} />
          <div className="menuun-skel" style={light(190)} />
          <div className="menuun-skel" style={light(190)} />
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,9rem),1fr))", gap: 14 }}>
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="menuun-skel" style={light(110)} />
            ))}
          </div>
        </div>
      </div>
      <div className="menuun-owner-skel-bottom" aria-hidden="true">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="menuun-skel" style={dark(52)} />
        ))}
      </div>
      <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden" }}>جارٍ التحميل…</span>
    </main>
  );
}
