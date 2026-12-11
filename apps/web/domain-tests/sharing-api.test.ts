import { afterEach, expect, test } from 'bun:test';
import { callSharing } from '../src/auth/sharing-api';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test('sharing surfaces a safe actionable quota conflict instead of a generic verification error', async () => {
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: { message: 'This invitation has no remaining places.', data: { code: 'CONFLICT' } } }), { status: 409 })) as typeof fetch;
  await expect(callSharing('approveRequest', { treeId: 'test', requestId: 'test' })).rejects.toThrow('This invitation has no remaining places.');
});

test('sharing hides internal server details and supports both response envelopes', async () => {
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: { message: 'SQL internal private details', data: { code: 'INTERNAL_SERVER_ERROR' } } }), { status: 500 })) as typeof fetch;
  await expect(callSharing('list', {}, true)).rejects.toThrow('Sharing could not be updated');
  for (const data of [{ status: 'pending', requestId: 'a' }, { json: { status: 'pending', requestId: 'a' } }]) {
    globalThis.fetch = (async () => new Response(JSON.stringify({ result: { data } }))) as typeof fetch;
    expect(await callSharing('accept', { token: 'test' })).toEqual({ status: 'pending', requestId: 'a' });
  }
});
