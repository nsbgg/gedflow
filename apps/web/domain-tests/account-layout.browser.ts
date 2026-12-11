import createChart from '../src/core/chart';
import { hydrateLayoutTree, type LayoutTreeDto } from '../src/layout/layout-protocol';
import { loadCachedLayout, saveCachedLayout } from '../src/auth/layout-cache-api';
import type { Data } from '../src/types/data';

/** Synthetic UI fixture; API authorization and persistence are covered by server integration tests. */
export async function checkAccountLayoutReuse() {
  const data: Data = ['Fiona Beispiel', 'Alex Beispiel'].map((label, index) => ({
    id: `layout-demo-${index}`, data: { label, gender: index ? 'M' : 'F' }, rels: { parents: [], spouses: [], children: [] },
  }));
  const saved: LayoutTreeDto = {
    nodes: [{ personId: data[0]!.id, x: -180, y: 0, depth: 0 }, { personId: data[1]!.id, x: 180, y: 180, depth: 1 }],
    links: [], dim: { width: 580, height: 340, x_off: 290, y_off: 80 }, main_id: data[0]!.id, is_horizontal: false,
  };
  const key = { treeKey: `account:${crypto.randomUUID()}`, sessionId: crypto.randomUUID(), dataSignature: 'demo-data', settingsSignature: 'demo-view', engineVersion: 'demo-engine' };
  const originalFetch = window.fetch;
  let stored: LayoutTreeDto | null = null, reads = 0;
  window.fetch = async (input, init) => {
    if (String(input).includes('/trpc/layoutCache.save')) {
      stored = JSON.parse(String(init?.body)).layout;
      return Response.json({ result: { data: { saved: true } } });
    }
    if (String(input).includes('/trpc/layoutCache.load')) { reads++; return Response.json({ result: { data: stored } }); }
    return originalFetch(input, init);
  };
  try {
    await saveCachedLayout(key, saved);
    const restored = await loadCachedLayout({ ...key, sessionId: crypto.randomUUID() });
    if (!restored || reads !== 1) throw Error('A new browser session must request the shared account layout');
    const host = document.createElement('section');
    host.id = 'account-layout-demo'; host.className = 'gedflow f3';
    host.style.cssText = 'position:fixed;inset:30px;width:calc(100% - 60px);height:calc(100% - 60px);z-index:9999;background:#151715;border:1px solid #53634e;';
    host.setAttribute('aria-label', 'Gespeicherte Positionen – Testansicht');
    document.body.append(host);
    const chart = createChart(host, data, { layoutAuthority: 'backend' }).setTransitionTime(0);
    chart.setCardHtml().setCardDisplay([person => person.data.label || person.id]);
    chart.applyComputedTree(hydrateLayoutTree(restored, data), { initial: true, transition_time: 0, tree_position: 'fit' });
    const positions = chart.store.getTree()!.data.map(node => [node.x, node.y]);
    if (JSON.stringify(positions) !== '[[-180,0],[180,180]]' || host.querySelectorAll('.card').length !== 2) throw Error('Saved coordinates must render unchanged');
    return { newSessionLoaded: true, serverReads: reads, positions, renderedPeople: 2 };
  } finally { window.fetch = originalFetch; }
}
