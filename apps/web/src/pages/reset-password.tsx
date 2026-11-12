import { PasswordInput } from '../components/password-input';
import { useState, type FormEvent } from 'react';
import { authClient } from '../auth/client';
import { useAuthCapabilities } from '../auth/capabilities';
import { Check, Mail, AlertCircle, LoaderCircle } from 'lucide-react';
import { AccountAccessLayout } from '../components/account-access-layout';

export default function ResetPasswordPage() {
  const capabilities = useAuthCapabilities();
  const [query] = useState(() => new URLSearchParams(window.location.search));
  const token = query.has('error') ? null : query.get('token');
  const invalidLink = query.has('error');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !capabilities?.passwordReset) return;
    setError('');
    if (token && password !== confirmation) { setError('Passwords do not match.'); return; }
    setBusy(true);
    try {
      const result = token
        ? await authClient.resetPassword({ token, newPassword: password })
        : await authClient.requestPasswordReset({ email: email.trim(), redirectTo: `${window.location.origin}/reset-password` });
      if (result.error) throw new Error('Request failed');
      setDone(true);
      setPassword('');
      setConfirmation('');
      if (token) window.history.replaceState(null, '', '/reset-password');
    } catch {
      setError(token ? 'This reset link could not be used. It may have expired or already been used. Request a new link.'
        : 'The reset email could not be requested. Please try again later.');
    } finally { setBusy(false); }
  }
  return <AccountAccessLayout
    icon={done ? token ? <Check size={26} aria-hidden="true" /> : <Mail size={26} aria-hidden="true" /> : undefined}
    title={done ? token ? 'Password updated' : 'Check your inbox' : token ? 'Choose a new password' : 'Reset your password'}
    description={done ? token ? 'Your account is ready for you again.' : 'Your next step is in your email.'
      : token ? 'Set a new password to get back to your family story.' : 'Enter your account email and we will send you a reset link.'}>
    {capabilities === null ? <p className="account-access-notice" role="status"><LoaderCircle size={20} aria-hidden="true" />Loading account options...</p>
      : !capabilities.passwordReset ? <div className="account-access-notice" role="status"><AlertCircle size={20} aria-hidden="true" /><p>Password reset by email is unavailable on this instance. Contact the instance administrator for help.</p></div>
      : done ? <div className="account-access-result" role="status">
        <p>{token ? 'Your password has been reset. Sign in with your new password.'
          : 'If an account exists for this address, you will receive a password reset link. Check your inbox and spam folder.'}</p>
        {token ? <a className="control-button control-button-lime account-access-action" href="/account">Sign in</a>
          : <><p className="account-access-hint">The link is valid for one hour and can only be used once.</p><button className="account-access-text-button" type="button" onClick={() => { setDone(false); setError(''); }}>Use a different email address</button></>}
      </div>
      : <>
        {invalidLink && <p className="account-access-notice account-access-notice-error" role="alert"><AlertCircle size={20} aria-hidden="true" />This reset link has expired or is invalid. Request a new one below.</p>}
        <form className="account-page-auth-form" aria-busy={busy} onSubmit={event => void submit(event)}>
          <fieldset className="account-access-fields" disabled={busy}>
          {token ? <>
            <label className="account-auth-field">New password<PasswordInput autoComplete="new-password" minLength={8} maxLength={128} aria-describedby="password-help" value={password} onChange={event => setPassword(event.target.value)} required /><small id="password-help">Use at least 8 characters.</small></label>
            <label className="account-auth-field">Confirm password<PasswordInput autoComplete="new-password" minLength={8} maxLength={128} aria-invalid={confirmation.length > 0 && password !== confirmation} value={confirmation} onChange={event => setConfirmation(event.target.value)} required /></label>
          </> : <label className="account-auth-field">Email address<input type="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={event => setEmail(event.target.value)} required /></label>}
          </fieldset>
          <button className="control-button control-button-lime" type="submit" disabled={busy}>{busy ? 'Please wait...' : token ? 'Save new password' : 'Send reset link'}</button>
        </form>
        {!token && <p className="account-access-hint">Reset links expire after one hour.</p>}
        {error && <p className="account-access-notice account-access-notice-error" role="alert"><AlertCircle size={20} aria-hidden="true" />{error}</p>}
        {token && <a className="account-access-secondary" href="/reset-password">Request a new reset link</a>}
      </>}
  </AccountAccessLayout>;
}
