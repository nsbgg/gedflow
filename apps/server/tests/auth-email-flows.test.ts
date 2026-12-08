import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { username } from 'better-auth/plugins';
import { createAuthEmailOptions } from '../../../packages/auth/src/email';
import { accountSecurityPlugins, accountSecurityRateLimit, accountSecurityIpAddress } from '../../../packages/auth/src/security';
import { createHmac, createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import express from 'express';
import { toNodeHandler } from 'better-auth/node';
import { setAuthClientIp } from '../src/auth-client-ip';
import { z } from 'zod';
import { mockFetch, readJson } from './helpers/typed-response';

const userResponse = z.object({ id: z.string(), email: z.string(), emailVerified: z.boolean(), twoFactorEnabled: z.boolean().optional() });
const signedInResponse = z.object({ user: userResponse });
const challengeResponse = z.object({ twoFactorRedirect: z.boolean().optional() });
const backupCodesResponse = z.object({ backupCodes: z.array(z.string()) });
const totpSetupResponse = backupCodesResponse.extend({ totpURI: z.string() });
const registrationOptionsResponse = z.object({ challenge: z.string(), rp: z.object({ id: z.string() }),
  authenticatorSelection: z.object({ userVerification: z.string() }) });
const authenticationOptionsResponse = z.object({ challenge: z.string(), userVerification: z.string() });

const directory = mkdtempSync(join(tmpdir(), 'gedflow-auth-email-test-'));
process.env.DATABASE_URL = `file:${join(directory, 'test.db').replaceAll('\\', '/')}`;
process.env.BETTER_AUTH_SECRET = 'test-only-secret-never-used-outside-tests-123456';
process.env.BETTER_AUTH_URL = 'http://localhost:3000';
process.env.CORS_ORIGIN = 'http://localhost:3001';
process.env.NODE_ENV = 'test';
const { db } = await import('@gedflow/db');
const schema = await import('@gedflow/db/schema/auth');
const client = (db as any).$client;
const sent: { to: string; text: string }[] = [];
const email = createAuthEmailOptions({ endpoint: 'https://mail.example.test/send', from: 'accounts@example.test', requireVerification: true },
  mockFetch(async (_url, init) => { sent.push(JSON.parse(init!.body as string)); return new Response(null, { status: 202 }); }));
const auth = betterAuth({ ...email.options, database: drizzleAdapter(db, { provider: 'sqlite', schema }),
  secret: process.env.BETTER_AUTH_SECRET, baseURL: 'http://localhost:3000', trustedOrigins: ['http://localhost:3001'],
  // Better Auth disables origin validation in NODE_ENV=test unless explicit.
  advanced: { disableOriginCheck: false, disableCSRFCheck: false },
  plugins: [username(), ...accountSecurityPlugins('http://localhost:3001')], logger: { disabled: true }, rateLimit: { enabled: false } });

beforeAll(async () => {
  for (const file of ['0000_jazzy_the_twelve.sql', '0005_username_auth.sql', '0006_peaceful_betty_brant.sql', '0007_blue_chronomancer.sql', '0008_broken_the_hand.sql']) {
    await client.executeMultiple(readFileSync(new URL(`../../../packages/db/src/migrations/${file}`, import.meta.url), 'utf8'));
  }
});
afterAll(() => {
  client.close();
  try { rmSync(directory, { recursive: true, force: true }); }
  catch (error) { if (!['EBUSY', 'EPERM'].includes((error as NodeJS.ErrnoException).code || '')) throw error; }
});
const request = (path: string, body?: unknown, cookie?: string) => auth.handler(new Request(`http://localhost:3000/api/auth${path}`, {
  method: body === undefined ? 'GET' : 'POST',
  headers: { Origin: 'http://localhost:3001', 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
}));
const link = () => sent.at(-1)!.text.match(/https?:\/\/\S+/)![0];
const cookie = (response: Response) => response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');

async function securityUser(emailAddress: string, usernameValue: string) {
  const password = 'test-only-security-password-123';
  const signup = await request('/sign-up/email', { name: 'Security Test', username: usernameValue, email: emailAddress, password });
  expect(signup.status).toBe(200);
  await auth.handler(new Request(link()));
  const login = await request('/sign-in/email', { email: emailAddress, password });
  expect(login.status).toBe(200);
  return { password, cookie: cookie(login), user: (await readJson(login, signedInResponse)).user };
}

function totp(uri: string) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const char of new URL(uri).searchParams.get('secret')!.replace(/=/g, '').toUpperCase()) bits += alphabet.indexOf(char).toString(2).padStart(5, '0');
  const secret = Buffer.from((bits.match(/.{8}/g) || []).map(value => parseInt(value, 2)));
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const digest = createHmac('sha1', secret).update(counter).digest();
  return ((digest.readUInt32BE(digest[digest.length - 1]! & 15) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
}

test('verification, password reset, session revocation and email changes use real Better Auth tokens', async () => {
  const signup = await request('/sign-up/email', { name: 'Example User', username: 'example_user', email: 'person@example.test', password: 'original-password-123', callbackURL: 'http://localhost:3001/account' });
  expect(signup.status).toBe(200);
  expect(sent).toHaveLength(1);
  expect(sent[0]!.to).toBe('person@example.test');
  expect((await request('/sign-in/email', { email: 'person@example.test', password: 'original-password-123' })).status).toBe(403);
  expect((await request('/sign-in/username', { username: 'example_user', password: 'original-password-123' })).status).toBe(403);
  expect((await auth.handler(new Request(link()))).status).toBe(302);
  const login = await request('/sign-in/email', { email: 'person@example.test', password: 'original-password-123' });
  expect(login.status).toBe(200);
  expect((await request('/sign-in/username', { username: 'example_user', password: 'original-password-123' })).status).toBe(200);
  const oldCookie = cookie(login);
  expect((await readJson(await request('/get-session', undefined, oldCookie), signedInResponse)).user.emailVerified).toBe(true);

  const reset = await request('/request-password-reset', { email: 'person@example.test', redirectTo: 'http://localhost:3001/reset-password' });
  expect(reset.status).toBe(200);
  const resetMessageCount = sent.length;
  const callback = await auth.handler(new Request(link()));
  expect(callback.status).toBe(302);
  const token = new URL(callback.headers.get('location')!).searchParams.get('token');
  expect(Boolean(token)).toBe(true);
  const unknown = await request('/request-password-reset', { email: 'missing@example.test', redirectTo: 'http://localhost:3001/reset-password' });
  expect(await unknown.json()).toEqual(await reset.json());
  expect(sent).toHaveLength(resetMessageCount);
  expect((await request('/reset-password', { token, newPassword: 'updated-password-456' })).status).toBe(200);
  expect((await request('/reset-password', { token, newPassword: 'another-password-789' })).status).toBe(400);
  expect(await (await request('/get-session', undefined, oldCookie)).json()).toBeNull();
  expect((await request('/sign-in/email', { email: 'person@example.test', password: 'original-password-123' })).status).toBe(401);
  const newLogin = await request('/sign-in/email', { email: 'person@example.test', password: 'updated-password-456' });
  expect(newLogin.status).toBe(200);

  const beforeUntrusted = sent.length;
  expect((await request('/request-password-reset', { email: 'person@example.test', redirectTo: 'https://untrusted.example.test/reset' })).status).toBe(403);
  expect(sent).toHaveLength(beforeUntrusted);
  await request('/request-password-reset', { email: 'person@example.test', redirectTo: 'http://localhost:3001/reset-password' });
  const expiredCallback = await auth.handler(new Request(link()));
  const expiredToken = new URL(expiredCallback.headers.get('location')!).searchParams.get('token');
  await client.execute({ sql: 'UPDATE verification SET expires_at = ? WHERE identifier = ?',
    args: [Date.now() - 60_000, `reset-password:${expiredToken}`] });
  expect((await request('/reset-password', { token: expiredToken, newPassword: 'expired-password-123' })).status).toBe(400);

  const change = await request('/change-email', { newEmail: 'changed@example.test', callbackURL: 'http://localhost:3001/account' }, cookie(newLogin));
  expect(change.status).toBe(200);
  expect(sent.at(-1)!.to).toBe('changed@example.test');
  const unchanged = await client.execute('SELECT email FROM user');
  expect(unchanged.rows[0]!.email).toBe('person@example.test');
  expect((await auth.handler(new Request(link()))).status).toBe(302);
  const updated = await client.execute('SELECT email, email_verified FROM user');
  expect(updated.rows[0]!.email).toBe('changed@example.test');
  expect(updated.rows[0]!.email_verified).toBe(1);
});

test('password changes require the current password and revoke other sessions', async () => {
  const person = await securityUser('password@example.test', 'password_test');
  const second = await request('/sign-in/email', { email: person.user.email, password: person.password });
  expect((await request('/change-password', { currentPassword: 'wrong', newPassword: 'new-test-password-456' }, person.cookie)).status).toBe(400);
  expect((await request('/change-password', { currentPassword: person.password, newPassword: 'new-test-password-456', revokeOtherSessions: true }, person.cookie)).status).toBe(200);
  expect(await (await request('/get-session', undefined, cookie(second))).json()).toBeNull();
  expect((await request('/sign-in/email', { email: person.user.email, password: person.password })).status).toBe(401);
  expect((await request('/sign-in/email', { email: person.user.email, password: 'new-test-password-456' })).status).toBe(200);
});

test('TOTP enrollment, challenged email/username sign-in and single-use recovery codes work end to end', async () => {
  const person = await securityUser('twofactor@example.test', 'twofactor_test');
  expect((await request('/two-factor/enable', { password: 'wrong' }, person.cookie)).status).toBe(400);
  const setup = await request('/two-factor/enable', { password: person.password }, person.cookie);
  expect(setup.status).toBe(200);
  const { totpURI, backupCodes } = await readJson(setup, totpSetupResponse);
  expect(backupCodes.length).toBeGreaterThan(0);
  expect((await readJson(await request('/get-session', undefined, person.cookie), signedInResponse)).user.twoFactorEnabled).toBe(false);
  const stored = await client.execute({ sql: 'SELECT secret, backup_codes FROM two_factor WHERE user_id = ?', args: [person.user.id] });
  expect(stored.rows[0]!.secret).not.toBe(new URL(totpURI).searchParams.get('secret'));
  expect(String(stored.rows[0]!.backup_codes)).not.toContain(backupCodes[0]);
  expect((await request('/two-factor/verify-totp', { code: 'invalid' }, person.cookie)).status).not.toBe(200);
  const enabled = await request('/two-factor/verify-totp', { code: totp(totpURI) }, person.cookie);
  expect(enabled.status).toBe(200);
  let activeCookie = cookie(enabled) || person.cookie;
  expect((await readJson(await request('/get-session', undefined, activeCookie), signedInResponse)).user.twoFactorEnabled).toBe(true);
  expect((await request('/two-factor/verify-totp', { code: totp(totpURI) })).status).toBe(401);
  const login = await request('/sign-in/email', { email: person.user.email, password: person.password });
  expect((await readJson(login.clone(), challengeResponse)).twoFactorRedirect).toBe(true);
  expect(await (await request('/get-session', undefined, cookie(login))).json()).toBeNull();
  expect((await request('/two-factor/verify-totp', { code: 'invalid' }, cookie(login))).status).not.toBe(200);
  const completed = await request('/two-factor/verify-totp', { code: totp(totpURI) }, cookie(login));
  expect(completed.status).toBe(200);
  activeCookie = cookie(completed);
  expect((await readJson(await request('/get-session', undefined, activeCookie), signedInResponse)).user.id).toBe(person.user.id);
  expect((await request('/two-factor/verify-totp', { code: totp(totpURI) }, cookie(login))).status).toBe(401);
  const usernameLogin = await request('/sign-in/username', { username: 'twofactor_test', password: person.password });
  expect((await readJson(usernameLogin.clone(), challengeResponse)).twoFactorRedirect).toBe(true);
  const recovered = await request('/two-factor/verify-backup-code', { code: backupCodes[0] }, cookie(usernameLogin));
  expect(recovered.status).toBe(200);
  const reuseLogin = await request('/sign-in/email', { email: person.user.email, password: person.password });
  expect((await request('/two-factor/verify-backup-code', { code: backupCodes[0] }, cookie(reuseLogin))).status).not.toBe(200);
  activeCookie = cookie(recovered);
  expect((await request('/two-factor/generate-backup-codes', { password: 'wrong' }, activeCookie)).status).toBe(400);
  const replacement = await request('/two-factor/generate-backup-codes', { password: person.password }, activeCookie);
  expect(replacement.status).toBe(200);
  expect((await readJson(replacement, backupCodesResponse)).backupCodes).not.toContain(backupCodes[1]);
  expect((await request('/two-factor/disable', { password: 'wrong' }, activeCookie)).status).toBe(400);
  expect((await request('/two-factor/disable', { password: person.password }, activeCookie)).status).toBe(200);
  const noChallenge = await request('/sign-in/email', { email: person.user.email, password: person.password });
  expect((await readJson(noChallenge, challengeResponse)).twoFactorRedirect).toBeUndefined();
});

test('passkey options bind to the web origin and credentials are private to their account', async () => {
  const owner = await securityUser('keyowner@example.test', 'key_owner');
  const other = await securityUser('keyother@example.test', 'key_other');
  expect((await request('/passkey/generate-register-options')).status).toBe(401);
  const options = await request('/passkey/generate-register-options', undefined, owner.cookie);
  expect(options.status).toBe(200);
  const generated = await readJson(options, registrationOptionsResponse);
  expect(generated.rp.id).toBe('localhost');
  expect(generated.authenticatorSelection.userVerification).toBe('required');
  expect((await request('/passkey/verify-authentication', { response: {} })).status).not.toBe(200);
  await client.execute({ sql: 'INSERT INTO passkey (id, name, public_key, user_id, credential_id, counter, device_type, backed_up) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', args: ['test-key', 'Test device', 'test-only-public-key', owner.user.id, 'test-credential-id', 0, 'singleDevice', 0] });
  expect((await readJson(await request('/passkey/list-user-passkeys', undefined, owner.cookie), z.array(z.object({ id: z.string() })))).length).toBe(1);
  expect(await (await request('/passkey/list-user-passkeys', undefined, other.cookie)).json()).toEqual([]);
  expect((await request('/passkey/delete-passkey', { id: 'test-key' }, other.cookie)).status).toBe(401);
  expect((await request('/passkey/update-passkey', { id: 'test-key', name: 'Stolen' }, other.cookie)).status).toBe(401);
  expect((await request('/passkey/delete-passkey', { id: 'test-key' }, owner.cookie)).status).toBe(200);
});

test('second-factor verification is rate limited using persistent database storage', async () => {
  const limited = betterAuth({ database: drizzleAdapter(db, { provider: 'sqlite', schema }),
    secret: process.env.BETTER_AUTH_SECRET, baseURL: 'http://localhost:3000', trustedOrigins: ['http://localhost:3001'],
    advanced: { disableOriginCheck: false, disableCSRFCheck: false, ipAddress: accountSecurityIpAddress },
    plugins: [...accountSecurityPlugins('http://localhost:3001')], rateLimit: accountSecurityRateLimit, logger: { disabled: true } });
  const app = express();
  app.all('/api/auth{/*path}', setAuthClientIp, toNodeHandler(limited));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  try {
    const { port } = server.address() as { port: number };
    for (let index = 0; index < 6; index++) {
      const response = await fetch(`http://127.0.0.1:${port}/api/auth/two-factor/verify-totp`, {
        method: 'POST', headers: { Origin: 'http://localhost:3001', 'Content-Type': 'application/json',
          'x-forwarded-for': `192.0.2.${index + 1}`, 'x-gedflow-client-ip': `198.51.100.${index + 1}` },
        body: JSON.stringify({ code: '000000' }),
      });
      if (index === 5) expect(response.status).toBe(429);
      await response.text();
    }
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
  expect((await client.execute('SELECT count(*) AS count FROM rate_limit')).rows[0].count).toBeGreaterThan(0);
});

test('email-change links cannot act on a new owner of a released address', async () => {
  const owner = await securityUser('released@example.test', 'released_owner');
  await request('/change-email', { newEmail: 'stale-target@example.test', callbackURL: 'http://localhost:3001/account' }, owner.cookie);
  const staleLink = link();
  await request('/change-email', { newEmail: 'moved-owner@example.test', callbackURL: 'http://localhost:3001/account' }, owner.cookie);
  await auth.handler(new Request(link()));
  const victim = await securityUser('released@example.test', 'released_new_owner');
  const replay = await auth.handler(new Request(staleLink));
  const result = await client.execute({ sql: 'SELECT email FROM user WHERE id = ?', args: [victim.user.id] });
  expect(result.rows[0].email).toBe('released@example.test');
  expect(await (await request('/get-session', undefined, cookie(replay))).json()).toBeNull();
});

test('foreign origins cannot submit authenticated security changes', async () => {
  const owner = await securityUser('csrf-owner@example.test', 'csrf_owner');
  for (const origin of ['https://attacker.example.test', 'null']) {
    for (const [path, body] of [
      ['/change-password', { currentPassword: owner.password, newPassword: 'attacker-password-123' }],
      ['/two-factor/enable', { password: owner.password }],
      ['/passkey/delete-passkey', { id: 'test-key' }],
    ] as const) {
      const response = await auth.handler(new Request(`http://localhost:3000/api/auth${path}`, {
        method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: owner.cookie },
        body: JSON.stringify(body),
      }));
      expect(response.status).toBe(403);
    }
  }
  expect((await request('/sign-in/email', { email: owner.user.email, password: owner.password })).status).toBe(200);
});

// Minimal synthetic WebAuthn authenticator: real P-256 keys and signatures,
// with independently controlled signed UP/UV flags. No browser mocks or users.
function cbor(value: number | string | Buffer | Map<unknown, unknown>): Buffer {
  const head = (major: number, n: number) => n < 24 ? Buffer.from([(major << 5) | n])
    : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
  if (typeof value === 'number') return head(value >= 0 ? 0 : 1, value >= 0 ? value : -1 - value);
  if (typeof value === 'string') { const b = Buffer.from(value); return Buffer.concat([head(3, b.length), b]); }
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value]);
  return Buffer.concat([head(5, value.size), ...[...value].flatMap(([k, v]) => [cbor(k as any), cbor(v as any)])]);
}

