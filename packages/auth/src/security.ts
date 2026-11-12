import { twoFactor } from 'better-auth/plugins';
import { passkey } from '@better-auth/passkey';
import type { BetterAuthOptions } from 'better-auth';

export const accountSecurityIpAddress = {
  ipAddressHeaders: ['x-gedflow-client-ip'],
} satisfies NonNullable<BetterAuthOptions['advanced']>['ipAddress'];

export const accountSecurityRateLimit = { enabled: true, storage: 'database', customRules: {
  '/two-factor/*': { window: 60, max: 5 },
  '/sign-in/*': { window: 60, max: 10 },
  '/passkey/verify-*': { window: 60, max: 10 },
} } satisfies BetterAuthOptions['rateLimit'];

export function accountSecurityPlugins(webOrigin: string) {
  const origin = new URL(webOrigin).origin;
  return [
    twoFactor({ issuer: 'GedFlow' }),
    passkey({ rpID: new URL(origin).hostname, rpName: 'GedFlow', origin,
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' } }),
  ] as const;
}
