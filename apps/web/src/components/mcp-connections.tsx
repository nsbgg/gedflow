import { useEffect, useState, type FormEvent } from "react";
import { createMcpToken, listMcpTokens, mcpEndpoint, revokeMcpToken, type McpTokenInfo } from "../auth/mcp-token-api";

const initialExpiration = () => new Date(Date.now() + 30 * 86400_000 - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
const formatDate = (date: string | null) => date ? new Date(date).toLocaleString() : "Never";

export function McpConnections() {
  const [tokens, setTokens] = useState<McpTokenInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [canWrite, setCanWrite] = useState(false);
  const [neverExpires, setNeverExpires] = useState(false);
  const [expiresAt, setExpiresAt] = useState(initialExpiration);
  const [secret, setSecret] = useState<string | null>(null);
  const [showSecret, setShowSecret] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void listMcpTokens().then(items => { if (active) setTokens(items); })
      .catch(() => { if (active) setError("MCP connections could not be loaded."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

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

  async function revoke(id: string) {
    setBusy(id); setError(null);
    try {
      const result = await revokeMcpToken(id);
      if (!result.revoked) throw new Error("Token was not found. Reload this page.");
      setTokens(items => items.filter(token => token.id !== id));
    } catch (error) { setError(error instanceof Error ? error.message : "Token could not be revoked."); }
    finally { setBusy(null); }
  }

  return <section id="account-mcp" className="account-page-card mcp-connections">
    <div className="account-card-heading"><div><span className="account-page-eyebrow">Integrations</span><h2>MCP connections</h2></div></div>
    <p className="account-page-muted">Connect Executor MCP or another MCP client to your saved family trees. Create a separate token for each connection.</p>
    <label className="mcp-field">Server endpoint<input readOnly value={mcpEndpoint} aria-label="MCP server endpoint" /></label>
    <p className="account-page-muted">Use Streamable HTTP with an Authorization header: <code>Bearer &lt;token&gt;</code>. Use HTTPS for remote connections.</p>
    <form className="mcp-token-form" onSubmit={event => void create(event)}>
      <label className="mcp-field">Connection name<input value={name} onChange={event => setName(event.target.value)} placeholder="For example: Executor MCP" maxLength={80} required disabled={busy !== null || secret !== null} /></label>
      <label className="mcp-field">Access<select value={canWrite ? "write" : "read"} onChange={event => setCanWrite(event.target.value === "write")} disabled={busy !== null || secret !== null}>
        <option value="read">Read only</option><option value="write">Read and edit people and relationships</option>
      </select></label>
      <label className="mcp-check"><input type="checkbox" checked={neverExpires} onChange={event => setNeverExpires(event.target.checked)} disabled={busy !== null || secret !== null} />No expiration date</label>
      {!neverExpires && <label className="mcp-field">Expires on<input type="datetime-local" value={expiresAt} onChange={event => setExpiresAt(event.target.value)} required disabled={busy !== null || secret !== null} /></label>}
      <button className="control-button control-button-lime" type="submit" disabled={loading || busy !== null || secret !== null}>{busy === "create" ? "Creating…" : "Create MCP token"}</button>
    </form>
    {secret && <div className="mcp-new-secret" role="status">
      <strong>Save your token now. It is shown only once.</strong>
      <input type={showSecret ? "text" : "password"} value={secret} readOnly aria-label="New MCP token" autoComplete="off" spellCheck={false} />
      <div className="mcp-token-actions">
        <button type="button" className="control-button" onClick={() => setShowSecret(value => !value)}>{showSecret ? "Hide" : "Show"}</button>
        <button type="button" className="control-button" onClick={() => { void navigator.clipboard.writeText(secret).then(() => setCopied(true)).catch(() => setError("Copy failed. Show and copy the token manually.")); }}>{copied ? "Copied" : "Copy token"}</button>
        <button type="button" className="control-button" onClick={() => { setSecret(null); setShowSecret(false); }}>I saved the token</button>
      </div>
    </div>}
    {error && <p role="alert" className="account-page-error">{error}</p>}
    {loading && <p className="account-page-muted">Loading connections…</p>}
    {!loading && tokens.length === 0 && <p className="account-page-muted">No MCP connections yet.</p>}
    <div className="mcp-token-list">{tokens.map(token => {
      const expired = token.expiresAt !== null && new Date(token.expiresAt).getTime() <= Date.now();
      return <article key={token.id} className="mcp-token-item">
        <div><h3>{token.name}</h3><code>{token.prefix}…</code><p>{token.canWrite ? "Read and edit" : "Read only"} · {expired ? "Expired" : "Active"}</p>
          <small>Expires: {formatDate(token.expiresAt)}<br />Last used: {token.lastUsedAt ? formatDate(token.lastUsedAt) : "Not used yet"}</small></div>
        <button type="button" className="account-tree-delete" disabled={busy !== null} aria-label={`Revoke ${token.name}`} onClick={() => void revoke(token.id)}>{busy === token.id ? "Revoking…" : "Revoke"}</button>
      </article>;
    })}</div>
    <p className="account-page-muted">Revoking a token disconnects that client on its next request. Other connections remain active. Browser-only guest trees must first be saved to your account.</p>
  </section>;
}
