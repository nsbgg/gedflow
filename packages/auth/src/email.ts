import type { BetterAuthOptions } from 'better-auth';
import nodemailer from 'nodemailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport';
import { renderAccountEmail } from './email-template';

export type EmailConfig = {
  endpoint?: string; from?: string; apiKey?: string;
  requireVerification?: boolean; production?: boolean;
  smtp?: { host?: string; port?: number; security?: 'starttls' | 'tls'; user?: string; password?: string };
};
type EmailMessage = { from: string; to: string } & ReturnType<typeof renderAccountEmail>;
type SmtpFactory = (options: SMTPTransport.Options) => {
  sendMail: (message: EmailMessage) => Promise<{ accepted?: unknown[]; rejected?: unknown[] }>;
};
export type SmtpOptions = SMTPTransport.Options;
export type EmailFetch = (...args: Parameters<typeof fetch>) => ReturnType<typeof fetch>;
type AuthMessage = { user: { email: string; name?: string }; url: string };

export function createAuthEmailOptions(config: EmailConfig, send: EmailFetch = fetch,
  smtpFactory: SmtpFactory = options => nodemailer.createTransport(options)) {
  if (config.endpoint && config.smtp) throw new Error('Configure either SMTP or GEDFLOW_EMAIL_ENDPOINT, not both.');
  if (Boolean(config.endpoint || config.smtp) !== Boolean(config.from)) throw new Error('Configure both GEDFLOW_EMAIL_FROM and an email endpoint or SMTP settings.');
  if (config.smtp && (!config.smtp.host || !config.smtp.user || !config.smtp.password)) {
    throw new Error('Configure GEDFLOW_SMTP_HOST, GEDFLOW_SMTP_USER and GEDFLOW_SMTP_PASSWORD together.');
  }
  const enabled = Boolean((config.endpoint || config.smtp) && config.from);
  if (config.requireVerification && !enabled) throw new Error('Required email verification needs configured email delivery.');
  if (config.endpoint) {
    const endpoint = new URL(config.endpoint);
    if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password ||
      (config.production && endpoint.protocol !== 'https:')) throw new Error('Use an HTTPS email endpoint in production, without credentials in its URL.');
  }
  if (config.from && (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(config.from) || /[\r\n]/.test(config.from))) {
    throw new Error('GEDFLOW_EMAIL_FROM must be a valid sender email address.');
  }
  let smtp: ReturnType<SmtpFactory> | undefined;
  if (config.smtp) {
    const settings = config.smtp;
    const security = settings.security || (settings.port === 465 ? 'tls' : 'starttls');
    const port = settings.port ?? (security === 'tls' ? 465 : 587);
    if (!Number.isInteger(port) || port < 1 || port > 65535 ||
      (port === 465 && security !== 'tls') || (port === 587 && security !== 'starttls')) {
      throw new Error('Use SMTP port 465 with tls, or port 587 with starttls.');
    }
    if (/[\s/@\\]/.test(settings.host!)) throw new Error('GEDFLOW_SMTP_HOST must be a mail server hostname, without a URL or credentials.');
    smtp = smtpFactory({ host: settings.host, port, secure: security === 'tls', requireTLS: security === 'starttls',
      auth: { user: settings.user, pass: settings.password },
      connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 10_000, dnsTimeout: 10_000,
      tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
      logger: false, debug: false, disableFileAccess: true, disableUrlAccess: true,
    });
  }
  async function deliver(kind: 'verification' | 'password-reset', { user, url }: AuthMessage) {
    const message: EmailMessage = { from: config.from!, to: user.email, ...renderAccountEmail(kind, user.name, url) };
    try {
      if (smtp) {
        const result = await smtp.sendMail(message);
        if (!result.accepted?.length || result.rejected?.length) throw new Error('Email delivery failed.');
        return;
      }
      const response = await send(config.endpoint!, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: { 'Content-Type': 'application/json', ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}) },
        body: JSON.stringify(message),
      });
      // Never include provider response bodies: they may contain links or keys.
      await response.body?.cancel();
      if (!response.ok) throw new Error('Email delivery failed.');
    } catch { throw new Error('Email delivery failed.'); }
  }
  const options = {
    emailAndPassword: {
      enabled: true, requireEmailVerification: Boolean(config.requireVerification),
      ...(enabled ? { sendResetPassword: (message: AuthMessage) => deliver('password-reset', message),
        resetPasswordTokenExpiresIn: 3600, revokeSessionsOnPasswordReset: true } : {}),
    },
    ...(enabled ? { emailVerification: {
      sendVerificationEmail: (message: AuthMessage) => deliver('verification', message),
      sendOnSignUp: true, expiresIn: 3600, autoSignInAfterVerification: false,
    } } : {}),
    user: { changeEmail: { enabled, updateEmailWithoutVerification: false } },
  } satisfies BetterAuthOptions;
  return { options, capabilities: {
    emailVerification: enabled, passwordReset: enabled, emailChange: enabled,
    requireEmailVerification: Boolean(config.requireVerification),
  } };
}
