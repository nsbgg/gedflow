import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "@tanstack/react-router";
import { authClient } from "../auth/client";
import { AccountAvatar } from "../components/account-avatar";
import { ConfirmDialog } from "../components/confirm-dialog";
import { McpConnections } from "../components/mcp-connections";
import { deleteAccountTree, listAccountTrees, type AccountTree } from "../auth/tree-api";
import "../../style.css";

function formatUpdatedAt(value: string | Date) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown" : date.toLocaleDateString();
}

export default function AccountPage() {
  const navigate = useNavigate();
  const session = authClient.useSession();
  const [trees, setTrees] = useState<AccountTree[]>([]);
  const [loadingTrees, setLoadingTrees] = useState(true);
  const [treeError, setTreeError] = useState<string | null>(null);
  const [deletingTreeId, setDeletingTreeId] = useState<string | null>(null);
  const [treeToDelete, setTreeToDelete] = useState<AccountTree | null>(null);
  const [authMode, setAuthMode] = useState<"sign-in" | "sign-up">("sign-in");
  const [authName, setAuthName] = useState("");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authMessage, setAuthMessage] = useState<string | null>(null);
  const [accountLayout, setAccountLayout] = useState<"bento" | "sidebar">(() => {
    if (typeof window === "undefined") return "bento";
    return window.localStorage.getItem("gedflow-account-layout") === "sidebar" ? "sidebar" : "bento";
  });

  useEffect(() => {
    window.localStorage.setItem("gedflow-account-layout", accountLayout);
  }, [accountLayout]);

  function selectAccountSection(sectionId: string) {
    document.getElementById(sectionId)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function openTree(treeId: string) {
    window.localStorage.setItem("gedflow-active-tree-id", treeId);
    void navigate({ to: "/" });
  }

  function startNewTree() {
    window.localStorage.removeItem("gedflow-active-tree-id");
    void navigate({ to: "/" });
  }

  useEffect(() => {
    if (!session.data?.user) {
      setLoadingTrees(false);
      return;
    }
    let cancelled = false;
    setLoadingTrees(true);
    setTreeError(null);
    void listAccountTrees()
      .then((items) => {
        if (!cancelled) setTrees(items);
      })
      .catch((error: unknown) => {
        console.error("Account trees could not be loaded", error);
        if (!cancelled) setTreeError("Your family trees could not be loaded.");
      })
      .finally(() => {
        if (!cancelled) setLoadingTrees(false);
      });
    return () => { cancelled = true; };
  }, [session.data?.user?.id]);

  async function removeTree(tree: AccountTree) {
    setDeletingTreeId(tree.id);
    try {
      await deleteAccountTree(tree.id);
      setTrees((current) => current.filter((item) => item.id !== tree.id));
      setTreeToDelete(null);
    } catch (error: unknown) {
      console.error("Account tree could not be deleted", error);
      setTreeError("The family tree could not be deleted.");
    } finally {
      setDeletingTreeId(null);
    }
  }

  async function submitAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAuthBusy(true);
    setAuthMessage(null);
    try {
      const result = authMode === "sign-in"
        ? await authClient.signIn.email({ email: authEmail, password: authPassword })
        : await authClient.signUp.email({ name: authName.trim() || authEmail.split("@")[0] || "GedFlow user", email: authEmail, password: authPassword });
      if (result.error) throw new Error(result.error.message || "Authentication failed");
      setAuthPassword("");
      setAuthMessage(authMode === "sign-in" ? "Signed in." : "Account created.");
    } catch (error: unknown) {
      console.error("Account authentication failed", error);
      setAuthMessage("We couldn't sign you in. Check your details and try again.");
    } finally {
      setAuthBusy(false);
    }
  }

  if (!session.data?.user) {
    return (
      <main className="account-page">
        <section className="account-page-card account-page-empty">
          <div className="account-empty-heading">
            <button type="button" className="account-back-button" onClick={() => void navigate({ to: "/" })} aria-label="Back to family tree" title="Back to family tree">←</button>
            <div>
              <span className="account-page-eyebrow">GedFlow</span>
              <h1>Account</h1>
            </div>
          </div>
          <p>Sign in to manage your account and family trees.</p>
          <form className="account-page-auth-form" onSubmit={(event) => void submitAccount(event)}>
            {authMode === "sign-up" && <input aria-label="Name" value={authName} onChange={(event) => setAuthName(event.target.value)} placeholder="Name" autoComplete="name" />}
            <input aria-label="Email" type="email" value={authEmail} onChange={(event) => setAuthEmail(event.target.value)} placeholder="Email" autoComplete="email" required />
            <input aria-label="Password" type="password" value={authPassword} onChange={(event) => setAuthPassword(event.target.value)} placeholder="Password" autoComplete={authMode === "sign-in" ? "current-password" : "new-password"} minLength={8} required />
            <button type="submit" className="control-button control-button-lime" disabled={authBusy}>{authBusy ? "Please wait…" : authMode === "sign-in" ? "Sign in" : "Create account"}</button>
            <button type="button" className="account-mode-toggle" onClick={() => setAuthMode(authMode === "sign-in" ? "sign-up" : "sign-in")}>{authMode === "sign-in" ? "Create an account" : "Already have an account? Sign in"}</button>
          </form>
          {authMessage && <p className="account-message" role="status">{authMessage}</p>}
        </section>
      </main>
    );
  }

  return (
    <main className={`account-page account-page-${accountLayout}`}>
      <header className="account-page-header">
        <button type="button" className="account-back-button" onClick={() => void navigate({ to: "/" })} aria-label="Back to family tree" title="Back to family tree">←</button>
        <div>
          <span className="account-page-eyebrow">GedFlow</span>
          <h1>Account</h1>
        </div>
        <div className="account-page-actions">
          <div className="account-layout-toggle" role="group" aria-label="Account page layout">
            <button type="button" className={accountLayout === "bento" ? "is-active" : ""} aria-label="Use grid layout" title="Grid layout" aria-pressed={accountLayout === "bento"} onClick={() => setAccountLayout("bento")}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="6" height="6" rx="1" /><rect x="14" y="4" width="6" height="6" rx="1" /><rect x="4" y="14" width="6" height="6" rx="1" /><rect x="14" y="14" width="6" height="6" rx="1" /></svg>
            </button>
            <button type="button" className={accountLayout === "sidebar" ? "is-active" : ""} aria-label="Use menu layout" title="Menu layout" aria-pressed={accountLayout === "sidebar"} onClick={() => setAccountLayout("sidebar")}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="5" height="14" rx="1" /><path d="M13 7h7M13 12h7M13 17h7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
            </button>
          </div>
          <button type="button" className="account-signout-button account-icon-button" onClick={() => void authClient.signOut()} aria-label="Sign out" title="Sign out">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 4H5.5A1.5 1.5 0 0 0 4 5.5v13A1.5 1.5 0 0 0 5.5 20H10M14 8l4 4-4 4M8 12h10" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
        </div>
      </header>

      <div className="account-page-body">
        <aside className="account-sidebar" aria-label="Account sections">
          <span className="account-page-eyebrow">Account menu</span>
          <nav>
            <button type="button" onClick={() => selectAccountSection("account-settings")}>Profile</button>
            <button type="button" onClick={() => selectAccountSection("account-trees")}>Family trees</button>
            <button type="button" onClick={() => selectAccountSection("account-mcp")}>MCP connections</button>
          </nav>
        </aside>

        <div className="account-page-grid">
        <section id="account-settings" className="account-page-card account-settings-card">
          <div className="account-card-heading">
            <div>
              <span className="account-page-eyebrow">Profile</span>
              <h2>Account settings</h2>
            </div>
            <AccountAvatar className="account-page-avatar" user={session.data.user} size={44} alt="" />
          </div>
          <dl className="account-details">
            <div><dt>Name</dt><dd>{session.data.user.name}</dd></div>
            <div><dt>Email</dt><dd>{session.data.user.email}</dd></div>
          </dl>
          <p className="account-page-muted">Profile editing and account privacy controls will be managed here.</p>
        </section>

        <section id="account-trees" className="account-page-card account-trees-card">
          <div className="account-card-heading">
            <div>
              <span className="account-page-eyebrow">Workspace</span>
              <h2>Your family trees</h2>
            </div>
            <button type="button" className="control-button control-button-lime account-new-tree-button" onClick={startNewTree}>New tree</button>
          </div>
          {loadingTrees && <p className="account-page-muted">Loading family trees…</p>}
          {treeError && <p className="account-page-error" role="alert">{treeError}</p>}
          {!loadingTrees && !treeError && trees.length === 0 && <p className="account-page-muted">No saved family trees yet. Import one from the family tree view.</p>}
          <div className="account-tree-list">
            {trees.map((tree) => (
              <article className="account-tree-item" key={tree.id}>
                <div>
                  <h3>{tree.title}</h3>
                  <small>{tree.sourceFormat || "native"} · Updated {formatUpdatedAt(tree.updatedAt)}</small>
                </div>
                <div className="account-tree-actions">
                <button type="button" className="account-tree-open" onClick={() => openTree(tree.id)}>Open</button>
                <button type="button" className="account-tree-delete" onClick={() => setTreeToDelete(tree)} disabled={deletingTreeId === tree.id}>
                  {deletingTreeId === tree.id ? "Deleting…" : "Delete"}
                </button>
                </div>
              </article>
            ))}
          </div>
        </section>
        <McpConnections key={session.data.user.id} />
        </div>
      </div>
      <ConfirmDialog
        open={treeToDelete !== null}
        title={treeToDelete ? `Delete “${treeToDelete.title}”?` : "Delete family tree?"}
        message="This cannot be undone."
        confirmLabel="Delete"
        cancelLabel="Cancel"
        busy={treeToDelete !== null && deletingTreeId === treeToDelete.id}
        busyLabel="Deleting…"
        onCancel={() => {
          if (!deletingTreeId) setTreeToDelete(null);
        }}
        onConfirm={() => treeToDelete ? removeTree(treeToDelete) : undefined}
      />
    </main>
  );
}
