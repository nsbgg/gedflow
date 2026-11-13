import { expect, test } from 'bun:test';
import { openLiveLayoutSocket } from './helpers/live-layout';
import { findCardPathCollisions } from '../../web/src/layout/family-graph-engine/route-optimization.mjs';

const person = (id: string) => ({ id, data: { name: `Example ${id}`, gender: 'U' },
  rels: { parents: [] as string[], spouses: [] as string[], children: [] as string[] } });
type People = ReturnType<typeof person>[];
type Relation = 'spouse' | 'parent' | 'child';
function connect(data: People, a: string, b: string, kind: Relation) {
  const result = structuredClone(data);
  const left = result.find(p => p.id === a)!, right = result.find(p => p.id === b)!;
  const key = kind === 'spouse' ? 'spouses' : kind === 'parent' ? 'parents' : 'children';
  const reciprocal = kind === 'spouse' ? 'spouses' : kind === 'parent' ? 'children' : 'parents';
  left.rels[key] = [...new Set([...left.rels[key], b])];
  right.rels[reciprocal] = [...new Set([...right.rels[reciprocal], a])];
  return result;
}

async function layout(data: People, previous?: { data: People; tree: any }) {
  const requestId = crypto.randomUUID();
  const socket = await openLiveLayoutSocket();
  return new Promise<any>((resolve, reject) => {
    const timer = setTimeout(() => { socket.close(); reject(new Error('layout timeout')); }, 15000);
    const tree: any = { nodes: [], links: [] };
    socket.onopen = () => socket.send(JSON.stringify({ type: 'layout', requestId, data, previous,
      options: { main_id: 'a', show_all_people: true, layout_mode: 'detailed', ancestry_depth: 30,
        progeny_depth: 30, node_separation: 212, level_separation: 150, fallback_to_fast: true } }));
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data as string);
      if (message.requestId !== requestId) return;
      if (message.type === 'error') { clearTimeout(timer); socket.close(); reject(new Error(message.message)); }
      if (message.type === 'result-start') Object.assign(tree, message.tree);
      if (message.type === 'result-chunk' && ['nodes', 'links'].includes(message.kind)) tree[message.kind].push(...message.items);
      if (message.type === 'complete') { clearTimeout(timer); socket.close(); resolve(tree); }
    };
    socket.onerror = () => { clearTimeout(timer); socket.close(); reject(new Error('websocket error')); };
  });
}

function check(tree: any, data: People, a: string, b: string, kind: Relation) {
  expect(new Set(tree.nodes.map((n: any) => n.personId))).toEqual(new Set(data.map(p => p.id)));
  expect(tree.links.some((link: any) => link.kind === (kind === 'spouse' ? 'partner' : 'child') &&
    link.person_ids.includes(a) && link.person_ids.includes(b))).toBe(true);
  const nodes = tree.nodes.map((n: any) => ({ id: n.personId, x: n.x, y: n.y }));
  expect(findCardPathCollisions(tree.links.map((link: any) => ({ points: link.d })), nodes, 164, 54)).toHaveLength(0);
  if (kind !== 'spouse') {
    const parent = tree.nodes.find((n: any) => n.personId === (kind === 'parent' ? b : a));
    const child = tree.nodes.find((n: any) => n.personId === (kind === 'parent' ? a : b));
    expect(child.y).toBeGreaterThan(parent.y + 54);
    expect(child.depth).toBeGreaterThan(parent.depth);
  }
}

test.skipIf(!process.env.GEDFLOW_TEST_LIVE_LAYOUT)('deletion briefly compacts the affected family through the backend', async () => {
  let before = ['a', 'b', 'c', 'd', 'e'].map(person);
  for (const child of ['b', 'c', 'd']) before = connect(before, 'a', child, 'child');
  const nodes = [{ personId: 'a', x: 200, y: 100, depth: 0 },
    ...['b', 'c', 'd'].map((personId, index) => ({ personId, x: 200 + index * 424, y: 250, depth: 1 })),
    { personId: 'e', x: 1500, y: 100, depth: 0 }];
  const links = [
    { kind: 'descent', d: [[200, 127], [200, 175]], target: 'b' },
    { kind: 'bus', d: [[200, 175], [1048, 175]], target: 'b' },
    ...nodes.slice(1, 4).map(n => ({ kind: 'child', target: n.personId, d: [[n.x, 175], [n.x, 223]] })),
  ].map(link => ({ ...link, id: `inferred:a:${link.kind}:${link.target}`, emptyPath: link.d,
    person_ids: link.kind === 'child' ? ['a', link.target] : ['a', 'b', 'c', 'd'],
    source: 'a', depth: 1, is_ancestry: false, curve: false, spouse: false, status: 'partnership' }));
  const after = before.filter(p => p.id !== 'c').map(p => ({ ...p,
    rels: { ...p.rels, children: p.rels.children.filter(id => id !== 'c') } }));
  const result = await layout(after, { data: before, tree: { nodes, links, main_id: 'a',
    show_all_people: true, is_horizontal: false, dim: { width: 1700, height: 500, x_off: 0, y_off: 0 } } });
  check(result, after, 'a', 'd', 'child');
  expect(result.nodes.find((n: any) => n.personId === 'd').x - result.nodes.find((n: any) => n.personId === 'b').x).toBeLessThan(848);
  expect(result.nodes.find((n: any) => n.personId === 'e')).toEqual(nodes.at(-1));
  expect(result.links.every((link: any) => !link.person_ids.includes('c'))).toBe(true);
});

