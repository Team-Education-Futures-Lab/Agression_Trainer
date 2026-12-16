// =============================================================================
// Home — tabbed shell served at "/"
//
// Hosts the debug harness, the admin scenario builder and (dev builds only)
// the developer tools as tabs. The student demo is not a tab: it opens in a
// separate window via the button on the right of the tab bar.
//
// Tabs are mounted lazily on first visit and then kept mounted (hidden with
// display:none) so switching tabs never tears down a running capture, an open
// session or an admin login.
//
// The active tab is mirrored in the URL hash (#debug, #admin, #devtools) so a
// reload or shared link lands on the same tab.
// =============================================================================

import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import type { ComponentType, LazyExoticComponent } from "react";

const DebugHarness    = lazy(() => import("../App.tsx").then(m => ({ default: m.App })));
const ScenarioBuilder = lazy(() => import("../admin/ScenarioBuilder.tsx").then(m => ({ default: m.ScenarioBuilder })));
// __DEV_TOOLS__ is a build-time constant (see vite.config.ts). When false the
// dynamic import is dead code and the devtools module is not bundled.
const DevTools = __DEV_TOOLS__
    ? lazy(() => import("../devtools/DevTools.tsx").then(m => ({ default: m.DevTools })))
    : null;

type TabId = "debug" | "admin" | "devtools";

interface TabDef {
    id:        TabId;
    label:     string;
    Component: LazyExoticComponent<ComponentType>;
}

const TABS: TabDef[] = [
    { id: "debug", label: "Debug",       Component: DebugHarness },
    { id: "admin", label: "Admin",       Component: ScenarioBuilder },
    ...(DevTools ? [{ id: "devtools" as const, label: "Dev tools", Component: DevTools }] : []),
];

const DEMO_URL = `${import.meta.env.BASE_URL}demo.html`;

function tabFromHash(): TabId {
    const h = window.location.hash.replace(/^#/, "");
    return TABS.some(t => t.id === h) ? (h as TabId) : "debug";
}

export function Home() {
    const [active,  setActive]  = useState<TabId>(tabFromHash);
    const [visited, setVisited] = useState<Set<TabId>>(() => new Set([tabFromHash()]));

    const select = useCallback((id: TabId) => {
        setActive(id);
        setVisited(prev => (prev.has(id) ? prev : new Set(prev).add(id)));
        if (window.location.hash !== `#${id}`) {
            history.replaceState(null, "", `#${id}`);
        }
    }, []);

    useEffect(() => {
        const onHash = () => select(tabFromHash());
        window.addEventListener("hashchange", onHash);
        return () => window.removeEventListener("hashchange", onHash);
    }, [select]);

    function openDemo(e: React.MouseEvent<HTMLAnchorElement>) {
        // Open as a real separate window; fall back to the plain link
        // (target=_blank) if the popup is blocked.
        const w = window.open(DEMO_URL, "ar-training-demo", "popup,width=1280,height=800");
        if (w) {
            e.preventDefault();
            w.focus();
        }
    }

    return (
        <div style={st.root}>
            <nav style={st.tabBar} role="tablist">
                <span style={st.brand}>AR Training</span>
                {TABS.map(t => {
                    const isActive = t.id === active;
                    return (
                        <button
                            key={t.id}
                            role="tab"
                            aria-selected={isActive}
                            onClick={() => select(t.id)}
                            style={{ ...st.tab, ...(isActive ? st.tabActive : null) }}
                        >
                            {t.label}
                        </button>
                    );
                })}
                <a
                    href={DEMO_URL}
                    target="_blank"
                    rel="noopener"
                    onClick={openDemo}
                    style={st.demoBtn}
                    title="Opent de demo in een nieuw venster"
                >
                    Demo openen
                    <ExternalIcon />
                    <span style={st.srOnly}>(opent in een nieuw venster)</span>
                </a>
            </nav>

            {TABS.map(({ id, Component }) => visited.has(id) && (
                <div key={id} role="tabpanel" style={{ display: id === active ? "block" : "none" }}>
                    <Suspense fallback={<div style={st.loading}>Laden…</div>}>
                        <Component />
                    </Suspense>
                </div>
            ))}
        </div>
    );
}

/** "Open in new window" glyph: a window frame with an arrow leaving it. */
function ExternalIcon() {
    return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
             strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M14 4h6v6" />
            <path d="M20 4 10 14" />
            <path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" />
        </svg>
    );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const st = {
    root:      { minHeight: "100vh", background: "#1a1a1a" },
    tabBar:    { position: "sticky" as const, top: 0, zIndex: 2000, display: "flex", alignItems: "stretch", gap: "2px", padding: "0 12px", height: "40px", background: "#0b0b0b", borderBottom: "1px solid #333", fontFamily: "monospace" },
    brand:     { alignSelf: "center", marginRight: "16px", fontSize: "12px", fontWeight: "bold" as const, color: "#888", textTransform: "uppercase" as const, letterSpacing: "0.08em" },
    tab:       { background: "transparent", border: "none", borderBottom: "2px solid transparent", color: "#888", padding: "0 14px", fontFamily: "inherit", fontSize: "13px", cursor: "pointer" },
    tabActive: { color: "#e0e0e0", borderBottomColor: "#2980b9", background: "#1a1a1a" },
    demoBtn:   { marginLeft: "auto", alignSelf: "center", display: "inline-flex", alignItems: "center", gap: "8px", padding: "5px 12px", borderRadius: "4px", border: "1px solid #2980b9", background: "#12324a", color: "#cfe8ff", fontSize: "12px", fontWeight: "bold" as const, textDecoration: "none", whiteSpace: "nowrap" as const },
    srOnly:    { position: "absolute" as const, width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" as const },
    loading:   { padding: "24px", color: "#666", fontFamily: "monospace" },
} as const;
