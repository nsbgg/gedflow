import { expect, test } from 'bun:test';
import { calculateLayoutRemotely, withoutLayoutMedia } from '../src/auth/layout-socket';
import { toObservableFamilyModel } from '../src/layout/observable-family';
import type { Data } from '../src/types/data';

test('omits embedded card images from layout transport without changing relationships', () => {
  const data: Data = [
    { id: 'a', data: { gender: 'M', label: 'A', avatar: 'data:image/png;base64,abc',
      images: [{ id: 'photo', src: 'data:image/png;base64,abc' }],
      relations: [{ type: 'partner', familyId: 'family', personIds: ['a', 'b'] }] },
      rels: { parents: [], spouses: ['b'], children: [] } },
    { id: 'b', data: { gender: 'F', label: 'B' },
      rels: { parents: [], spouses: ['a'], children: [] } },
  ];
  const compact = withoutLayoutMedia(data);
  expect(JSON.stringify(compact)).not.toContain('base64');
  expect(data[0].data.avatar).toContain('base64');
  expect(data[0].data.images).toHaveLength(1);
  expect(toObservableFamilyModel(compact)).toEqual(toObservableFamilyModel(data));
});

test('long layout requests stay pending until completion or explicit cancellation', async () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalSocket = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket');
  const deadlines: (() => void)[] = [];
  let closeCalls = 0;
  class Socket {
    static OPEN = 1;
    static CONNECTING = 0;
    readyState = 0;
    close() { closeCalls++; this.readyState = 3; }
  }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    setTimeout: (callback: () => void) => { deadlines.push(callback); return deadlines.length; }, clearTimeout() {},
  } });
  Object.defineProperty(globalThis, 'WebSocket', { configurable: true, value: Socket });
  try {
    const controller = new AbortController();
    const request = calculateLayoutRemotely({ data: [], signal: controller.signal,
      options: { main_id: 'qa', show_all_people: true, layout_mode: 'detailed', ancestry_depth: 30,
        progeny_depth: 30, node_separation: 212, level_separation: 150, fallback_to_fast: false } });
    let result: unknown;
    const outcome = request.catch(error => { result = error; return error; });
    // Advance past any automatic browser response deadline.
    deadlines.forEach(callback => callback());
    await Promise.resolve();
    expect(result).toBeUndefined();
    controller.abort();
    expect((await outcome).name).toBe('AbortError');
    expect(closeCalls).toBe(1);
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (originalSocket) Object.defineProperty(globalThis, 'WebSocket', originalSocket);
    else Reflect.deleteProperty(globalThis, 'WebSocket');
  }
});
