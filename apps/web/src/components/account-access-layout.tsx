import type { ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';

export function AccountAccessLayout({ title, description, children, icon, backHref = '/account', backLabel = 'Back to sign in' }: {
  title: string; description: string; children: ReactNode; icon?: ReactNode; backHref?: string; backLabel?: string;
}) {
  return <main className="account-page account-access-page">
    <div className="account-access-shell">
      <a className="account-access-brand" href="/" aria-label="GedFlow home">
        <img src="/gf_green.svg" alt="" width="30" height="47" /><span>GedFlow</span>
      </a>
      <section className="account-access-card" aria-labelledby="account-access-title">
        <header className={`account-access-heading${icon ? ' account-access-heading-with-icon' : ''}`}>
          {icon && <span className="account-access-result-icon">{icon}</span>}
          <div>
            <h1 id="account-access-title">{title}</h1>
            <p>{description}</p>
          </div>
        </header>
        {children}
      </section>
      <a className="account-access-back" href={backHref}><ArrowLeft size={16} aria-hidden="true" />{backLabel}</a>
    </div>
  </main>;
}
