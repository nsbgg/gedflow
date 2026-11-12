import { expect, test } from 'bun:test';

for (const reverse of [false, true]) {
test.skipIf(!process.env.GEDFLOW_TEST_LIVE_LAYOUT)(`live backend creates a generation between separate couples (root becomes ${reverse ? 'child' : 'parent'})`, async () => {
  const person = (id: string, spouse: string) => ({ id, data: { name: id, gender: 'U' },
    rels: { parents: [] as string[], spouses: [spouse], children: [] as string[] } });
  const before = [person('a', 'b'), person('b', 'a'), person('c', 'd'), person('d', 'c')];
  const after = structuredClone(before);
  const parentId = reverse ? 'c' : 'a', childId = reverse ? 'a' : 'c';
  after.find(person => person.id === parentId)!.rels.children = [childId];
  after.find(person => person.id === childId)!.rels.parents = [parentId];
  const nodes = before.map((p, index) => ({ personId: p.id, x: 200 + index * 212, y: 100, depth: 0 }));
  const links = [0, 2].map(index => {
    const a = nodes[index]!, b = nodes[index + 1]!;
    const points = [[a.x + 82, 100], [b.x - 82, 100]];
    return { id: `partner:${a.personId},${b.personId}:partner:0`, d: points, emptyPath: points,
      curve: false, depth: 0, is_ancestry: false, source: a.personId, target: b.personId,
      spouse: true, status: 'partnership', person_ids: [a.personId, b.personId], kind: 'partner' };
  });
  const requestId = crypto.randomUUID();
  const response = await new Promise<{ nodes: any[]; links: any[] }>((resolve, reject) => {
    const socket = new WebSocket(process.env.GEDFLOW_TEST_LAYOUT_URL || 'ws://localhost:3000/layout');
    const timer = setTimeout(() => { socket.close(); reject(new Error('layout timeout')); }, 15000);
    const result = { nodes: [] as any[], links: [] as any[] };
    socket.onopen = () => socket.send(JSON.stringify({ type: 'layout', requestId, data: after,
      previous: { data: before, tree: { nodes, links, main_id: 'a', show_all_people: true,
        is_horizontal: false, dim: { width: 1000, height: 500, x_off: 0, y_off: 0 },
        debug_crossings: [], debug_family_junctions: [] } },
      options: { main_id: 'a', show_all_people: true, layout_mode: 'detailed', ancestry_depth: 30,
        progeny_depth: 30, node_separation: 212, level_separation: 150, fallback_to_fast: true } }));
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data as string);
      if (message.requestId !== requestId) return;
      if (message.type === 'error') { clearTimeout(timer); socket.close(); reject(new Error(message.message)); }
      if (message.type === 'result-chunk' && message.kind === 'nodes') result.nodes.push(...message.items);
      if (message.type === 'result-chunk' && message.kind === 'links') result.links.push(...message.items);
      if (message.type === 'complete') { clearTimeout(timer); socket.close(); resolve(result); }
    };
    socket.onerror = () => { clearTimeout(timer); socket.close(); reject(new Error('websocket error')); };
  });
  expect(response.nodes).toHaveLength(4);
  const byId = new Map(response.nodes.map(node => [node.personId, node]));
  expect(byId.get(childId).depth).toBeGreaterThan(byId.get(parentId).depth);
  expect(byId.get(childId).y).toBeGreaterThan(byId.get(parentId).y + 54);
  expect(byId.get('d').y).toBe(byId.get('c').y);
  expect(byId.get('b').y).toBe(byId.get('a').y);
  expect(response.links.some(link => link.kind === 'child' && link.person_ids.includes('c') && link.person_ids.includes('a'))).toBe(true);
  expect(response.links.filter(link => link.kind === 'partner')).toHaveLength(2);
});
}

