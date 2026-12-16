// =============================================================================
// ScenarioBuilder — login gate of the scenario admin panel.
//
// Auth gate: username + password login via POST /auth/login.
// Token stored in component state only (not localStorage) — a page reload
// requires re-login, which is the correct behaviour for a sensitive tool.
// The server URL comes from the VITE_APP_HTTP_URL build arg (config.ts), the
// same App container the rest of the client talks to.
//
// Once logged in, ScenarioManager lists and edits the scenarios.
// =============================================================================

import { useState } from "react";
import { st } from "./builder-types.ts";
import { ScenarioManager } from "./ScenarioManager.tsx";
import { APP_HTTP_URL } from "../config.ts";

// ─── Auth gate types ──────────────────────────────────────────────────────────

interface AuthState {
    token:    string;
    username: string;
    role:     string;
}

// ─── Root component ───────────────────────────────────────────────────────────

export function ScenarioBuilder() {
    const [auth, setAuth]       = useState<AuthState | null>(null);
    const [loginError, setLoginError] = useState<string>("");
    const [loginUsername, setLoginUsername] = useState("");
    const [loginPassword, setLoginPassword] = useState("");
    const [loginPending,  setLoginPending]  = useState(false);

    const handleLogin = async () => {
        setLoginError("");
        if (!loginUsername.trim()) {
            setLoginError("Username is required.");
            return;
        }
        if (!loginPassword) {
            setLoginError("Password is required.");
            return;
        }
        setLoginPending(true);
        try {
            const res = await fetch(`${APP_HTTP_URL}/auth/login`, {
                method:  "POST",
                headers: { "Content-Type": "application/json" },
                body:    JSON.stringify({ username: loginUsername.trim(), password: loginPassword }),
            });
            if (res.ok) {
                const body = await res.json() as { token: string; username: string; role: string };
                setAuth({ token: body.token, username: body.username, role: body.role });
                setLoginPassword("");
            } else if (res.status === 401) {
                setLoginError("Invalid username or password.");
            } else {
                let msg = `Server returned ${res.status}.`;
                try { const b = await res.json() as { message?: string }; if (b.message) msg = b.message; } catch { /* ignore */ }
                setLoginError(msg);
            }
        } catch (err) {
            setLoginError(`Could not reach server: ${String(err instanceof Error ? err.message : err)}`);
        } finally {
            setLoginPending(false);
        }
    };

    const handleLogout = async () => {
        if (!auth) return;
        try {
            await fetch(`${APP_HTTP_URL}/auth/logout`, {
                method:  "POST",
                headers: { "Authorization": `Bearer ${auth.token}` },
            });
        } catch { /* ignore — token expires naturally */ }
        setAuth(null);
        setLoginUsername("");
    };

    if (!auth) {
        return (
            <div style={st.root}>
                <div style={st.gate}>
                    <div style={st.gateBox}>
                        <div style={{ fontSize: "14px", marginBottom: "12px", color: "#aaa" }}>
                            AR Training — Scenario Builder
                        </div>
                        <div style={{ fontSize: "12px", marginBottom: "12px", color: "#666" }}>
                            Log in with your admin account to continue
                        </div>

                        {loginError && (
                            <div style={{
                                padding: "8px 10px", marginBottom: "10px", borderRadius: "4px",
                                fontSize: "12px", background: "#3a1a1a", color: "#cf6f6f",
                                border: "1px solid #5c2e2e",
                            }}>
                                {loginError}
                            </div>
                        )}

                        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                            <input
                                type="text"
                                style={st.input}
                                value={loginUsername}
                                placeholder="Username"
                                autoFocus
                                autoComplete="username"
                                onChange={e => setLoginUsername(e.target.value)}
                                onKeyDown={e => { if (e.key === "Enter") void handleLogin(); }}
                            />
                            <input
                                type="password"
                                style={st.input}
                                value={loginPassword}
                                placeholder="Password"
                                autoComplete="current-password"
                                onChange={e => setLoginPassword(e.target.value)}
                                onKeyDown={e => { if (e.key === "Enter") void handleLogin(); }}
                            />
                            <button
                                style={{ ...st.btn, ...st.btnPrimary }}
                                onClick={() => void handleLogin()}
                                disabled={loginPending}
                            >
                                {loginPending ? "Logging in…" : "Log in"}
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        );
    }

    if (auth.role !== "admin") {
        return (
            <div style={st.root}>
                <div style={st.gate}>
                    <div style={st.gateBox}>
                        <div style={{ fontSize: "14px", marginBottom: "8px", color: "#aaa" }}>
                            AR Training — Scenario Builder
                        </div>
                        <div style={{ fontSize: "12px", color: "#cf6f6f", marginBottom: "12px" }}>
                            The account <strong>{auth.username}</strong> does not have admin access.
                            Only admin accounts can use the Scenario Builder.
                        </div>
                        <button style={{ ...st.btn, ...st.btnDanger }} onClick={() => void handleLogout()}>
                            Log out
                        </button>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <ScenarioManager
            authToken={auth.token}
            username={auth.username}
            onLogout={() => void handleLogout()}
        />
    );
}
