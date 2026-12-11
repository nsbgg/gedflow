import { createAuthClient } from "better-auth/react";
import { usernameClient, twoFactorClient } from "better-auth/client/plugins";
import { passkeyClient } from '@better-auth/passkey/client';
import { clearPrivatePlaceCache } from '../utils/research-place-search';

const serverUrl = (import.meta.env.VITE_SERVER_URL as string | undefined) || "http://localhost:3000";

const client = createAuthClient({
  baseURL: `${serverUrl}/api/auth`,
  plugins: [usernameClient(), twoFactorClient({ onTwoFactorRedirect() {
    window.sessionStorage.setItem('gedflow-2fa-return-to', window.location.pathname === '/editor' ? '/editor' : '/account');
    window.location.assign('/two-factor');
  } }), passkeyClient()],
});

const signOutWithCleanup = (...args: Parameters<typeof client.signOut>) => {
  clearPrivatePlaceCache();
  // HTTP hooks do not run for a rejected fetch or malformed response body.
  // Finally also fences searches started while the complete SDK action runs.
  return Promise.resolve().then(() => client.signOut(...args)).finally(clearPrivatePlaceCache);
};

// Delegate every other SDK property unchanged, preserving its inferred API.
export const authClient = new Proxy(client, {
  get(target, property, receiver) {
    return property === 'signOut' ? signOutWithCleanup : Reflect.get(target, property, receiver);
  },
});
