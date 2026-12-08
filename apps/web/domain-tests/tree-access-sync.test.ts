import { expect, test } from 'bun:test';
import { getAccountTree } from '../src/auth/tree-api';

test('a late viewer response cannot replace the active owner tree after a tree switch', async () => {
  const originalFetch = globalThis.fetch;
  let resolveResponse!: (response: Response) => void;
  globalThis.fetch = (() => new Promise<Response>(resolve => { resolveResponse = resolve; })) as typeof fetch;
  let activeTree = 'viewer-tree';
  try {
    const pending = getAccountTree('viewer-tree', () => activeTree === 'viewer-tree');
    activeTree = 'owner-tree';
    resolveResponse(new Response(JSON.stringify({ result: { data: {
      id: 'viewer-tree', title: 'Shared tree', role: 'viewer', revision: 1, data: { tree: { title: 'Shared tree' } },
    } } })));
    expect(await pending).toBeUndefined();
  } finally { globalThis.fetch = originalFetch; }
});

for (const role of ['owner', 'editor', 'viewer'] as const) {
  test(`current ${role} access is retained without upgrading or downgrading permissions`, async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response(JSON.stringify({ result: { data: {
      id: `current-${role}`, title: 'Current tree', role, revision: 1, data: { tree: { title: 'Current tree' } },
    } } }))) as typeof fetch;
    try { expect((await getAccountTree(`current-${role}`, () => true))?.role).toBe(role); }
    finally { globalThis.fetch = originalFetch; }
  });
}
