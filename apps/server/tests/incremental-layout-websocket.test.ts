import { expect, test } from 'bun:test';

test.skipIf(!process.env.GEDFLOW_TEST_LIVE_LAYOUT)('live backend routes an edited relationship with fixed cards', async () => {
  const person = (id: string, spouses: string[] = []) => ({
    id, data: { gender: 'U', label: id }, rels: { parents: [], spouses, children: [] },
  });
  const before = [person('a'), person('b')];
  const after = [person('a', ['b']), person('b', ['a'])];
  const previous = { data: before, tree: {
    nodes: [{ personId: 'a', x: 200, y: 100, depth: 0 }, { personId: 'b', x: 412, y: 100, depth: 0 }],
    links: [], dim: { width: 900, height: 500, x_off: 0, y_off: 0 },
    main_id: 'a', is_horizontal: false, show_all_people: true, debug_crossings: [], debug_family_junctions: [],
  } };
  const requestId = crypto.randomUUID();
  const response = await new Promise<{ strategy: string; crossings: unknown[]; nodes: any[]; links: any[] }>((resolve, reject) => {
    const socket = new WebSocket(process.env.GEDFLOW_TEST_LAYOUT_URL || 'ws://localhost:3000/layout');
    const timer = setTimeout(() => { socket.close(); reject(new Error('layout timeout')); }, 15000);
    let crossings: unknown[] = [], nodes: any[] = [], links: any[] = [];
    socket.onopen = () => socket.send(JSON.stringify({ type: 'layout', requestId, data: after, previous,
      options: { main_id: 'a', show_all_people: true, layout_mode: 'detailed', ancestry_depth: 30,
        progeny_depth: 30, node_separation: 212, level_separation: 150, fallback_to_fast: true } }));
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data as string);
      if (message.requestId !== requestId) return;
      if (message.type === 'error') { clearTimeout(timer); socket.close(); reject(new Error(message.message)); }
      if (message.type === 'result-start') crossings = message.tree.debug_crossings;
      if (message.type === 'result-chunk' && message.kind === 'nodes') nodes.push(...message.items);
      if (message.type === 'result-chunk' && message.kind === 'links') links.push(...message.items);
      if (message.type === 'complete') { clearTimeout(timer); socket.close(); resolve({ strategy: message.compute.strategy, crossings, nodes, links }); }
    };
    socket.onerror = () => { clearTimeout(timer); reject(new Error('websocket error')); };
  });
  expect(response.strategy).toBe('incremental-route');
  expect(response.crossings).toEqual([]);
  expect(response.nodes.map(node => [node.personId, node.x, node.y])).toEqual([['a', 200, 100], ['b', 412, 100]]);
  expect(response.links).toHaveLength(1);
});