for (const pairedA of [false, true]) for (const pairedC of [false, true]) {
  for (const kind of ['spouse', 'parent', 'child'] as const) for (const reverse of [false, true]) {
    test.skipIf(!process.env.GEDFLOW_TEST_LIVE_LAYOUT)(`${kind}: ${pairedA ? 'couple' : 'single'} to ${pairedC ? 'couple' : 'single'}, reverse=${reverse}`, async () => {
      let before = ['a', 'b', 'c', 'd', 'e', 'f'].map(person);
      if (pairedA) before = connect(before, 'a', 'b', 'spouse');
      if (pairedC) before = connect(before, 'c', 'd', 'spouse');
      const previous = { data: before, tree: await layout(before) };
      const a = reverse ? 'c' : 'a', b = reverse ? 'a' : 'c';
      const after = connect(before, a, b, kind);
      check(await layout(after, previous), after, a, b, kind);
    });
  }
}

for (const kind of ['spouse', 'parent', 'child'] as const) for (const reverse of [false, true]) {
  test.skipIf(!process.env.GEDFLOW_TEST_LIVE_LAYOUT)(`${kind} with an existing single-parent family, reverse=${reverse}`, async () => {
    const before = connect(['a', 'b', 'c', 'd'].map(person), 'b', 'c', 'child');
    // Incremental placement can align the only child directly below its parent,
    // leaving a valid zero-width bus represented by a single point.
    const links = [
      { kind: 'descent', d: [[412, 127], [412, 175]] },
      { kind: 'bus', d: [[412, 175]] },
      { kind: 'child', d: [[412, 175], [412, 223]] },
    ].map(link => ({ ...link, id: `inferred:b:${link.kind}:c`, emptyPath: link.d,
      person_ids: ['b', 'c'], source: 'b', target: 'c', depth: 1,
      is_ancestry: false, curve: false, spouse: false, status: 'partnership' }));
    const previous = { data: before, tree: { nodes: [
      { personId: 'a', x: 200, y: 100, depth: 0 }, { personId: 'b', x: 412, y: 100, depth: 0 },
      { personId: 'c', x: 412, y: 250, depth: 1 }, { personId: 'd', x: 800, y: 100, depth: 0 },
    ], links, main_id: 'a', show_all_people: true, is_horizontal: false,
      dim: { width: 1000, height: 500, x_off: 0, y_off: 0 }, debug_crossings: [], debug_family_junctions: [] } };
    expect(previous.tree.links.some((link: any) => link.kind === 'bus' && link.d.length === 1)).toBe(true);
    const a = reverse ? 'b' : 'a', b = reverse ? 'a' : 'b';
    const after = connect(before, a, b, kind);
    check(await layout(after, previous), after, a, b, kind);
  });
}

test.skipIf(!process.env.GEDFLOW_TEST_LIVE_LAYOUT)('successive edits connect six initially independent people', async () => {
  let data = ['a', 'b', 'c', 'd', 'e', 'f'].map(person);
  let tree = await layout(data);
  for (const [a, b, kind] of [ ['a', 'b', 'spouse'], ['a', 'c', 'child'], ['c', 'd', 'spouse'],
    ['b', 'c', 'child'], ['c', 'e', 'child'], ['d', 'e', 'child'], ['e', 'f', 'spouse'] ] as [string, string, Relation][]) {
    const after = connect(data, a, b, kind);
    tree = await layout(after, { data, tree });
    check(tree, after, a, b, kind);
    data = after;
  }
});