test('passkeys reject registration and signed assertions without user verification', async () => {
  const owner = await securityUser('uv-owner@example.test', 'uv_owner');
  const key = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = key.publicKey.export({ format: 'jwk' });
  const cose = cbor(new Map<any, any>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x!, 'base64url')], [-3, Buffer.from(jwk.y!, 'base64url')]]));
  const id = randomBytes(32);
  const rpHash = createHash('sha256').update('localhost').digest();
  const clientData = (type: string, challenge: string) => Buffer.from(JSON.stringify({ type, challenge, origin: 'http://localhost:3001' }));
  for (const verified of [false, true]) {
    const options = await request('/passkey/generate-register-options', undefined, owner.cookie);
    expect(options.status).toBe(200);
    const generated = await readJson(options, registrationOptionsResponse);
    const data = clientData('webauthn.create', generated.challenge);
    const authData = Buffer.concat([rpHash, Buffer.from([verified ? 0x45 : 0x41]), Buffer.alloc(4), Buffer.alloc(16), Buffer.from([0, id.length]), id, cose]);
    const attestation = cbor(new Map<any, any>([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]));
    const response = await request('/passkey/verify-registration', { name: 'Synthetic test device', response: {
      id: id.toString('base64url'), rawId: id.toString('base64url'), type: 'public-key', clientExtensionResults: {},
      response: { clientDataJSON: data.toString('base64url'), attestationObject: attestation.toString('base64url'), transports: ['internal'] },
    } }, `${owner.cookie}; ${cookie(options)}`);
    expect(response.status === 200).toBe(verified);
  }
  for (const verified of [false, true]) {
    const options = await request('/passkey/generate-authenticate-options');
    const generated = await readJson(options, authenticationOptionsResponse);
    expect(generated.userVerification).toBe('required');
    const data = clientData('webauthn.get', generated.challenge);
    const authData = Buffer.concat([rpHash, Buffer.from([verified ? 0x05 : 0x01]), Buffer.from([0, 0, 0, 1])]);
    const signature = sign('sha256', Buffer.concat([authData, createHash('sha256').update(data).digest()]), key.privateKey);
    const response = await request('/passkey/verify-authentication', { response: {
      id: id.toString('base64url'), rawId: id.toString('base64url'), type: 'public-key', clientExtensionResults: {},
      response: { clientDataJSON: data.toString('base64url'), authenticatorData: authData.toString('base64url'), signature: signature.toString('base64url') },
    } }, cookie(options));
    expect(response.status === 200).toBe(verified);
    if (!verified) expect(await (await request('/get-session', undefined, cookie(response))).json()).toBeNull();
  }
});
