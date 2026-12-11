import { expect, test } from 'bun:test';
import { loadCachedLayout, saveCachedLayout } from '../src/auth/layout-cache-api';
import type { LayoutTreeDto } from '../src/layout/layout-protocol';

const layout = (x: number) => ({ main_id: 'p', nodes: [{ personId: 'p', x, y: 0 }], links: [] }) as unknown as LayoutTreeDto;

test('account loads use the authorized server value instead of a previous device-local value', async () => {
  const key = { treeKey: `account:${crypto.randomUUID()}`, sessionId: crypto.randomUUID(), dataSignature: 'data', settingsSignature: 'settings', engineVersion: 'engine' };
  const originalFetch = globalThis.fetch;
  const requests: string[] = [];
  globalThis.fetch = (async (input, init) => {
    requests.push(String(input));
    return Response.json({ result: { data: init?.method === 'POST' ? { saved: true } : layout(222) } });
  }) as typeof fetch;
  try {
    await saveCachedLayout(key, layout(111));
    requests.length = 0;
    expect(await loadCachedLayout(key)).toEqual(layout(222));
    expect(requests).toHaveLength(1);
    expect(requests[0]).toContain('/layoutCache.load?');
    expect(await loadCachedLayout({ ...key, sessionId: crypto.randomUUID() })).toEqual(layout(222));
  } finally { globalThis.fetch = originalFetch; }
});

test('revoked or failed account access never falls back to private local positions', async () => {
  const key = { treeKey: `account:${crypto.randomUUID()}`, sessionId: crypto.randomUUID(), dataSignature: 'data', settingsSignature: 'settings', engineVersion: 'engine' };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ result: { data: { saved: true } } })) as typeof fetch;
  try {
    await saveCachedLayout(key, layout(111));
    globalThis.fetch = (async () => new Response(null, { status: 403 })) as typeof fetch;
    expect(await loadCachedLayout(key)).toBeNull();
  } finally { globalThis.fetch = originalFetch; }
});

test('a refused persistent save is reported instead of silently treating positions as saved', async () => {
  const key = { treeKey: `account:${crypto.randomUUID()}`, sessionId: crypto.randomUUID(), dataSignature: 'data', settingsSignature: 'settings', engineVersion: 'engine' };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ result: { data: { saved: false } } })) as typeof fetch;
  try { await expect(saveCachedLayout(key, layout(111))).rejects.toThrow('could not be saved'); }
  finally { globalThis.fetch = originalFetch; }
});

test('guest layouts still expire after inactivity and never contact the backend', async () => {
  const key = { treeKey: 'guest:current', sessionId: crypto.randomUUID(), dataSignature: 'data', settingsSignature: 'settings', engineVersion: 'engine' };
  const originalFetch = globalThis.fetch, originalNow = Date.now, originalWarn = console.warn;
  let requests = 0;
  globalThis.fetch = (async () => { requests++; throw Error('Guests must remain local'); }) as typeof fetch;
  console.warn = () => {};
  try {
    await saveCachedLayout(key, layout(111));
    expect(await loadCachedLayout(key)).toEqual(layout(111));
    const now = originalNow();
    Date.now = () => now + 31 * 60 * 1000;
    expect(await loadCachedLayout(key)).toBeNull();
    expect(requests).toBe(0);
  } finally { globalThis.fetch = originalFetch; Date.now = originalNow; console.warn = originalWarn; }
});
