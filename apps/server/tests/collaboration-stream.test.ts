import { beforeAll, afterAll, expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';
const directory = mkdtempSync(join(tmpdir(), 'gedflow-live-'));
process.env.DATABASE_URL = `file:${join(directory, 'test.db').replaceAll('\\', '/')}`;
process.env.BETTER_AUTH_SECRET = 'synthetic-live-collaboration-test-secret-123456';
process.env.BETTER_AUTH_URL = 'http://localhost:3000'; process.env.CORS_ORIGIN = 'http://localhost:3001'; process.env.NODE_ENV = 'test';
for (const key of Object.keys(process.env)) if (key.startsWith('GEDFLOW_EMAIL_') || key.startsWith('GEDFLOW_SMTP_')) delete process.env[key];
const { db } = await import('@gedflow/db');
const { auth } = await import('@gedflow/auth');
const { appRouter } = await import('@gedflow/api/routers/index');
const { attachCollaborationStream } = await import('../src/collaboration-stream');
const { collaborationPresence, signalCollaborationActivity } = await import('@gedflow/api/services/collaboration');
const app = express(); attachCollaborationStream(app);
let server: ReturnType<typeof app.listen>, base: string, owner: any, editor: any, viewer: any, treeId: string;
const aborts: AbortController[] = [];
async function account(name: string) {
  const response = await auth.handler(new Request('http://localhost:3000/api/auth/sign-up/email', { method: 'POST',
    headers: { Origin: process.env.CORS_ORIGIN!, 'Content-Type': 'application/json', 'x-gedflow-client-ip': `192.0.2.${name.length}` },
    body: JSON.stringify({ name, email: `${name}@example.test`, password: 'SyntheticSession!123' }) }));
  expect(response.status).toBe(200);
  const data = await response.json() as { user: { id: string } };
  await (db as any).$client.execute({ sql: 'UPDATE user SET email_verified=1 WHERE id=?', args: [data.user.id] });
  const cookie = response.headers.getSetCookie().map(item => item.split(';')[0]).join('; ');
  const headers = new Headers({ Cookie: cookie });
  const current = await auth.api.getSession({ headers });
  return { id: data.user.id, cookie, caller: appRouter.createCaller({ auth: null, session: current, headers } as any) };
}
async function stream(account: any) {
  const id = crypto.randomUUID(), abort = new AbortController(); aborts.push(abort);
  const response = await fetch(`${base}/collaboration/${treeId}?connection=${id}`, { headers: { Cookie: account.cookie, Origin: process.env.CORS_ORIGIN! }, signal: abort.signal });
  expect(response.status).toBe(200);
  const reader = response.body!.getReader(); let pending = '';
  const next = async (predicate: (value: any) => boolean) => {
    const timeout = setTimeout(() => abort.abort(), 5000);
    try { while (true) {
      const end = pending.indexOf('\n\n');
      if (end >= 0) { const frame = pending.slice(0, end); pending = pending.slice(end + 2);
        if (frame.startsWith('data: ')) { const value = JSON.parse(frame.slice(6)); if (predicate(value)) return value; }
        continue;
      }
      const chunk = await reader.read(); if (chunk.done) throw new Error('Stream ended before the expected event');
      pending += new TextDecoder().decode(chunk.value);
    } } finally { clearTimeout(timeout); }
  };
  return { id, abort, next };
}
beforeAll(async () => {
  const migrations = new URL('../../../packages/db/src/migrations/', import.meta.url);
  for (const file of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) await (db as any).$client.executeMultiple(readFileSync(new URL(file, migrations), 'utf8'));
  owner = await account('live-owner'); editor = await account('live-editor'); viewer = await account('live-viewer');
  const person = (id: string, isLiving: boolean) => ({ id, gender: 'U' as const, isLiving, names: [{ type: 'birth', value: id }], events: [], notes: [], residences: [], media: [], rawData: {} });
  treeId = (await owner.caller.tree.create({ title: 'Live test', data: { format: 'gedflow', version: 3, tree: { title: 'Live test' }, people: [person('private-living', true), person('deceased', false)], images: [], relationships: [] } })).id;
  for (const [target, role] of [[editor, 'editor'], [viewer, 'viewer']] as const) {
    const invitation = await owner.caller.sharing.invite({ treeId, role, maxUsers: 1 });
    const request = await target.caller.sharing.accept({ token: invitation.token });
    await owner.caller.sharing.approveRequest({ treeId, requestId: request.requestId! });
  }
  await new Promise<void>((resolve, reject) => { server = app.listen(0, '127.0.0.1', () => resolve()); server.once('error', reject); });
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
afterAll(async () => { aborts.forEach(abort => abort.abort()); await new Promise<void>(resolve => server.close(() => resolve())); (db as any).$client.close(); });

test('same-origin browser streams without Origin can reserve a person', async () => {
  const id = crypto.randomUUID(), abort = new AbortController(); aborts.push(abort);
  try {
    const response = await fetch(`${base}/collaboration/${treeId}?connection=${id}`, {
      headers: { Cookie: owner.cookie, 'Sec-Fetch-Site': 'same-origin' }, signal: abort.signal,
    });
    expect(response.status).toBe(200);
    await response.body!.getReader().read();
    expect(await owner.caller.collaboration.select({ treeId, connectionId: id, personId: 'deceased' })).toEqual({ selected: 'deceased' });
  } finally { abort.abort(); }
});

test('foreign origins, missing provenance, invalid identifiers and unauthenticated streams stay denied', async () => {
  const deniedHeaders: Record<string, string>[] = [{ Origin: 'https://foreign.example', 'Sec-Fetch-Site': 'same-origin' },
    { 'Sec-Fetch-Site': 'cross-site' }, {}];
  for (const extra of deniedHeaders) {
    const response = await fetch(`${base}/collaboration/${treeId}?connection=${crypto.randomUUID()}`, { headers: { Cookie: owner.cookie, ...extra } });
    expect(response.status).toBe(403);
  }
  const anonymous = await fetch(`${base}/collaboration/${treeId}?connection=${crypto.randomUUID()}`, { headers: { 'Sec-Fetch-Site': 'same-origin' } });
  expect(anonymous.status).toBe(403);
  const invalid = await fetch(`${base}/collaboration/not-a-uuid?connection=${crypto.randomUUID()}`, { headers: { Cookie: owner.cookie, 'Sec-Fetch-Site': 'same-origin' } });
  expect(invalid.status).toBe(403);
});

test('authenticated live sessions receive revisions and private presence is filtered; revocation disconnects', async () => {
  const denied = await fetch(`${base}/collaboration/${treeId}?connection=${crypto.randomUUID()}`, { headers: { Origin: process.env.CORS_ORIGIN! } });
  expect(denied.status).toBe(403);
  const own = await stream(owner), edit = await stream(editor), view = await stream(viewer);
  await Promise.all([own.next(value => value.type === 'state'), edit.next(value => value.type === 'state'), view.next(value => value.type === 'state')]);
  await owner.caller.collaboration.select({ treeId, connectionId: own.id, personId: 'private-living' });
  const presence = await edit.next(value => value.presence?.some((person: any) => person.personId === 'private-living'));
  expect(presence.presence[0].name).toBe('live-owner');
  await editor.caller.tree.updatePerson({ treeId, expectedRevision: 0, requestId: crypto.randomUUID(), personId: 'deceased', name: 'Updated live' });
  expect((await own.next(value => value.revision === 1)).revision).toBe(1);
  const privateView = await view.next(value => value.revision === 1);
  expect(JSON.stringify(privateView)).not.toContain('private-living');
  await owner.caller.sharing.removeMember({ treeId, userId: editor.id });
  expect((await edit.next(value => value.type === 'revoked')).type).toBe('revoked');
  own.abort.abort();
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(collaborationPresence(treeId)).toEqual([]);
  await (db as any).$client.execute({ sql: 'DELETE FROM session WHERE user_id=?', args: [viewer.id] }); signalCollaborationActivity();
  expect((await view.next(value => value.type === 'revoked')).type).toBe('revoked');
});
