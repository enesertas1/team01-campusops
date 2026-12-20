import { useState, type FormEvent } from "react";
import { AlertCircle, Building2, CheckCircle2, KeyRound, LogIn, LogOut, Mail, RefreshCw, ShieldCheck, UserCheck, } from "lucide-react";
import { ApiError, apiFetch, getToken, setCsrfToken, setToken } from "../api/client";
import type { AuthState, AuthUser, PackMeta } from "../types";
export interface LoginPageProps {
    meta: PackMeta;
    auth: AuthState;
    onAuthChange: (nextAuth: AuthState) => void;
    onRefreshAuth?: () => Promise<void>;
}
interface LoginResponse {
    authenticated?: boolean;
    user?: AuthUser;
    csrfToken?: string;
    csrf_token?: string;
    token?: string;
    accessToken?: string;
    jwt?: string;
}
interface ProbeResult {
    label: string;
    endpoint: string;
    ok: boolean;
    status?: number;
    payload: unknown;
}
function getRoleBadgeClass(role: string): string {
    const normalized = role.toLowerCase();
    if (normalized.includes("admin") || normalized.includes("super")) {
        return "badge badge-purple";
    }
    if (normalized.includes("operator") || normalized.includes("staff") || normalized.includes("lead")) {
        return "badge badge-primary";
    }
    return "badge badge-neutral";
}
function getTenantLabel(meta: PackMeta, tenantId: string): string {
    const tenant = meta.tenants.find((item) => item.tenantId === tenantId);
    return tenant ? `${tenant.code} · ${tenant.displayName}` : tenantId;
}
function formatError(err: unknown): {
    message: string;
    status?: number;
    payload: unknown;
} {
    if (err instanceof ApiError) {
        return {
            message: `${err.status}: ${err.message}`,
            status: err.status,
            payload: err.data ?? { error: err.message },
        };
    }
    if (err instanceof Error) {
        return { message: err.message, payload: { error: err.message } };
    }
    return { message: "Unexpected request error", payload: { error: String(err) } };
}
export function LoginPage({ meta, auth, onAuthChange, onRefreshAuth }: LoginPageProps) {
    const [email, setEmail] = useState<string>(auth.user?.email ?? meta.demoUsers[0]?.email ?? "");
    const [password, setPassword] = useState<string>("");
    const [signingIn, setSigningIn] = useState<boolean>(false);
    const [signingOut, setSigningOut] = useState<boolean>(false);
    const [authNotice, setAuthNotice] = useState<string | null>(null);
    const [authError, setAuthError] = useState<string | null>(null);
    const [probing, setProbing] = useState<string | null>(null);
    const [probeResult, setProbeResult] = useState<ProbeResult | null>(null);
    const [resetEmail, setResetEmail] = useState<string>(auth.user?.email ?? meta.demoUsers[0]?.email ?? "");
    const [resetSubmitting, setResetSubmitting] = useState<boolean>(false);
    const [resetError, setResetError] = useState<string | null>(null);
    const [resetResponse, setResetResponse] = useState<unknown>(null);
    const sessionPrivateRoute = meta.routes.sessionPrivate ?? "";
    const tokenPrivateRoute = meta.routes.tokenPrivate ?? "";
    const recoverLinkRoute = meta.routes.recoverLink ?? "";
    const hasStoredJwt = Boolean(auth.token || getToken());
    function handleSelectDemoUser(demoEmail: string) {
        setEmail(demoEmail);
        setResetEmail((prev) => {
            const isDemo = meta.demoUsers.some((u) => u.email.toLowerCase() === prev.trim().toLowerCase());
            return !prev.trim() || isDemo ? demoEmail : prev;
        });
        setAuthError(null);
    }
    async function handleLoginSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const trimmedEmail = email.trim();
        if (!trimmedEmail || !password) {
            setAuthError("Please enter both email and password.");
            return;
        }
        setSigningIn(true);
        setAuthError(null);
        setAuthNotice(null);
        try {
            const res = await apiFetch<LoginResponse>("/auth/login", {
                method: "POST",
                useBearer: false,
                body: { email: trimmedEmail, password },
            });
            const issuedToken = res.token ?? res.accessToken ?? res.jwt;
            const issuedCsrf = res.csrfToken ?? res.csrf_token;
            if (issuedToken) {
                setToken(issuedToken);
            }
            if (issuedCsrf) {
                setCsrfToken(issuedCsrf);
            }
            const nextState: AuthState = {
                authenticated: res.authenticated ?? true,
                user: res.user,
                csrfToken: issuedCsrf ?? auth.csrfToken,
                token: issuedToken ?? getToken() ?? undefined,
            };
            onAuthChange(nextState);
            setPassword("");
            setAuthNotice(`Signed in as ${res.user?.email ?? trimmedEmail}.`);
            if (!res.user && onRefreshAuth) {
                await onRefreshAuth();
            }
        }
        catch (err) {
            const details = formatError(err);
            setAuthError(details.message);
        }
        finally {
            setSigningIn(false);
        }
    }
    async function handleSignOut() {
        setSigningOut(true);
        setAuthError(null);
        setAuthNotice(null);
        try {
            await apiFetch("/auth/logout", {
                method: "POST",
                csrfToken: auth.csrfToken ?? null,
            });
            setAuthNotice("Signed out and cleared active session.");
        }
        catch (err) {
            const details = formatError(err);
            setAuthError(`Sign-out request returned an error (${details.message}); local state cleared.`);
        }
        finally {
            setToken(null);
            setCsrfToken(null);
            onAuthChange({ authenticated: false });
            setSigningOut(false);
        }
    }
    async function handleProbeEndpoint(mode: "session" | "token") {
        const endpoint = mode === "session" ? sessionPrivateRoute : tokenPrivateRoute;
        const label = mode === "session" ? "Session Profile" : "Token Profile";
        if (!endpoint) {
            setProbeResult({
                label,
                endpoint: "(unconfigured)",
                ok: false,
                payload: { error: `Route key ${mode === "session" ? "sessionPrivate" : "tokenPrivate"} is not configured.` },
            });
            return;
        }
        setProbing(mode);
        try {
            const data = await apiFetch<unknown>(endpoint, {
                method: "GET",
                useBearer: mode === "token",
                token: mode === "token" ? (auth.token ?? getToken()) : null,
            });
            setProbeResult({
                label,
                endpoint,
                ok: true,
                status: 200,
                payload: data,
            });
        }
        catch (err) {
            const details = formatError(err);
            setProbeResult({
                label,
                endpoint,
                ok: false,
                status: details.status,
                payload: details.payload,
            });
        }
        finally {
            setProbing(null);
        }
    }
    async function handleResetSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const targetEmail = resetEmail.trim();
        if (!targetEmail) {
            setResetError("Please enter an email address.");
            return;
        }
        if (!recoverLinkRoute) {
            setResetError("Recovery route is not configured in pack metadata.");
            return;
        }
        setResetSubmitting(true);
        setResetError(null);
        setResetResponse(null);
        try {
            const result = await apiFetch<unknown>(recoverLinkRoute, {
                method: "POST",
                csrfToken: auth.csrfToken ?? null,
                body: { email: targetEmail },
            });
            setResetResponse(result ?? { status: "requested", email: targetEmail });
        }
        catch (err) {
            const details = formatError(err);
            setResetError(details.message);
            setResetResponse(details.payload);
        }
        finally {
            setResetSubmitting(false);
        }
    }
    return (<div className="stack-lg">
      <div className="page-header">
        <div>
          <h1 className="page-title">Access &amp; Session Management</h1>
          <p className="page-subtitle">
            Sign in to {meta.domainTitle}, inspect session/token profiles, or request an account
            recovery link.
          </p>
        </div>
        <div className="page-actions">
          {onRefreshAuth && (<button type="button" className="btn btn-secondary" onClick={() => void onRefreshAuth()}>
              <RefreshCw size={15}/>
              Refresh Session
            </button>)}
          {auth.authenticated && (<button type="button" className="btn btn-danger" onClick={() => void handleSignOut()} disabled={signingOut}>
              <LogOut size={15}/>
              {signingOut ? "Signing out..." : "Sign Out"}
            </button>)}
        </div>
      </div>

      <div className="grid-2">
        {/* Sign-in Card */}
        <section className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">
                <LogIn size={16}/>
                Sign In
              </h2>
              <p className="card-subtitle">Authenticate via POST /auth/login</p>
            </div>
            <span className={auth.authenticated ? "badge badge-success" : "badge badge-neutral"}>
              {auth.authenticated ? "Authenticated" : "Signed Out"}
            </span>
          </div>
          <div className="card-body stack-md">
            {authNotice && (<div className="alert alert-success">
                <CheckCircle2 size={16}/>
                <span>{authNotice}</span>
              </div>)}
            {authError && (<div className="alert alert-error">
                <AlertCircle size={16}/>
                <span>{authError}</span>
              </div>)}

            <form className="stack-md" onSubmit={(e) => void handleLoginSubmit(e)}>
              <div className="form-group">
                <label className="form-label" htmlFor="login-email">
                  Email Address
                </label>
                <input id="login-email" type="email" className="form-input" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="user@campus.edu" autoComplete="username" required/>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="login-password">
                  Password
                </label>
                <input id="login-password" type="password" className="form-input" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter account password" autoComplete="current-password" required/>
              </div>

              <div className="row-wrap">
                <button type="submit" className="btn btn-primary" disabled={signingIn}>
                  <LogIn size={15}/>
                  {signingIn ? "Signing in..." : "Sign In"}
                </button>
                {auth.authenticated && (<button type="button" className="btn btn-secondary" onClick={() => void handleSignOut()} disabled={signingOut}>
                    <LogOut size={15}/>
                    Sign Out
                  </button>)}
              </div>
            </form>
          </div>
        </section>

        {/* Active Session Status Card */}
        <section className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">
                <UserCheck size={16}/>
                Active Session Status
              </h2>
              <p className="card-subtitle">Current principal, tenant scope, and token state</p>
            </div>
            <span className={auth.authenticated ? "badge badge-success" : "badge badge-warning"}>
              {auth.authenticated ? "Active" : "Anonymous"}
            </span>
          </div>
          <div className="card-body stack-md">
            {auth.authenticated && auth.user ? (<div className="kv-list">
                <span className="kv-label">Display Name</span>
                <span className="kv-value">{auth.user.displayName}</span>

                <span className="kv-label">Email</span>
                <span className="kv-value mono">{auth.user.email}</span>

                <span className="kv-label">User ID</span>
                <span className="kv-value mono">{auth.user.userId}</span>

                <span className="kv-label">Role</span>
                <span className="kv-value row-wrap">
                  <span className={getRoleBadgeClass(auth.user.role)}>{auth.user.role}</span>
                  {auth.user.domainRoleTitle && (<span className="text-muted text-sm">{auth.user.domainRoleTitle}</span>)}
                </span>

                <span className="kv-label">Tenant</span>
                <span className="kv-value">{getTenantLabel(meta, auth.user.tenantId)}</span>

                <span className="kv-label">Bearer JWT</span>
                <span className="kv-value">
                  <span className={hasStoredJwt ? "badge badge-success" : "badge badge-neutral"}>
                    {hasStoredJwt ? "Stored in sessionStorage" : "Not set"}
                  </span>
                </span>

                <span className="kv-label">CSRF Token</span>
                <span className="kv-value">
                  <span className={auth.csrfToken ? "badge badge-primary" : "badge badge-neutral"}>
                    {auth.csrfToken ? "Present" : "None"}
                  </span>
                </span>
              </div>) : (<div className="alert alert-info">
                <ShieldCheck size={16}/>
                <span>
                  No active user session. Select a directory account below or sign in with your
                  campus credentials.
                </span>
              </div>)}

            <hr className="divider"/>

            <div className="stack-sm">
              <div className="row-between">
                <span className="form-label">Profile Endpoint Diagnostics</span>
              </div>
              <div className="row-wrap">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => void handleProbeEndpoint("session")} disabled={probing !== null || !sessionPrivateRoute}>
                  <ShieldCheck size={14}/>
                  {probing === "session" ? "Testing..." : "Test Session Profile"}
                </button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => void handleProbeEndpoint("token")} disabled={probing !== null || !tokenPrivateRoute}>
                  <KeyRound size={14}/>
                  {probing === "token" ? "Testing..." : "Test Token Profile"}
                </button>
              </div>
              <div className="text-muted text-sm mono">
                Session: {sessionPrivateRoute || "n/a"} | Token: {tokenPrivateRoute || "n/a"}
              </div>
            </div>

            {probeResult && (<div className="stack-sm">
                <div className="row-between">
                  <span className="text-sm">
                    <strong>{probeResult.label}</strong>{" "}
                    <span className="mono text-muted">({probeResult.endpoint})</span>
                  </span>
                  <span className={probeResult.ok ? "badge badge-success" : "badge badge-danger"}>
                    {probeResult.ok
                ? `OK${probeResult.status ? ` ${probeResult.status}` : ""}`
                : `Error${probeResult.status ? ` ${probeResult.status}` : ""}`}
                  </span>
                </div>
                <pre className="json-preview">
                  {JSON.stringify(probeResult.payload, null, 2)}
                </pre>
              </div>)}
          </div>
        </section>
      </div>

      {/* Account Switcher Cards */}
      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <Building2 size={16}/>
              Campus Account Switcher
            </h2>
            <p className="card-subtitle">
              Click any account card to pre-fill the sign-in email field
            </p>
          </div>
          <span className="badge badge-neutral">{meta.demoUsers.length} accounts</span>
        </div>
        <div className="card-body">
          {meta.demoUsers.length === 0 ? (<div className="empty-state">No directory accounts configured for this portal.</div>) : (<div className="account-grid">
              {meta.demoUsers.map((demoUser) => {
                const isSelected = email.trim().toLowerCase() === demoUser.email.toLowerCase();
                const tenant = meta.tenants.find((t) => t.tenantId === demoUser.tenantId);
                return (<button key={demoUser.userId} type="button" className={`account-card${isSelected ? " selected" : ""}`} onClick={() => handleSelectDemoUser(demoUser.email)}>
                    <div className="row-between">
                      <span className="account-card-name">{demoUser.displayName}</span>
                      <span className={getRoleBadgeClass(demoUser.role)}>{demoUser.role}</span>
                    </div>
                    <span className="account-card-email">{demoUser.email}</span>
                    <div className="account-card-meta">
                      <span className="badge badge-primary">
                        {tenant ? tenant.code : demoUser.tenantId}
                      </span>
                      {demoUser.domainRoleTitle && (<span className="text-muted text-sm">{demoUser.domainRoleTitle}</span>)}
                    </div>
                  </button>);
            })}
            </div>)}
        </div>
      </section>

      {/* Password / Account Recovery Card */}
      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <Mail size={16}/>
              Request Account Reset Link
            </h2>
            <p className="card-subtitle">
              Submit an email address to{" "}
              <span className="mono">{recoverLinkRoute || "recovery endpoint"}</span>
            </p>
          </div>
        </div>
        <div className="card-body stack-md">
          <form className="toolbar" onSubmit={(e) => void handleResetSubmit(e)}>
            <div className="search-input-wrap" style={{ maxWidth: 420 }}>
              <Mail size={15} className="search-input-icon"/>
              <input type="email" className="form-input" value={resetEmail} onChange={(e) => setResetEmail(e.target.value)} placeholder="account@campus.edu" aria-label="Recovery email address" required/>
            </div>
            <button type="submit" className="btn btn-secondary" disabled={resetSubmitting || !recoverLinkRoute}>
              <Mail size={15}/>
              {resetSubmitting ? "Sending..." : "Request Reset Link"}
            </button>
          </form>

          {resetError && (<div className="alert alert-error">
              <AlertCircle size={16}/>
              <span>{resetError}</span>
            </div>)}

          {resetResponse !== null && (<div className="stack-sm">
              {!resetError && (<div className="alert alert-success">
                  <CheckCircle2 size={16}/>
                  <span>Reset link request submitted.</span>
                </div>)}
              <pre className="json-preview">{JSON.stringify(resetResponse, null, 2)}</pre>
            </div>)}
        </div>
      </section>
    </div>);
}
export default LoginPage;