test.skipIf(!process.env.GEDFLOW_TEST_LIVE_LAYOUT)('live backend adds a person to 401 people with the incremental strategy', async () => {
  const before = Array.from({ length: 401 }, (_, index) => ({ id: `example-${index}`,
    data: { name: `Example ${index}`, gender: 'U' }, rels: { parents: [], spouses: [], children: [] } }));
  const previous = { data: before, tree: {
    nodes: before.map((person, index) => ({ personId: person.id, x: 200 + index % 20 * 212, y: 150 + Math.floor(index / 20) * 100, depth: 0 })),
    links: [], dim: { width: 4600, height: 2400, x_off: 0, y_off: 0 }, main_id: before[0]!.id,
    is_horizontal: false, show_all_people: true, debug_crossings: [], debug_family_junctions: [],
  } };
  const requestId = crypto.randomUUID();
  const response = await new Promise<{ strategy: string; nodes: any[] }>((resolve, reject) => {
    const socket = new WebSocket(process.env.GEDFLOW_TEST_LAYOUT_URL || 'ws://localhost:3000/layout');
    const timer = setTimeout(() => { socket.close(); reject(new Error('layout timeout')); }, 15000);
    const nodes: any[] = [];
    socket.onopen = () => socket.send(JSON.stringify({ type: 'layout', requestId,
      data: [...before, { id: 'new-example', data: { name: 'New example', gender: 'U' }, rels: { parents: [], spouses: [], children: [] } }], previous,
      options: { main_id: before[0]!.id, show_all_people: true, layout_mode: 'detailed', ancestry_depth: 30,
        progeny_depth: 30, node_separation: 212, level_separation: 76, fallback_to_fast: false } }));
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data as string);
      if (message.requestId !== requestId) return;
      if (message.type === 'error') { clearTimeout(timer); socket.close(); reject(new Error(message.message)); }
      if (message.type === 'result-chunk' && message.kind === 'nodes') nodes.push(...message.items);
      if (message.type === 'complete') { clearTimeout(timer); socket.close(); resolve({ strategy: message.compute.strategy, nodes }); }
    };
    socket.onerror = () => { clearTimeout(timer); socket.close(); reject(new Error('websocket error')); };
  });
  expect(response.strategy).toBe('incremental-person');
  expect(response.nodes).toHaveLength(402);
  expect(response.nodes.slice(0, 401)).toEqual(previous.tree.nodes);
});

test.skipIf(!process.env.GEDFLOW_TEST_LIVE_LAYOUT)('live backend adds a partnership despite an unrelated existing path collision', async () => {
  const person = (id: string, spouses: string[] = []) => ({
    id, data: { gender: 'U', label: id }, rels: { parents: [], spouses, children: [] },
  });
  const before = [person('a'), person('b'), person('c', ['d']), person('d', ['c']), person('obstacle')];
  const after = [person('a', ['b']), person('b', ['a']), ...before.slice(2)];
  const points = [[282, 250], [500, 250], [500, 100], [718, 100], [718, 250]];
  const existingLink = { id: 'partner:c,d:partner:0', d: points, emptyPath: points,
    curve: false, depth: 0, is_ancestry: false, source: 'c', target: 'd', spouse: true,
    status: 'partnership', person_ids: ['c', 'd'], kind: 'partner' };
  const previous = { data: before, tree: {
    nodes: [{ personId: 'a', x: 200, y: 500, depth: 0 }, { personId: 'b', x: 412, y: 500, depth: 0 },
      { personId: 'c', x: 200, y: 250, depth: 0 }, { personId: 'd', x: 800, y: 250, depth: 0 },
      { personId: 'obstacle', x: 500, y: 100, depth: 0 }],
    links: [existingLink], dim: { width: 900, height: 600, x_off: 0, y_off: 0 },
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
  expect(response.nodes).toEqual(previous.tree.nodes);
  expect(response.links).toHaveLength(2);
  expect(response.links.find(link => link.id === existingLink.id)).toEqual(existingLink);
  expect(response.links.find(link => link.person_ids.includes('a'))?.d).toEqual([[282, 500], [330, 500]]);
});
