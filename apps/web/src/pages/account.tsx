import { PasswordInput } from '../components/password-input';
import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Pencil } from "lucide-react";
import { authClient } from "../auth/client";
import { useAuthCapabilities } from '../auth/capabilities';
import { AccountAvatar } from "../components/account-avatar";
import { GedFlowToast } from "../components/gedflow-toast";
import { ConfirmDialog } from "../components/confirm-dialog";
import { McpConnections } from "../components/mcp-connections";
import { AccountAccessLayout } from '../components/account-access-layout';
import { AccountSecurity } from '../components/account-security';
import { AccountData } from '../components/account-data';
import { TreeInvitationAcceptance } from '../components/tree-sharing';
import { PasskeySignIn } from '../components/passkey-sign-in';
import { deleteAccountTree, listAccountTrees, type AccountTree } from "../auth/tree-api";

function formatUpdatedAt(value: string | Date) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown" : date.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
}

export default function AccountPage() {
  const navigate = useNavigate();
  const [accountReturnTo] = useState<"/" | "/editor">(() => {
    if (typeof window === "undefined") return "/";
    const returnTo = window.sessionStorage.getItem("gedflow-account-return-to");
    window.sessionStorage.removeItem("gedflow-account-return-to");
    return returnTo === "/editor" ? "/editor" : "/";
  });
  const session = authClient.useSession();
  const capabilities = useAuthCapabilities();
  const sessionUsername = (session.data?.user as { username?: string | null } | undefined)?.username ?? "";
  const [profileDraft, setProfileDraft] = useState({ name: session.data?.user?.name ?? "", email: session.data?.user?.email ?? "", username: sessionUsername });
  const [editingProfileFields, setEditingProfileFields] = useState<Set<"name" | "email" | "username">>(() => new Set());
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileMessage, setProfileMessage] = useState<string | null>(null);
  const [trees, setTrees] = useState<AccountTree[]>([]);
  const [loadingTrees, setLoadingTrees] = useState(true);
  const [treeError, setTreeError] = useState<string | null>(null);
  const [deletingTreeId, setDeletingTreeId] = useState<string | null>(null);
  const [treeToDelete, setTreeToDelete] = useState<AccountTree | null>(null);
  const [authMode, setAuthMode] = useState<"sign-in" | "sign-up">("sign-in");
  const [authName, setAuthName] = useState("");
  const [authUsername, setAuthUsername] = useState("");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authPasswordConfirmation, setAuthPasswordConfirmation] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authMessage, setAuthMessage] = useState<string | null>(null);
  const [accountLayout, setAccountLayout] = useState<"bento" | "sidebar">(() => {
    if (typeof window === "undefined") return "bento";
    return window.localStorage.getItem("gedflow-account-layout") === "sidebar" ? "sidebar" : "bento";
  });

  useEffect(() => {
    window.localStorage.setItem("gedflow-account-layout", accountLayout);
  }, [accountLayout]);

  useEffect(() => {
    if (editingProfileFields.size) return;
    setProfileDraft({ name: session.data?.user?.name ?? "", email: session.data?.user?.email ?? "", username: sessionUsername });
  }, [session.data?.user?.id, session.data?.user?.name, session.data?.user?.email, sessionUsername, editingProfileFields.size]);

  useEffect(() => {
    if (!profileMessage) return;
    const timer = window.setTimeout(() => setProfileMessage(null), 3800);
    return () => window.clearTimeout(timer);
  }, [profileMessage]);

  function selectAccountSection(sectionId: string) {
    document.getElementById(sectionId)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function openTree(treeId: string) {
    window.localStorage.setItem("gedflow-active-tree-id", treeId);
    void navigate({ to: "/editor" });
  }

  function startNewTree() {
    window.localStorage.removeItem("gedflow-active-tree-id");
    window.sessionStorage.setItem("gedflow-start-new-tree", "true");
    void navigate({ to: "/editor" });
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
    setAuthMessage(null);
    if (authMode === "sign-up" && authPassword !== authPasswordConfirmation) {
      setAuthMessage("Passwords do not match.");
      return;
    }
    setAuthBusy(true);
    try {
      const loginIdentifier = authEmail.trim();
      const result = authMode === "sign-in"
        ? loginIdentifier.includes("@")
          ? await authClient.signIn.email({ email: loginIdentifier, password: authPassword })
          : await authClient.signIn.username({ username: loginIdentifier.toLowerCase(), password: authPassword })
        : await authClient.signUp.email({ name: authName.trim() || authUsername.trim(), username: authUsername.trim().toLowerCase(), email: authEmail, password: authPassword, callbackURL: `${window.location.origin}/account` });
      if (result.error?.code === 'EMAIL_NOT_VERIFIED') {
        setAuthMessage('Verify your email address before signing in. Enter your email address to request a new verification email.');
        return;
      }
      if (result.error) throw new Error(result.error.message || "Authentication failed");
      if (result.data && 'twoFactorRedirect' in result.data && result.data.twoFactorRedirect) return;
      setAuthPassword("");
      setAuthPasswordConfirmation("");
      setAuthMessage(authMode === "sign-in" ? "Signed in." : capabilities?.requireEmailVerification
        ? "Account created. Verify your email address before signing in." : "Account created.");
    } catch (error: unknown) {
      console.error("Account authentication failed", error);
      setAuthMessage("We couldn't sign you in. Check your details and try again.");
    } finally {
      setAuthBusy(false);
    }
  }

  function cancelProfileField(field: "name" | "email" | "username") {
    const values = { name: session.data?.user?.name ?? "", email: session.data?.user?.email ?? "", username: sessionUsername };
    setProfileDraft((current) => ({ ...current, [field]: values[field] }));
    setEditingProfileFields((current) => { const next = new Set(current); next.delete(field); return next; });
    setProfileMessage(null);
  }

  async function saveProfileField(field: "name" | "email" | "username") {
    const value = field === 'email' ? profileDraft[field].trim().toLowerCase() : profileDraft[field].trim();
    if (field === 'email' && value === session.data?.user?.email.toLowerCase()) {
      cancelProfileField(field);
      return;
    }
    if (field === "name" && (!value || value.length > 80)) {
      setProfileMessage("Enter a name between 1 and 80 characters.");
      return;
    }
    if (field === "email" && (!value || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))) {
      setProfileMessage("Enter a valid email address.");
      return;
    }
    if (field === "username" && !/^[a-zA-Z0-9_.]{3,30}$/.test(value)) {
      setProfileMessage("Use 3–30 letters, numbers, periods, or underscores for the username.");
      return;
    }
    if (field === "email" && value !== session.data?.user?.email) {
      if (!capabilities?.emailChange) {
        setProfileMessage("Email verification is not configured on this instance, so your email was not changed.");
        return;
      }
    }
    setProfileBusy(true);
    setProfileMessage(null);
    try {
      const result = field === 'email'
        ? await authClient.changeEmail({ newEmail: value, callbackURL: `${window.location.origin}/account` })
        : await authClient.updateUser(field === "username" ? { username: value.toLowerCase() } : { name: value });
      if (result.error) throw new Error(result.error.message || "Profile field could not be saved");
      await session.refetch();
      setEditingProfileFields((current) => { const next = new Set(current); next.delete(field); return next; });
      setProfileMessage(field === 'email' ? 'Check your new email address to confirm the change. Your current email stays active until then.'
        : `${field === "name" ? "Name" : "Username"} saved.`);
    } catch (error: unknown) {
      console.error("Account setting could not be saved", error);
      setProfileMessage(field === "username" ? "That username could not be saved. It may already be in use." : "That account setting could not be saved.");
    } finally {
      setProfileBusy(false);
    }
  }

  async function sendVerification() {
    if (profileBusy) return;
    const report = session.data?.user ? setProfileMessage : setAuthMessage;
    const email = session.data?.user?.email || authEmail.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { report('Enter your email address to request a verification email.'); return; }
    setProfileBusy(true);
    try {
      const result = await authClient.sendVerificationEmail({ email, callbackURL: `${window.location.origin}/account` });
      if (result.error) throw new Error('Email delivery failed');
      report('If this address needs verification, a new email has been sent. Check your inbox and spam folder.');
    } catch { report('The verification email could not be sent. Please try again later.'); }
    finally { setProfileBusy(false); }
  }

  if (!session.data?.user) {
    return (
      <AccountAccessLayout title={authMode === 'sign-in' ? 'Welcome back' : 'Create your account'}
        description={authMode === 'sign-in' ? 'Sign in to pick up your family story.' : 'Save your family trees and keep your family story together.'}
        backHref={accountReturnTo} backLabel="Back to GedFlow">
          <TreeInvitationAcceptance signedIn={false} />
          <form className="account-page-auth-form" onSubmit={(event) => void submitAccount(event)}>
            {authMode === "sign-up" && <label className="account-auth-field">Name<input value={authName} onChange={(event) => setAuthName(event.target.value)} autoComplete="name" /></label>}
            {authMode === "sign-up" && <label className="account-auth-field">Username<input value={authUsername} onChange={(event) => setAuthUsername(event.target.value)} autoComplete="username" minLength={3} maxLength={30} required /></label>}
            <label className="account-auth-field">{authMode === "sign-in" ? "Email or username" : "Email"}<input type={authMode === "sign-in" ? "text" : "email"} value={authEmail} onChange={(event) => setAuthEmail(event.target.value)} placeholder={authMode === "sign-in" ? "you@example.com or username" : "you@example.com"} autoComplete={authMode === "sign-in" ? "username" : "email"} required /></label>
            <div className="account-auth-field"><div className="account-password-heading"><label htmlFor="account-page-password">Password</label>{authMode === 'sign-in' && <a href="/reset-password">Forgot password?</a>}</div><PasswordInput id="account-page-password" value={authPassword} onChange={(event) => setAuthPassword(event.target.value)} autoComplete={authMode === "sign-in" ? "current-password" : "new-password"} minLength={8} required />{authMode === "sign-up" && <small>At least 8 characters</small>}</div>
            {authMode === "sign-up" && <label className="account-auth-field">Confirm password<PasswordInput value={authPasswordConfirmation} onChange={(event) => setAuthPasswordConfirmation(event.target.value)} autoComplete="new-password" minLength={8} required aria-invalid={authPasswordConfirmation.length > 0 && authPassword !== authPasswordConfirmation} /></label>}
            <button type="submit" className="control-button control-button-lime" disabled={authBusy}>{authBusy ? "Please wait…" : authMode === "sign-in" ? "Sign in" : "Create account"}</button>
            <button type="button" className="account-mode-toggle" onClick={() => { setAuthMode(authMode === "sign-in" ? "sign-up" : "sign-in"); setAuthPasswordConfirmation(""); setAuthMessage(null); }}>{authMode === "sign-in" ? "Create an account" : "Already have an account? Sign in"}</button>
          </form>
          {authMode === 'sign-in' && <PasskeySignIn />}
          {capabilities?.emailVerification && authMessage?.includes('Verify your email') && <button type="button" className="control-button" disabled={profileBusy} onClick={() => void sendVerification()}>Resend verification email</button>}
          {authMessage && <p className="account-access-notice" role="status">{authMessage}</p>}
      </AccountAccessLayout>
    );
  }

  return (
    <main className={`account-page account-page-${accountLayout}`}>
      <header className="account-page-header">
        <button type="button" className="account-back-button" onClick={() => void navigate({ to: accountReturnTo })} aria-label="Back" title="Back"><ArrowLeft aria-hidden="true" /></button>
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
          <button type="button" className="account-signout-button account-icon-button" onClick={() => { setAuthMode('sign-in'); void authClient.signOut(); }} aria-label="Sign out" title="Sign out">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 4H5.5A1.5 1.5 0 0 0 4 5.5v13A1.5 1.5 0 0 0 5.5 20H10M14 8l4 4-4 4M8 12h10" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
        </div>
      </header>

      <div className="account-page-body">
        <TreeInvitationAcceptance key={session.data.user.id} signedIn />
        <aside className="account-sidebar" aria-label="Account sections">
          <span className="account-page-eyebrow">Account menu</span>
          <nav>
            <button type="button" onClick={() => selectAccountSection("account-settings")}>Profile</button>
            <button type="button" onClick={() => selectAccountSection("account-security")}>Security</button>
            <button type="button" onClick={() => selectAccountSection("account-trees")}>Family trees</button>
            <button type="button" onClick={() => selectAccountSection("account-mcp")}>MCP connections</button>
            <button type="button" onClick={() => selectAccountSection('account-data')}>Your data</button>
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
            {(["name", "email", "username"] as const).map((field) => {
              const labels = { name: "Name", email: "Email", username: "Username" };
              const values = { name: session.data?.user?.name ?? "", email: session.data?.user?.email ?? "", username: sessionUsername || "Not set" };
              const isEditing = editingProfileFields.has(field);
              return <div className="account-detail-row" key={field}>
                <dt>{labels[field]}</dt>
                <dd className="account-detail-content">
                  {isEditing
                    ? <input className="account-profile-input" type={field === "email" ? "email" : "text"} value={profileDraft[field]} onChange={(event) => setProfileDraft((current) => ({ ...current, [field]: event.target.value }))} autoComplete={field === "name" ? "name" : field} minLength={field === "username" ? 3 : undefined} maxLength={field === "name" ? 80 : field === "username" ? 30 : undefined} pattern={field === "username" ? "[A-Za-z0-9_.]+" : undefined} required aria-label={labels[field]} />
                    : <span className="account-profile-value">{values[field]}</span>}
                  <div className="account-profile-row-actions">
                    {isEditing ? <>
                      <button type="button" className="account-profile-cancel" onClick={() => cancelProfileField(field)} disabled={profileBusy} aria-label={`Cancel ${labels[field]} edit`} title="Cancel">
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
                      </button>
                      <button type="button" className="account-profile-save" onClick={() => void saveProfileField(field)} disabled={profileBusy} aria-label={`Save ${labels[field]}`} title={profileBusy ? "Saving" : "Save"}>
                        {profileBusy ? <span className="account-profile-saving" aria-hidden="true" /> : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4.5 4.5L19 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>}
                      </button>
                    </> : <button type="button" className="account-profile-edit" aria-label={`Edit ${labels[field]}`} title={`Edit ${labels[field]}`} onClick={() => {
                      setProfileDraft((current) => ({ ...current, [field]: values[field] === "Not set" ? "" : values[field] }));
                      setEditingProfileFields((current) => new Set(current).add(field));
                      setProfileMessage(null);
                    }}>
                      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14.5 6.5 3 3M4 20l4.3-.9L19.2 8.2a2.12 2.12 0 0 0-3-3L5.3 16.1 4 20Z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>
                    </button>}
                  </div>
                </dd>
              </div>;
            })}
          </dl>
          <p className="account-page-muted">{session.data.user.emailVerified ? 'Email address verified.' : 'Email address not verified.'}</p>
          {!session.data.user.emailVerified && capabilities?.emailVerification && <button type="button" className="control-button" disabled={profileBusy} onClick={() => void sendVerification()}>Send verification email</button>}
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
                  <small>{tree.role && tree.role !== 'owner' ? `Shared · ${tree.role}` : tree.sourceFormat || "native"} {"\u00B7"} Updated {formatUpdatedAt(tree.updatedAt)}</small>
                </div>
                <div className="account-tree-actions">
                <button type="button" className="account-tree-edit account-icon-button" onClick={() => void navigate({ to: "/account/trees/$treeId", params: { treeId: tree.id } })} aria-label={`Edit ${tree.title}`} title="Edit family tree"><Pencil aria-hidden="true" /></button>
                <button type="button" className="account-tree-open" onClick={() => openTree(tree.id)}>Open</button>
                <button type="button" className="account-tree-delete" onClick={() => setTreeToDelete(tree)} disabled={deletingTreeId === tree.id || (!!tree.role && tree.role !== 'owner')}>
                  {deletingTreeId === tree.id ? "Deleting…" : "Delete"}
                </button>
                </div>
              </article>
            ))}
          </div>
        </section>
        <AccountSecurity key={`security-${session.data.user.id}`} userId={session.data.user.id} twoFactorEnabled={session.data.user.twoFactorEnabled === true} onUpdate={() => session.refetch()} />
        <McpConnections key={session.data.user.id} />
        <AccountData key={`data-${session.data.user.id}`} />
        </div>
      </div>
      {profileMessage && <GedFlowToast kind={profileMessage.includes("could not") || profileMessage.includes("valid") || profileMessage.includes("Use 3") || profileMessage.includes("not configured") ? "error" : "success"} message={profileMessage} />}
      <ConfirmDialog
        open={treeToDelete !== null}
        title={treeToDelete ? `Delete \u201C${treeToDelete.title}\u201D?` : "Delete family tree?"}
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
