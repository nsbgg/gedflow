import { Link } from "@tanstack/react-router";
import { AccountAvatar } from "./account-avatar";
import { authClient } from "../auth/client";

export function SiteHeader() {
  const session = authClient.useSession();

  return (
    <header className="home-nav-wrap">
      <Link className="home-brand" to="/" aria-label="GedFlow home">
        <img src="/gf_green.svg" alt="" />
        <span>GedFlow</span>
      </Link>
      <nav className="home-nav" aria-label="Main navigation">
        <Link to="/docs">Docs</Link>
      </nav>
      <div className="home-nav-actions">
        <Link className="home-nav-action" to="/editor">Open editor</Link>
        <Link
          className="home-account-link"
          to="/account"
          onClick={() => window.sessionStorage.setItem("gedflow-account-return-to", window.location.pathname === "/editor" ? "/editor" : "/")}
          aria-label="Account"
          title="Account"
        >
          {session.data?.user ? (
            <AccountAvatar className="home-account-avatar" user={session.data.user} size={32} alt="" />
          ) : (
            <svg className="home-account-icon" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="8" r="3.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
              <path d="M4.5 20c.9-3.2 3.4-5 7.5-5s6.6 1.8 7.5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          )}
        </Link>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="home-footer">
      <Link className="home-brand" to="/" aria-label="GedFlow home">
        <img src="/gf_green.svg" alt="" />
        <span>GedFlow</span>
      </Link>
      <Link to="/editor">Editor</Link>
      <Link to="/docs">Documentation</Link>
      <a href="https://github.com/nsbgg/gedflow" target="_blank" rel="noreferrer">Source code</a>
    </footer>
  );
}
