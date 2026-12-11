import { PasswordInput } from './password-input';
import { useState } from 'react';
import { Download, Trash2 } from 'lucide-react';
import { authClient } from '../auth/client';
import { ConfirmDialog } from './confirm-dialog';
import { clearPrivatePlaceCache } from '../utils/research-place-search';

const serverUrl = (import.meta.env.VITE_SERVER_URL as string | undefined) || 'http://localhost:3000';

export function AccountData() {
  const [mode, setMode] = useState<'export' | 'delete' | null>(null);
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  function open(next: typeof mode) { setMode(next); setPassword(''); setConfirmation(''); setError(''); setMessage(''); }
  async function confirm() {
    if (busy || !mode) return;
    if (!password || (mode === 'delete' && confirmation !== 'DELETE')) {
      setError(mode === 'delete' ? 'Enter your current password and type DELETE to confirm.' : 'Enter your current password.');
      return;
    }
    setBusy(true); setError('');
    try {
      const response = await fetch(`${serverUrl}/trpc/account.${mode}`, { method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password, ...(mode === 'delete' ? { confirmation } : {}) }) });
      const payload = await response.json();
      if (!response.ok || payload.error) {
        setError(response.status === 429 ? 'Too many attempts. Wait a minute and try again.' : 'This request could not be completed. Check your password, or sign in again.');
        return;
      }
      if (mode === 'delete') {
        clearPrivatePlaceCache();
        window.localStorage.removeItem('gedflow-active-tree-id');
        await authClient.signOut().catch(() => undefined);
        window.location.assign('/account');
        return;
      }
      const data = payload.result?.data?.json ?? payload.result?.data;
      if (data?.format !== 'gedflow-account') throw new Error();
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a'); link.href = url;
      link.download = `gedflow-account-${new Date().toISOString().slice(0, 10)}.json`; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      open(null); setMessage('Your account export is ready. Keep this file private.');
    } catch { setError('This request could not be completed. Try again.'); }
    finally { setBusy(false); setPassword(''); }
  }
  return <section id="account-data" className="account-page-card account-security-card">
    <div className="account-card-heading"><div><span className="account-page-eyebrow">Your data</span><h2>Export or delete account</h2></div></div>
    <div className="account-security-section"><div className="account-security-row"><Download size={20} aria-hidden="true" /><div><h3>Export account</h3><p>Download your profile, your own family trees with images and history, and account metadata. Passwords, tokens and recovery codes are excluded.</p></div><button type="button" className="control-button" onClick={() => open('export')} disabled={busy}>Export account</button></div></div>
    <div className="account-security-section"><div className="account-security-row"><Trash2 size={20} aria-hidden="true" /><div><h3>Delete account</h3><p>Permanently delete your account, owned trees, images, history, passkeys and MCP connections. Download an export first if you want a copy.</p></div><button type="button" className="control-button control-button-danger" onClick={() => open('delete')} disabled={busy}>Delete account</button></div></div>
    {message && <p className="account-security-notice" role="status">{message}</p>}
    <ConfirmDialog open={mode !== null} title={mode === 'delete' ? 'Permanently delete your account?' : 'Export your account?'}
      confirmLabel={mode === 'delete' ? 'Permanently delete account' : 'Download export'} busy={busy} onCancel={() => { if (!busy) open(null); }} onConfirm={confirm}
      message={<span className="account-data-confirm-fields"><span>{mode === 'delete' ? 'This cannot be undone. All your owned trees and their history will be deleted. Other owners’ trees and browser guest data stay available.' : 'This file contains private family data, including images and available history. It is an account archive; use Export GedFlow in the editor for an importable single-tree file.'}</span>
        <label className="account-auth-field">Current password<PasswordInput autoComplete="current-password" maxLength={128} value={password} onChange={event => setPassword(event.target.value)} disabled={busy} /></label>
        {mode === 'delete' && <label className="account-auth-field">Type DELETE to confirm<input type="text" autoComplete="off" value={confirmation} onChange={event => setConfirmation(event.target.value)} disabled={busy} /></label>}
        {error && <span className="account-security-error" role="alert">{error}</span>}
      </span>} />
  </section>;
}
