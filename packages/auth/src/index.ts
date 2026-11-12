import { db } from "@gedflow/db";
import * as schema from "@gedflow/db/schema/auth";
import { env } from "@gedflow/env/server";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { username } from "better-auth/plugins";
import { createAuthEmailOptions } from './email';
import { accountSecurityPlugins, accountSecurityRateLimit, accountSecurityIpAddress } from './security';

const email = createAuthEmailOptions({ endpoint: env.GEDFLOW_EMAIL_ENDPOINT, from: env.GEDFLOW_EMAIL_FROM,
  apiKey: env.GEDFLOW_EMAIL_API_KEY, requireVerification: env.GEDFLOW_EMAIL_REQUIRE_VERIFICATION === 'true',
  production: env.NODE_ENV === 'production',
  smtp: [env.GEDFLOW_SMTP_HOST, env.GEDFLOW_SMTP_PORT, env.GEDFLOW_SMTP_SECURITY, env.GEDFLOW_SMTP_USER, env.GEDFLOW_SMTP_PASSWORD]
    .some(value => value !== undefined) ? { host: env.GEDFLOW_SMTP_HOST, port: env.GEDFLOW_SMTP_PORT,
      security: env.GEDFLOW_SMTP_SECURITY, user: env.GEDFLOW_SMTP_USER, password: env.GEDFLOW_SMTP_PASSWORD } : undefined,
});
export const authCapabilities = email.capabilities;

export const auth = betterAuth({
  appName: 'GedFlow',
  database: drizzleAdapter(db, {
    provider: "sqlite",

    schema: schema,
  }),
  trustedOrigins: [env.CORS_ORIGIN],
  ...email.options,
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.BETTER_AUTH_URL,
  advanced: {
    ipAddress: accountSecurityIpAddress,
    defaultCookieAttributes: {
      sameSite: "lax",
      secure: env.NODE_ENV === "production",
      httpOnly: true,
    },
  },
  plugins: [username(), ...accountSecurityPlugins(env.CORS_ORIGIN)],
  rateLimit: accountSecurityRateLimit,
});
