import { describe, expect, test } from 'bun:test';
import createStore from '../src/store/store';
import { hydrateLayoutTree, type LayoutTreeDto } from '../src/layout/layout-protocol';
import type { Data } from '../src/types/data';

const people = (): Data => [{ id: 'root', data: { gender: 'M' }, rels: { parents: [], spouses: [], children: [] } }];

describe('backend layout authority', () => {
  test('blocks accidental local computation but renders a backend-computed tree', () => {
    const data = people();
    const store = createStore({ data, main_id: 'root', layout_authority: 'backend' });
    expect(() => store.updateTree()).toThrow('Local layout calculation is disabled');
    expect(store.getTree()).toBeUndefined();
    const dto: LayoutTreeDto = {
      nodes: [{ personId: 'root', x: 123, y: 456, depth: 0 }], links: [],
      dim: { width: 500, height: 600, x_off: 0, y_off: 0 },
      main_id: 'root', is_horizontal: false, show_all_people: true,
    };
    const tree = hydrateLayoutTree(dto, data);
    let renders = 0;
    store.setOnUpdate(() => { renders++; });
    store.setComputedTree(tree);
    expect(store.getTree()).toBe(tree);
    expect(store.getTree()!.data[0].x).toBe(123);
    expect(store.getTree()!.data[0].y).toBe(456);
    expect(renders).toBe(1);
    expect(() => store.updateTree()).toThrow('Local layout calculation is disabled');
  });

  test('preserves local calculation for standalone library consumers', () => {
    const store = createStore({ data: people(), main_id: 'root' });
    store.updateTree();
    expect(store.getTree()?.main_id).toBe('root');
    expect(store.getTree()?.data).toHaveLength(1);
  });
});
