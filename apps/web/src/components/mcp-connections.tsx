import { useEffect, useRef, useState, type FormEvent } from "react";
import { createMcpToken, listMcpTokens, mcpEndpoint, revokeMcpToken, type McpTokenInfo } from "../auth/mcp-token-api";
import { GedFlowToast, type ToastKind } from "./gedflow-toast";
import { SearchableSelect } from "./searchable-select";
import { copyTextToClipboard } from "../utils/clipboard";

const initialExpiration = () => new Date(Date.now() + 30 * 86400_000 - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
const formatDate = (date: string | null) => date ? new Date(date).toLocaleString() : "Never";

export function McpConnections() {
  const [tokens, setTokens] = useState<McpTokenInfo[]>([]);
  const [pendingRevoke, setPendingRevoke] = useState<McpTokenInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [canWrite, setCanWrite] = useState(false);
  const [neverExpires, setNeverExpires] = useState(false);
  const [expiresAt, setExpiresAt] = useState(initialExpiration);
  const [secret, setSecret] = useState<string | null>(null);
  const [showSecret, setShowSecret] = useState(false);
  const [copied, setCopied] = useState(false);
  const copiedTimeout = useRef<number | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ kind: ToastKind; message: string } | null>(null);

  useEffect(() => {
    let active = true;
    void listMcpTokens().then(items => { if (active) setTokens(items); })
      .catch(() => { if (active) setError("MCP connections could not be loaded."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  useEffect(() => () => window.clearTimeout(copiedTimeout.current), []);
  useEffect(() => {
    if (!pendingRevoke) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && busy === null) setPendingRevoke(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pendingRevoke, busy]);

  async function create(event: FormEvent) {
    event.preventDefault(); setError(null);
    const expiration = neverExpires ? null : new Date(expiresAt).getTime();
    if (expiration !== null && (!Number.isFinite(expiration) || expiration <= Date.now())) {
      setError("Choose an expiration date in the future."); return;
    }
    setBusy("create");
    try {
      const { token, ...info } = await createMcpToken({ name: name.trim(), canWrite, expiresAt: expiration });
      setTokens(items => [info, ...items]); setSecret(token); setShowSecret(false); setCopied(false); setName("");
    } catch (error) { setError(error instanceof Error ? error.message : "Token could not be created."); }
    finally { setBusy(null); }
  }

  async function revoke(id: string): Promise<boolean> {
    setBusy(id); setError(null);
    try {
      const result = await revokeMcpToken(id);
      if (!result.revoked) throw new Error("Token was not found. Reload this page.");
      setTokens(items => items.filter(token => token.id !== id));
      return true;
    } catch (error) { setError(error instanceof Error ? error.message : "Token could not be revoked."); return false; }
    finally { setBusy(null); }
  }

  async function copyEndpoint() {
    try {
      await copyTextToClipboard(mcpEndpoint);
      setToast({ kind: "success", message: "MCP server address copied." });
    } catch {
      setToast({ kind: "error", message: "The address could not be copied. Select it and copy it manually." });
    }
  }

  async function copyToken() {
    if (!secret) return;
    try {
      await copyTextToClipboard(secret);
      setCopied(true);
      window.clearTimeout(copiedTimeout.current);
      copiedTimeout.current = window.setTimeout(() => setCopied(false), 1400);
    } catch {
      setError("Copy failed. Show and copy the token manually.");
    }
  }

  return <section id="account-mcp" className="account-page-card mcp-connections">
    <div className="account-card-heading"><div><span className="account-page-eyebrow">Integrations</span><h2>MCP connections</h2></div></div>
    <p className="account-page-muted">Connect Executor MCP or another MCP client to your saved family trees. Create a separate token for each connection.</p>
    <p className="account-page-muted">Use Streamable HTTP with an Authorization header: <code>Bearer &lt;token&gt;</code>. Use HTTPS for remote connections.</p>
    <div className="mcp-field mcp-endpoint-field"><span>Server endpoint:</span><div className="mcp-endpoint-row"><code className="mcp-endpoint-address">{mcpEndpoint}</code><button type="button" className="mcp-endpoint-copy" onClick={() => void copyEndpoint()} aria-label="Copy MCP server address" title="Copy address"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="11" height="12" rx="2" fill="none" stroke="currentColor" strokeWidth="1.7"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h2" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/></svg></button></div></div>
    <form className="mcp-token-form" onSubmit={event => void create(event)}>
      <label className="mcp-field">Connection name<input value={name} onChange={event => setName(event.target.value)} placeholder="For example: Executor MCP" maxLength={80} required disabled={busy !== null || secret !== null} /></label>
      <label className="mcp-field">Access<SearchableSelect aria-label="Access" value={canWrite ? "write" : "read"} onChange={event => setCanWrite(event.target.value === "write")} disabled={busy !== null || secret !== null}>
        <option value="read">Read only</option><option value="write">Read and edit people and relationships</option>
      </SearchableSelect></label>
      <label className="mcp-check"><input type="checkbox" checked={neverExpires} onChange={event => setNeverExpires(event.target.checked)} disabled={busy !== null || secret !== null} />No expiration date</label>
      {!neverExpires && <label className="mcp-field">Expires on<input type="datetime-local" value={expiresAt} onChange={event => setExpiresAt(event.target.value)} required disabled={busy !== null || secret !== null} /></label>}
      <button className="control-button control-button-lime" type="submit" disabled={loading || busy !== null || secret !== null}>{busy === "create" ? "Creating…" : "Create MCP token"}</button>
    </form>
    {secret && <div className="mcp-new-secret" role="status">
      <strong>Save your token now. It is shown only once.</strong>
      <input type={showSecret ? "text" : "password"} value={secret} readOnly aria-label="New MCP token" autoComplete="off" spellCheck={false} />
      <div className="mcp-token-actions">
        <button type="button" className="control-button" onClick={() => setShowSecret(value => !value)} aria-label={showSecret ? "Hide token" : "Show token"} title={showSecret ? "Hide token" : "Show token"}>
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            {showSecret ? <><path d="M3 3l18 18" /><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8" /><path d="M9.9 5.2A10.8 10.8 0 0 1 12 5c5 0 8.5 4.2 9.5 7-.4 1.1-1.1 2.2-2.1 3.2M6.2 6.2C4.2 7.5 3 9.4 2.5 12c.8 2.2 3.1 5 7.1 6.3" /></> : <><path d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7Z" /><circle cx="12" cy="12" r="2.5" /></>}
          </svg>
        </button>
        <button type="button" className="control-button" aria-label={copied ? "Token copied" : "Copy token"} title={copied ? "Token copied" : "Copy token"} onClick={() => void copyToken()}>
          {copied ? <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 4.5 4.5L19 7" /></svg> : <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><rect x="8" y="8" width="11" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h2" /></svg>}
        </button>
        <button type="button" className="control-button mcp-token-confirm" aria-label="I saved the token" title="I saved the token" onClick={() => { setSecret(null); setShowSecret(false); }}>
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 4.5 4.5L19 7" /></svg>
        </button>
      </div>
    </div>}
    {error && <p role="alert" className="account-page-error">{error}</p>}
    {toast && <GedFlowToast kind={toast.kind} message={toast.message} />}
    {loading && <p className="account-page-muted">Loading connections…</p>}
    {!loading && tokens.length === 0 && <p className="account-page-muted">No MCP connections yet.</p>}
    <div className={`mcp-token-list${tokens.length ? " has-tokens" : ""}`}>{tokens.map(token => {
      const expired = token.expiresAt !== null && new Date(token.expiresAt).getTime() <= Date.now();
      return <article key={token.id} className="mcp-token-item">
        <div className="mcp-token-details">
          <div className="mcp-token-identity"><h3>{token.name}</h3><code>{token.prefix}…</code></div>
          <div className="mcp-token-attributes">
            <span className="mcp-token-attribute"><small>Access</small><span>{token.canWrite ? "Read and edit" : "Read only"}</span></span>
            <span className={`mcp-token-attribute mcp-token-status${expired ? " is-expired" : ""}`}><small>Status</small><span>{expired ? "Expired" : "Active"}</span></span>
            <span className="mcp-token-attribute"><small>Expires</small><span>{formatDate(token.expiresAt)}</span></span>
            <span className="mcp-token-attribute"><small>Last used</small><span>{token.lastUsedAt ? formatDate(token.lastUsedAt) : "Not used yet"}</span></span>
          </div>
        </div>
        <button type="button" className="account-tree-delete" disabled={busy !== null} aria-label={`Revoke ${token.name}`} onClick={() => setPendingRevoke(token)}>{busy === token.id ? "Revoking…" : "Revoke"}</button>
      </article>;
    })}</div>
    <p className="account-page-muted">Revoking a token disconnects that client on its next request. Other connections remain active. Browser-only guest trees must first be saved to your account.</p>
    {pendingRevoke && <div className="mcp-confirm-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && busy === null) setPendingRevoke(null); }}>
      <section className="mcp-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="mcp-revoke-title" aria-describedby="mcp-revoke-description">
        <span className="account-page-eyebrow">Remove connection</span>
        <h2 id="mcp-revoke-title">Revoke {pendingRevoke.name}?</h2>
        <p id="mcp-revoke-description">This client will lose access to your family trees. You can’t undo this action.</p>
        <div className="mcp-confirm-actions">
          <button type="button" className="control-button" disabled={busy !== null} autoFocus onClick={() => setPendingRevoke(null)}>Cancel</button>
          <button type="button" className="account-tree-delete" disabled={busy !== null} onClick={async () => { if (await revoke(pendingRevoke.id)) setPendingRevoke(null); }}>{busy === pendingRevoke.id ? "Revoking…" : "Revoke connection"}</button>
        </div>
      </section>
    </div>}
  </section>;
}
