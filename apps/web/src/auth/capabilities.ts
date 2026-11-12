import { useEffect, useState } from 'react';

type AuthCapabilities = { emailVerification: boolean; passwordReset: boolean; emailChange: boolean; requireEmailVerification: boolean };
const disabled: AuthCapabilities = { emailVerification: false, passwordReset: false, emailChange: false, requireEmailVerification: false };

export function useAuthCapabilities() {
  const [capabilities, setCapabilities] = useState<AuthCapabilities | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const server = (import.meta.env.VITE_SERVER_URL as string | undefined) || 'http://localhost:3000';
    void fetch(`${server}/api/auth-capabilities`, { signal: controller.signal, cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error('Authentication settings unavailable');
        const value = await response.json();
        setCapabilities({ emailVerification: value.emailVerification === true, passwordReset: value.passwordReset === true,
          emailChange: value.emailChange === true, requireEmailVerification: value.requireEmailVerification === true });
      }).catch(() => { if (!controller.signal.aborted) setCapabilities(disabled); });
    return () => controller.abort();
  }, []);
  return capabilities;
}
