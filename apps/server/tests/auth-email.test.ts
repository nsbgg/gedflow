import { expect, test } from 'bun:test';
import { createAuthEmailOptions } from '../../../packages/auth/src/email';
import { renderAccountEmail } from '../../../packages/auth/src/email-template';
import { mockFetch } from './helpers/typed-response';

type SmtpFactory = NonNullable<Parameters<typeof createAuthEmailOptions>[2]>;
type SmtpOptions = Parameters<SmtpFactory>[0];

const config = { endpoint: 'https://mail.example.test/send', from: 'accounts@example.test', apiKey: 'test-only-key' };
const smtpConfig = { from: config.from, smtp: { host: 'mail.example.test', user: config.from, password: 'test-only-mailbox-password' } };

test('branded emails retain usable action and fallback links, expiry guidance and a plain-text alternative', () => {
  const url = 'https://example.test/auth?token=test-only-token&callbackURL=%2Faccount';
  for (const kind of ['verification', 'password-reset'] as const) {
    const result = renderAccountEmail(kind, 'A <script>alert(1)</script>', url);
    expect(result.html).toContain('lang="en"');
    expect(result.html).toContain('Family history, drawn together.');
    expect(result.html).toContain('src="cid:gedflow-logo@gedflow"');
    expect(result.attachments[0]).toMatchObject({ cid: 'gedflow-logo@gedflow', contentType: 'image/png', encoding: 'base64', contentDisposition: 'inline' });
    expect(Buffer.from(result.attachments[0]!.content, 'base64').subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(result.html).toContain('Hello A &lt;script&gt;alert(1)&lt;/script&gt;,');
    expect(result.html).not.toContain('<script>');
    expect(result.html.match(/href="https:\/\/example.test\/auth\?token=test-only-token&amp;callbackURL=%2Faccount"/g)).toHaveLength(2);
    expect(result.html).toContain('expires in one hour');
    expect(result.text).toContain(url);
    expect(result.text).toContain('expires in one hour');
    if (kind === 'password-reset') {
      expect(result.html).toContain('can only be used once');
      expect(result.text).toContain('Your password will stay the same');
    }
  }
  expect(() => renderAccountEmail('verification', undefined, 'javascript:alert(1)')).toThrow('Invalid authentication link');
});

test('SMTP requires STARTTLS and authenticates with the mailbox credentials for both email flows', async () => {
  let settings: SmtpOptions | undefined;
  const messages: { to: string; subject: string; text: string; html: string }[] = [];
  const email = createAuthEmailOptions(smtpConfig, mockFetch(async () => { throw new Error('HTTP must not be used'); }),
    options => {
      settings = options;
      return { sendMail: async message => { messages.push(message); return { accepted: [message.to], rejected: [] }; } };
    });
  const message = { user: { email: 'recipient@example.test' }, url: 'https://example.test/?token=test-token' };
  await email.options.emailVerification!.sendVerificationEmail!(message);
  await email.options.emailAndPassword.sendResetPassword!(message);
  expect(settings).toMatchObject({ host: smtpConfig.smtp.host, port: 587, secure: false, requireTLS: true,
    auth: { user: config.from, pass: smtpConfig.smtp.password }, tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    logger: false, debug: false, disableFileAccess: true, disableUrlAccess: true,
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 10_000, dnsTimeout: 10_000 });
  expect(messages).toHaveLength(2);
  expect(messages[0]).toMatchObject({ from: config.from, to: message.user.email });
  expect(messages[0]).toHaveProperty('attachments.0.cid', 'gedflow-logo@gedflow');
  expect(messages[0]!.text).toContain(message.url);
  expect(messages[1]!.subject).toContain('Reset');
  expect(email.capabilities).toEqual({ emailVerification: true, passwordReset: true, emailChange: true, requireEmailVerification: false });
});

test('SMTP port 465 and explicit tls both select implicit TLS', () => {
  for (const smtp of [{ ...smtpConfig.smtp, port: 465 }, { ...smtpConfig.smtp, security: 'tls' as const }]) {
    createAuthEmailOptions({ from: config.from, smtp }, fetch, options => {
      expect(options).toMatchObject({ port: 465, secure: true, requireTLS: false });
      return { sendMail: async () => ({ accepted: [] }) };
    });
  }
});

test('SMTP rejects incomplete credentials, ambiguous delivery configuration and unsafe port/security combinations', () => {
  expect(() => createAuthEmailOptions({ from: config.from, smtp: { host: 'mail.example.test' } })).toThrow('together');
  expect(() => createAuthEmailOptions({ ...smtpConfig, endpoint: config.endpoint })).toThrow('either');
  expect(() => createAuthEmailOptions({ smtp: smtpConfig.smtp })).toThrow('both');
  for (const smtp of [{ ...smtpConfig.smtp, port: 465, security: 'starttls' as const },
    { ...smtpConfig.smtp, port: 587, security: 'tls' as const }, { ...smtpConfig.smtp, port: 0 }]) {
    expect(() => createAuthEmailOptions({ from: config.from, smtp })).toThrow('port');
  }
  expect(() => createAuthEmailOptions({ ...smtpConfig, smtp: { ...smtpConfig.smtp, host: 'https://user:password@mail.example.test' } })).toThrow('hostname');
});

test('SMTP rejection and transport errors fail without exposing credentials or authentication tokens', async () => {
  const message = { user: { email: 'recipient@example.test' }, url: 'https://example.test/?token=secret-token' };
  for (const sendMail of [async () => ({ accepted: [], rejected: [message.user.email] }),
    async () => { throw new Error(`secret-token ${smtpConfig.smtp.password}`); }]) {
    const email = createAuthEmailOptions(smtpConfig, fetch, () => ({ sendMail }));
    try {
      await email.options.emailAndPassword.sendResetPassword!(message);
      throw new Error('Expected delivery to fail');
    } catch (error) { expect((error as Error).message).toBe('Email delivery failed.'); }
  }
});

test('disabled email keeps login available and never installs delivery callbacks', () => {
  const result = createAuthEmailOptions({});
  expect(result.capabilities.passwordReset).toBe(false);
  expect(result.options.emailAndPassword.enabled).toBe(true);
  expect(result.options.emailAndPassword.sendResetPassword).toBeUndefined();
  expect(result.options.emailVerification).toBeUndefined();
});

test('email configuration rejects partial settings, unsafe production URLs and required verification without delivery', () => {
  expect(() => createAuthEmailOptions({ endpoint: config.endpoint })).toThrow('both');
  expect(() => createAuthEmailOptions({ from: config.from })).toThrow('both');
  expect(() => createAuthEmailOptions({ requireVerification: true })).toThrow('configured');
  expect(() => createAuthEmailOptions({ ...config, endpoint: 'http://mail.example.test', production: true })).toThrow('HTTPS');
  expect(() => createAuthEmailOptions({ ...config, endpoint: 'https://user:password@mail.example.test' })).toThrow('credentials');
});

test('verification and password-reset emails use the configured authenticated JSON endpoint and escape HTML', async () => {
  const calls: { url: unknown; init: RequestInit }[] = [];
  const email = createAuthEmailOptions({ ...config, requireVerification: true }, mockFetch(async (url, init) => {
    calls.push({ url, init: init! });
    return new Response(null, { status: 202 });
  }));
  const message = { user: { name: '<img src=x onerror=alert(1)>', email: 'recipient@example.test' },
    url: 'https://gedflow.example.test/api/auth/verify-email?token=test&callbackURL=%2Faccount' };
  await email.options.emailVerification!.sendVerificationEmail!(message);
  await email.options.emailAndPassword.sendResetPassword!(message);
  expect(calls).toHaveLength(2);
  expect(calls[0]!.url).toBe(config.endpoint);
  expect(calls[0]!.init.headers).toMatchObject({ Authorization: 'Bearer test-only-key', 'Content-Type': 'application/json' });
  expect(calls[0]!.init.redirect).toBe('error');
  const body = JSON.parse(calls[0]!.init.body as string);
  expect(body).toMatchObject({ from: config.from, to: message.user.email });
  expect(body.attachments[0]).toMatchObject({ cid: 'gedflow-logo@gedflow', contentType: 'image/png', encoding: 'base64' });
  expect(body.html).toContain('&lt;img');
  expect(body.html).not.toContain('<img src=x');
  expect(body.html.match(/<img\b/g)).toHaveLength(1);
  expect(body.html).toContain('&amp;callbackURL');
  expect(body.text).toContain(message.url);
  expect(JSON.parse(calls[1]!.init.body as string).subject).toContain('Reset');
  expect(email.options.emailAndPassword.revokeSessionsOnPasswordReset).toBe(true);
  expect(email.capabilities.requireEmailVerification).toBe(true);
});

test('provider failures and network errors are reported without leaking credentials, links or response bodies', async () => {
  const message = { user: { email: 'recipient@example.test' }, url: 'https://example.test/?token=secret-token' };
  for (const send of [async () => new Response('secret-token test-only-key', { status: 500 }),
    async () => { throw new Error('secret-token test-only-key'); }]) {
    const email = createAuthEmailOptions(config, mockFetch(send));
    await expect(email.options.emailAndPassword.sendResetPassword!(message)).rejects.toThrow('Email delivery failed.');
  }
});
