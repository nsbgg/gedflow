import { expect, test } from 'bun:test';
import { LayoutJobPool, type LayoutWorker, type LayoutMessage } from '../src/layout-job-pool';

test('a seeded incremental result cannot poison another consumer without previous geometry', async () => {
  let jobs = 0;
  const pool = new LayoutJobPool(() => {
    const worker = new Worker(new URL('../src/layout-worker.ts', import.meta.url).href);
    const post = worker.postMessage.bind(worker);
    worker.postMessage = ((message: unknown) => { jobs++; post(message); }) as typeof worker.postMessage;
    return worker as unknown as LayoutWorker;
  }, 1);
  const person = (id: string) => ({ id, data: { gender: 'U', label: id }, rels: { parents: [], spouses: [], children: [] } });
  const a = person('audit-a'), z = person('audit-z');
  const options = { main_id: a.id, show_all_people: true, layout_mode: 'fast', ancestry_depth: 3, progeny_depth: 3,
    node_separation: 212, level_separation: 200, fallback_to_fast: true };
  const previous = { data: [a, z], tree: { main_id: a.id, show_all_people: true, is_horizontal: false,
    nodes: [{ personId: a.id, x: 987654, y: 200, depth: 0 }, { personId: z.id, x: 200, y: 200, depth: 0 }],
    links: [], dim: { width: 1000000, height: 500, x_off: 0, y_off: 0 } } };
  const collect = (prior?: typeof previous) => new Promise<LayoutMessage[]>((resolve, reject) => {
    const messages: LayoutMessage[] = [];
    pool.subscribe({ type: 'layout', data: [a], options, ...(prior ? { previous: prior } : {}) }, crypto.randomUUID(), message => {
      messages.push(message);
      if (message.type === 'error') reject(new Error(String(message.message)));
      if (message.type === 'complete') resolve(messages);
    }, true);
  });
  const deadline = setTimeout(() => pool.close(), 8000);
  try {
    const first = await collect(previous);
    const second = await collect();
    const x = (messages: LayoutMessage[]) => (messages.find(message => message.kind === 'nodes')?.items as any[])?.[0]?.x;
    expect(x(first)).toBe(987654);
    expect(x(second)).not.toBe(987654);
    expect(jobs).toBe(2);
    const again = await collect();
    expect(x(again)).toBe(x(second));
    expect(jobs).toBe(2);
  } finally { clearTimeout(deadline); pool.close(); }
}, 10000);
