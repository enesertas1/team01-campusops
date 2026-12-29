import { useCallback, useEffect, useState } from "react";
import { BrowserRouter, NavLink, Navigate, Route, Routes, } from "react-router-dom";
import { AlertCircle, Bot, Building2, FileText, KeyRound, LogIn, LogOut, RefreshCw, User, Wrench, } from "lucide-react";
import { ApiError, apiFetch, getToken, setCsrfToken, setToken, } from "./api/client";
import type { AuthState, AuthUser, PackMeta } from "./types";
import { LoginPage } from "./pages/LoginPage";
import { RecordsPage } from "./pages/RecordsPage";
import { RecordDetailPage } from "./pages/RecordDetailPage";
import { OperationsPage } from "./pages/OperationsPage";
import { AssistantPage } from "./pages/AssistantPage";
interface AuthMeResponse {
    authenticated?: boolean;
    user?: AuthUser;
    csrfToken?: string;
    csrf_token?: string;
    token?: string;
    accessToken?: string;
    jwt?: string;
}
function resolveRuntimeMode(_apiMode?: string): string {
  return "local";
}
function getErrorMessage(err: unknown): string {
    if (err instanceof ApiError) {
        return `${err.status}: ${err.message}`;
    }
    if (err instanceof Error) {
        return err.message;
    }
    return String(err);
}
function getRoleBadgeClass(role: string): string {
    const normalized = role.toLowerCase();
    if (normalized.includes("admin") || normalized.includes("super")) {
        return "badge badge-purple";
    }
    if (normalized.includes("operator") ||
        normalized.includes("staff") ||
        normalized.includes("lead")) {
        return "badge badge-primary";
    }
    return "badge badge-neutral";
}
function normalizeAuthResponse(payload: AuthMeResponse | null | undefined): AuthState {
    if (!payload?.user || payload.authenticated === false) {
        setToken(null);
        setCsrfToken(null);
        return { authenticated: false };
    }
    const csrfToken = payload.csrfToken ?? payload.csrf_token;
    const token = payload.token ?? payload.accessToken ?? payload.jwt;
    setCsrfToken(csrfToken ?? null);
    if (token) {
        setToken(token);
    }
    const authenticated = Boolean(payload.authenticated ?? payload.user);
    return {
        authenticated,
        user: payload.user,
        csrfToken,
        token: token ?? getToken() ?? undefined,
    };
}
export function App() {
    const [meta, setMeta] = useState<PackMeta | null>(null);
    const [auth, setAuth] = useState<AuthState>({ authenticated: false });
    const [loading, setLoading] = useState<boolean>(true);
    const [bootError, setBootError] = useState<string | null>(null);
    const [signingOut, setSigningOut] = useState<boolean>(false);
    const fetchAuthState = useCallback(async (): Promise<AuthState> => {
        try {
            const response = await apiFetch<AuthMeResponse>("/auth/me", { method: "GET" });
            const normalized = normalizeAuthResponse(response);
            setAuth(normalized);
            return normalized;
        }
        catch (err) {
            if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
                const signedOut = normalizeAuthResponse(null);
                setAuth(signedOut);
                return signedOut;
            }
            throw err;
        }
    }, []);
    const bootstrap = useCallback(async () => {
        setLoading(true);
        setBootError(null);
        try {
            const [metaData] = await Promise.all([
                apiFetch<PackMeta>("/api/meta", { method: "GET" }),
                fetchAuthState().catch(() => {
                    setCsrfToken(null);
                    setAuth({ authenticated: false });
                }),
            ]);
            setMeta({
                ...metaData,
                mode: resolveRuntimeMode(metaData.mode),
            });
            if (metaData.domainTitle) {
                document.title = `${metaData.domainTitle} · CampusOps`;
            }
        }
        catch (err) {
            setBootError(getErrorMessage(err));
        }
        finally {
            setLoading(false);
        }
    }, [fetchAuthState]);
    useEffect(() => {
        void bootstrap();
    }, [bootstrap]);
    const handleAuthChange = useCallback((nextAuth: AuthState) => {
        setCsrfToken(nextAuth.csrfToken ?? null);
        if (nextAuth.token) {
            setToken(nextAuth.token);
        }
        else if (!nextAuth.authenticated) {
            setToken(null);
        }
        setAuth(nextAuth);
    }, []);
    const handleRefreshAuth = useCallback(async () => {
        try {
            await fetchAuthState();
        }
        catch {
        }
    }, [fetchAuthState]);
    async function handleTopbarSignOut() {
        setSigningOut(true);
        try {
            await apiFetch("/auth/logout", {
                method: "POST",
                csrfToken: auth.csrfToken ?? null,
            });
        }
        catch {
        }
        finally {
            setToken(null);
            setCsrfToken(null);
            setAuth({ authenticated: false });
            setSigningOut(false);
        }
    }
    if (loading) {
        return (<div className="page-content">
        <div className="card">
          <div className="loading-state">Loading CampusOps Portal metadata and session...</div>
        </div>
      </div>);
    }
    if (bootError || !meta) {
        return (<div className="page-content" style={{ maxWidth: 640, paddingTop: 64 }}>
        <section className="card">
          <div className="card-header">
            <h1 className="card-title">
              <AlertCircle size={18}/>
              Portal Initialization Failed
            </h1>
          </div>
          <div className="card-body stack-md">
            <div className="alert alert-error">
              <AlertCircle size={16}/>
              <span>{bootError ?? "Unable to load /api/meta from portal backend."}</span>
            </div>
            <div>
              <button type="button" className="btn btn-primary" onClick={() => void bootstrap()}>
                <RefreshCw size={15}/>
                Retry Connection
              </button>
            </div>
          </div>
        </section>
      </div>);
    }
    const recordsPath = `/app/${meta.domainSlug}/${meta.objectPlural}`;
    const activeTenant = auth.user
        ? meta.tenants.find((t) => t.tenantId === auth.user?.tenantId)
        : undefined;
    return (<BrowserRouter>
      <div className="app-shell">
        {/* Left Sidebar Navigation */}
        <aside className="sidebar">
          <div className="sidebar-brand">
            <div className="sidebar-brand-title">
              <Building2 size={18}/>
              <span>CampusOps</span>
            </div>
            <div className="sidebar-brand-sub">{meta.domainTitle}</div>
          </div>

          <div className="sidebar-section-label">Workspace</div>
          <nav className="sidebar-nav" aria-label="Primary navigation">
            <NavLink to="/login" className={({ isActive }) => `sidebar-link${isActive ? " active" : ""}`}>
              <KeyRound size={16}/>
              <span>Account &amp; Session</span>
            </NavLink>

            <NavLink to={recordsPath} className={({ isActive }) => `sidebar-link${isActive ? " active" : ""}`}>
              <FileText size={16}/>
              <span>Records</span>
            </NavLink>

            <NavLink to="/app/operations" className={({ isActive }) => `sidebar-link${isActive ? " active" : ""}`}>
              <Wrench size={16}/>
              <span>Operations</span>
            </NavLink>

            <NavLink to="/app/assistant" className={({ isActive }) => `sidebar-link${isActive ? " active" : ""}`}>
              <Bot size={16}/>
              <span>Assistant</span>
            </NavLink>
          </nav>

          <div className="sidebar-footer">
            <div className="row-between">
              <span className="text-muted">Pack</span>
              <span className="mono">{meta.packId}</span>
            </div>
            <div className="row-between">
              <span className="text-muted">Workflow</span>
              <span>{meta.workflowName}</span>
            </div>
          </div>
        </aside>

        {/* Main Column */}
        <div className="app-main">
          <header className="topbar">
            <div className="topbar-left">
              <span className="topbar-title">{meta.domainTitle}</span>
              <span className="badge badge-primary mono">{meta.packId}</span>
            </div>

            <div className="topbar-right">
              {auth.authenticated && auth.user ? (<>
                  <div className="topbar-user">
                    <User size={14}/>
                    <span>{auth.user.displayName || auth.user.email}</span>
                    <span className={getRoleBadgeClass(auth.user.role)}>{auth.user.role}</span>
                    {activeTenant && (<span className="badge badge-neutral">{activeTenant.code}</span>)}
                  </div>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => void handleTopbarSignOut()} disabled={signingOut}>
                    <LogOut size={14}/>
                    {signingOut ? "Signing out..." : "Sign Out"}
                  </button>
                </>) : (<>
                  <div className="topbar-user">
                    <User size={14}/>
                    <span>Not signed in</span>
                  </div>
                  <NavLink to="/login" className="btn btn-primary btn-sm">
                    <LogIn size={14}/>
                    Sign In
                  </NavLink>
                </>)}
            </div>
          </header>

          <main className="page-content">
            <Routes>
              <Route path="/" element={<Navigate to={auth.authenticated ? recordsPath : "/login"} replace/>}/>
              <Route path="/login" element={<LoginPage meta={meta} auth={auth} onAuthChange={handleAuthChange} onRefreshAuth={handleRefreshAuth}/>}/>
              {auth.authenticated && auth.user && (<>
                <Route path="/app/:domainSlug/:objectPlural" element={<RecordsPage meta={meta} auth={auth}/>}/>
                <Route path="/app/:domainSlug/:objectPlural/:id" element={<RecordDetailPage meta={meta} auth={auth}/>}/>
                <Route path="/app/operations" element={<OperationsPage meta={meta} auth={auth}/>}/>
                <Route path="/app/assistant" element={<AssistantPage meta={meta} auth={auth}/>}/>
              </>)}
              <Route path="*" element={<Navigate to="/login" replace/>}/>
            </Routes>
          </main>
        </div>
      </div>
    </BrowserRouter>);
}
export default App;
