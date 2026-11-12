import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { authClient } from '../auth/client';

export function PasskeySignIn() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!window.isSecureContext || !('PublicKeyCredential' in window)) return null;
  async function signIn() {
    setBusy(true); setError('');
    try {
      const result = await authClient.signIn.passkey();
      if (result?.error) throw new Error();
      await authClient.getSession();
    } catch { setError('Passkey sign-in was not completed. Try again or use your password.'); }
    finally { setBusy(false); }
  }
  return <div className="account-passkey-signin"><button type="button" className="control-button" disabled={busy} onClick={() => void signIn()}><KeyRound size={18} aria-hidden="true" />{busy ? 'Waiting for your device...' : 'Sign in with a passkey'}</button>{error && <p className="account-security-error" role="alert">{error}</p>}</div>;
}
