import { PasswordInput } from './password-input';
import { useEffect, useState, type FormEvent } from 'react';
import { KeyRound, ShieldCheck, LockKeyhole, Plus, Trash2 } from 'lucide-react';
import QRCode from 'qrcode';
import { authClient } from '../auth/client';
import { ConfirmDialog } from './confirm-dialog';

type PasskeyItem = { id: string; name?: string | null; createdAt?: Date | string | null };
type SecurityMode = 'password' | 'enable' | 'disable' | 'recovery' | null;

export function AccountSecurity({ userId, twoFactorEnabled, onUpdate }: {
  userId: string; twoFactorEnabled: boolean; onUpdate: () => Promise<unknown>;
}) {
  const [mode, setMode] = useState<SecurityMode>(null);
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [code, setCode] = useState('');
  const [enrollment, setEnrollment] = useState<{ uri: string; qr: string | null } | null>(null);
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [passkeys, setPasskeys] = useState<PasskeyItem[] | null>(null);
  const [passkeyName, setPasskeyName] = useState('');
  const [addingPasskey, setAddingPasskey] = useState(false);
  const [removeKey, setRemoveKey] = useState<PasskeyItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const canUsePasskeys = window.isSecureContext && 'PublicKeyCredential' in window;

  async function loadPasskeys() {
    const result = await authClient.passkey.listUserPasskeys();
    if (result.error) throw new Error('Passkeys could not be loaded.');
    setPasskeys(result.data ?? []);
  }
  useEffect(() => {
    let active = true;
    void authClient.passkey.listUserPasskeys().then(result => {
      if (!active) return;
      if (result.error) { setPasskeys([]); setError('Passkeys could not be loaded. Reload this page to try again.'); }
      else setPasskeys(result.data ?? []);
    }).catch(() => { if (active) { setPasskeys([]); setError('Passkeys could not be loaded. Reload this page to try again.'); } });
    return () => { active = false; };
  }, [userId]);

  function edit(next: SecurityMode) {
    setMode(next); setPassword(''); setNewPassword(''); setConfirmation(''); setCode('');
    setEnrollment(null); setError(''); setMessage('');
  }
  async function perform(action: () => Promise<void>, failure: string) {
    if (busy) return;
    setBusy(true); setError(''); setMessage('');
    try { await action(); } catch { setError(failure); } finally { setBusy(false); }
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (mode === 'password' && newPassword !== confirmation) { setError('Passwords do not match.'); return; }
    await perform(async () => {
      if (mode === 'password') {
        const result = await authClient.changePassword({ currentPassword: password, newPassword, revokeOtherSessions: true });
        if (result.error) throw new Error();
        edit(null); setMessage('Password changed. Other signed-in sessions have been signed out.');
      } else if (mode === 'enable') {
        if (!enrollment) {
          const result = await authClient.twoFactor.enable({ password });
          if (result.error || !result.data || result.data.method !== 'totp') throw new Error();
          setPassword(''); setBackupCodes(result.data.backupCodes);
          const uri = result.data.totpURI;
          setEnrollment({ uri, qr: null });
          const qr = await QRCode.toDataURL(uri, { width: 200, margin: 2, color: { dark: '#151715', light: '#ffffff' } }).catch(() => null);
          setEnrollment({ uri, qr });
        } else {
          const result = await authClient.twoFactor.verifyTotp({ code });
          if (result.error) throw new Error();
          setEnrollment(null); setMode(null); setCode('');
          await onUpdate(); setMessage('Two-factor authentication is enabled. Save your recovery codes below.');
        }
      } else if (mode === 'disable') {
        const result = await authClient.twoFactor.disable({ password });
        if (result.error) throw new Error();
        setBackupCodes([]); edit(null); await onUpdate(); setMessage('Two-factor authentication is disabled.');
      } else if (mode === 'recovery') {
        const result = await authClient.twoFactor.generateBackupCodes({ password });
        if (result.error || !result.data) throw new Error();
        setBackupCodes(result.data.backupCodes); edit(null); setMessage('New recovery codes generated. Previous codes no longer work.');
      }
    }, enrollment ? 'That code could not be verified. Use the current code from your authenticator app and try again.'
      : 'This change could not be completed. Check your current password, or sign in again and retry.');
  }
  function downloadCodes() {
    const url = URL.createObjectURL(new Blob([`GedFlow recovery codes\nStore securely. Each code can be used once.\n\n${backupCodes.join('\n')}\n`], { type: 'text/plain' }));
    const link = document.createElement('a'); link.href = url; link.download = 'gedflow-recovery-codes.txt'; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function addPasskey(event: FormEvent) {
    event.preventDefault();
    await perform(async () => {
      const result = await authClient.passkey.addPasskey({ name: passkeyName.trim() || 'My passkey' });
      if (result?.error) throw new Error();
      setPasskeyName(''); setAddingPasskey(false); await loadPasskeys(); setMessage('Passkey added. You can use it the next time you sign in.');
    }, 'The passkey was not added. The device prompt may have been cancelled. Try again, or sign in again first.');
  }

  const securityForm = (mode && <form id={mode === 'password' ? 'security-password-form' : 'security-two-factor-form'} className="account-security-form account-page-auth-form" onSubmit={event => void submit(event)} aria-busy={busy}>
      <h3>{mode === 'password' ? 'Change your password' : mode === 'disable' ? 'Disable two-factor authentication' : mode === 'recovery' ? 'Replace recovery codes' : 'Set up your authenticator'}</h3>
      <fieldset className="account-access-fields" disabled={busy}>
        {!enrollment && <label className="account-auth-field">Current password<PasswordInput autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required /></label>}
        {mode === 'password' && <><label className="account-auth-field">New password<PasswordInput autoComplete="new-password" minLength={8} maxLength={128} value={newPassword} onChange={e => setNewPassword(e.target.value)} required /><small>At least 8 characters.</small></label><label className="account-auth-field">Confirm new password<PasswordInput autoComplete="new-password" value={confirmation} onChange={e => setConfirmation(e.target.value)} minLength={8} maxLength={128} required /></label></>}
        {enrollment && <>
          <p>Scan this QR code with your authenticator app, then enter its six-digit code. Two-factor authentication stays off until you verify it.</p>
          {enrollment.qr && <img className="account-security-qr" src={enrollment.qr} width="200" height="200" alt="QR code for setting up your GedFlow authenticator" />}
          <details><summary>Enter a setup key instead</summary><code className="account-security-secret">{new URL(enrollment.uri).searchParams.get('secret')}</code></details>
          <label className="account-auth-field">Authenticator code<input autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} required /></label>
        </>}
        {mode === 'disable' && <p>Your password will be the only requirement for password sign-in.</p>}
        {mode === 'recovery' && <p>Your previous recovery codes will stop working. Save the new set before leaving this page.</p>}
      </fieldset>
      <div className="account-security-actions"><button type="submit" className="control-button control-button-lime" disabled={busy}>{busy ? 'Please wait...' : mode === 'password' ? 'Save password' : mode === 'disable' ? 'Disable 2FA' : mode === 'recovery' ? 'Generate codes' : enrollment ? 'Verify and enable' : 'Continue'}</button><button type="button" className="control-button" disabled={busy} onClick={() => { edit(null); if (!twoFactorEnabled) setBackupCodes([]); }}>Cancel</button></div>
    </form>);

  return <section id="account-security" className="account-page-card account-security-card">
    <div className="account-card-heading"><div><span className="account-page-eyebrow">Account protection</span><h2>Security</h2></div></div>
    <div className="account-security-section">
      <div className="account-security-row"><LockKeyhole size={20} aria-hidden="true" /><div><h3>Password</h3><p>Update your password and sign out other sessions.</p></div><button type="button" className="control-button" disabled={busy} aria-expanded={mode === 'password'} aria-controls="security-password-form" onClick={() => edit(mode === 'password' ? null : 'password')}>Change password</button></div>
      {mode === 'password' && securityForm}
    </div>
    <div className="account-security-section">
      <div className="account-security-row"><ShieldCheck size={20} aria-hidden="true" /><div><h3>Two-factor authentication <span className="account-security-badge" data-enabled={twoFactorEnabled}>{twoFactorEnabled ? 'On' : 'Off'}</span></h3><p>Use a code from your authenticator app when signing in with a password.</p>
        {twoFactorEnabled && <button type="button" className="account-security-recovery-link" disabled={busy} aria-expanded={mode === 'recovery'} aria-controls="security-two-factor-form" onClick={() => edit(mode === 'recovery' ? null : 'recovery')}>Generate new recovery codes</button>}
      </div><button type="button" className="control-button" disabled={busy} aria-expanded={mode === 'enable' || mode === 'disable'} aria-controls="security-two-factor-form" onClick={() => edit(mode === 'enable' || mode === 'disable' ? null : twoFactorEnabled ? 'disable' : 'enable')}>{twoFactorEnabled ? 'Disable 2FA' : 'Set up 2FA'}</button></div>
      {mode !== null && mode !== 'password' && securityForm}

    {backupCodes.length > 0 && !enrollment && <div className="account-recovery-codes"><h3>Save your recovery codes</h3><p>Keep these somewhere safe. Each code works once if you lose access to your authenticator. They are cleared from this page when you leave.</p><ul>{backupCodes.map(value => <li key={value}><code>{value}</code></li>)}</ul><div className="account-security-actions"><button type="button" className="control-button" onClick={downloadCodes}>Download codes</button><button type="button" className="control-button" onClick={() => setBackupCodes([])}>I saved these codes</button></div></div>}
    </div>
    <div className="account-security-section account-security-passkeys"><div className="account-security-row"><KeyRound size={20} aria-hidden="true" /><div><h3>Passkeys</h3><p>Sign in with your fingerprint, face, device PIN or a security key. No password or authenticator code needed.</p></div><button type="button" className="control-button" disabled={busy || !canUsePasskeys} aria-expanded={addingPasskey} aria-controls="security-passkey-form" onClick={() => { setAddingPasskey(!addingPasskey); setPasskeyName(''); setError(''); }}><Plus size={16} aria-hidden="true" />Add passkey</button></div>
      {passkeys === null ? <p role="status">Loading passkeys...</p> : passkeys.length === 0 ? <p>No passkeys added yet.</p> : <ul className="account-passkey-list">{passkeys.map(item => <li key={item.id}><div><strong>{item.name || 'Passkey'}</strong>{item.createdAt && <small>Added {new Date(item.createdAt).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })}</small>}</div><button type="button" className="account-icon-button account-tree-delete" disabled={busy} aria-label={`Remove ${item.name || 'passkey'}`} onClick={() => setRemoveKey(item)}><Trash2 size={16} aria-hidden="true" /></button></li>)}</ul>}
      {canUsePasskeys ? addingPasskey && <form id="security-passkey-form" className="account-security-add-key" autoComplete="off" onSubmit={event => void addPasskey(event)}><div className="account-auth-field"><label htmlFor="security-passkey-name">Passkey name</label><input id="security-passkey-name" aria-describedby="security-passkey-name-help" type="text" name="device-display-name" autoComplete="off" data-protonpass-ignore="true" value={passkeyName} onChange={e => setPasskeyName(e.target.value)} maxLength={80} placeholder="For example: My laptop" disabled={busy} /><small id="security-passkey-name-help">A label to help you recognize this device.</small></div><div className="account-security-actions"><button type="submit" className="control-button control-button-lime" disabled={busy}>{busy ? 'Waiting for your device...' : 'Register passkey'}</button><button type="button" className="control-button" disabled={busy} onClick={() => { setAddingPasskey(false); setPasskeyName(''); setError(''); }}>Cancel</button></div></form> : <p>Passkeys require a supported browser on HTTPS or localhost.</p>}
    </div>
    {error && <p className="account-security-notice account-security-error" role="alert">{error}</p>}
    {message && <p className="account-security-notice" role="status">{message}</p>}
    <ConfirmDialog open={removeKey !== null} title="Remove passkey?" message={`You will no longer be able to sign in with ${removeKey?.name || 'this passkey'}. Your other sign-in methods remain available.`} confirmLabel="Remove passkey" busy={busy} onCancel={() => { if (!busy) setRemoveKey(null); }} onConfirm={() => perform(async () => { if (!removeKey) return; const result = await authClient.passkey.deletePasskey({ id: removeKey.id }); if (result.error) throw new Error(); setRemoveKey(null); await loadPasskeys(); setMessage('Passkey removed.'); }, 'The passkey could not be removed. Sign in again and retry.')} />
  </section>;
}
