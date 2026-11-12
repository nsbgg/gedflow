import { useState, type FormEvent } from 'react';
import { ShieldCheck } from 'lucide-react';
import { authClient } from '../auth/client';
import { AccountAccessLayout } from '../components/account-access-layout';

export default function TwoFactorPage() {
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); if (busy) return;
    setBusy(true); setError('');
    try {
      const result = recovery ? await authClient.twoFactor.verifyBackupCode({ code: code.trim(), trustDevice: false })
        : await authClient.twoFactor.verifyTotp({ code: code.trim(), trustDevice: false });
      if (result.error) {
        setError(result.error.status === 429 ? 'Too many attempts. Wait a minute before trying again.'
          : 'That code could not be verified. Check the code, or sign in again if your request has expired.');
        return;
      }
      const destination = window.sessionStorage.getItem('gedflow-2fa-return-to');
      window.sessionStorage.removeItem('gedflow-2fa-return-to');
      window.location.assign(destination === '/editor' ? '/editor' : '/account');
    } catch { setError('Verification is unavailable. Please try again.'); }
    finally { setBusy(false); }
  }
  return <AccountAccessLayout title={recovery ? 'Use a recovery code' : 'Verify your sign-in'} description={recovery ? 'Enter one of the recovery codes you saved when setting up two-factor authentication.' : 'Enter the six-digit code from your authenticator app.'} icon={<ShieldCheck size={26} aria-hidden="true" />}>
    <form className="account-page-auth-form" onSubmit={event => void submit(event)} aria-busy={busy}>
      <label className="account-auth-field">{recovery ? 'Recovery code' : 'Authenticator code'}<input key={String(recovery)} autoComplete="one-time-code" inputMode={recovery ? 'text' : 'numeric'} pattern={recovery ? undefined : '[0-9]{6}'} maxLength={recovery ? 32 : 6} value={code} onChange={e => setCode(recovery ? e.target.value : e.target.value.replace(/\D/g, ''))} disabled={busy} required /></label>
      <button type="submit" className="control-button control-button-lime" disabled={busy}>{busy ? 'Verifying...' : 'Verify and sign in'}</button>
    </form>
    {error && <p className="account-access-notice account-access-notice-error" role="alert">{error}</p>}
    <button type="button" className="account-access-text-button" disabled={busy} onClick={() => { setRecovery(!recovery); setCode(''); setError(''); }}>{recovery ? 'Use an authenticator code' : 'Use a recovery code instead'}</button>
  </AccountAccessLayout>;
}
