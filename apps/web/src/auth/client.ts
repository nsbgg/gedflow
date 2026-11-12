import { createAuthClient } from "better-auth/react";
import { usernameClient, twoFactorClient } from "better-auth/client/plugins";
import { passkeyClient } from '@better-auth/passkey/client';

const serverUrl = (import.meta.env.VITE_SERVER_URL as string | undefined) || "http://localhost:3000";

export const authClient = createAuthClient({
  baseURL: `${serverUrl}/api/auth`,
  plugins: [usernameClient(), twoFactorClient({ onTwoFactorRedirect() {
    window.sessionStorage.setItem('gedflow-2fa-return-to', window.location.pathname === '/editor' ? '/editor' : '/account');
    window.location.assign('/two-factor');
  } }), passkeyClient()],
});
