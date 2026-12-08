import { expect, test } from 'bun:test';
import { fromCanonicalGenealogyTree, toCanonicalGenealogyTree, type CanonicalGenealogyTree } from '../src/domain/genealogy-model';
import { toObservableFamilyModel } from '../src/layout/observable-family';
import calculateTree from '../src/layout/calculate-tree';

const person = (id: string) => ({ id, gender: 'U' as const, names: [{ value: id, type: 'birth' }],
  events: [], notes: [], residences: [], media: [], rawData: {} });

test('canonical facts without private family metadata form one visible couple and sibling group', () => {
  // Viewer responses intentionally omit customData. Separate fact IDs must not
  // become separate copies of the same visible partner route and family unit.
  const tree: CanonicalGenealogyTree = { title: 'Visible family', people: ['a', 'b', 'c', 'd'].map(person), images: [],
    relationships: [
      { id: 'partnership-fact', type: 'partner', personIds: ['a', 'b'], childIds: [], events: [], source: 'gedcom' },
      { id: 'child-c-fact', type: 'parent_child', personIds: ['a', 'b'], childIds: ['c'], events: [], source: 'gedcom' },
      { id: 'child-d-fact', type: 'parent_child', personIds: ['a', 'b'], childIds: ['d'], events: [], source: 'gedcom' },
    ] };
  const data = fromCanonicalGenealogyTree(tree);
  const model = toObservableFamilyModel(data);
  expect(model.families).toHaveLength(1);
  expect(model.families[0]).toMatchObject({ spouses: ['a', 'b'], children: ['c', 'd'] });
  expect(toCanonicalGenealogyTree(data).relationships.map(relation => relation.id).sort())
    .toEqual(['child-c-fact', 'child-d-fact', 'partnership-fact']);
  const layout = calculateTree(data, { main_id: 'a', show_all_people: true, layout_mode: 'fast' });
  const nodes = new Map(layout.data.map(node => [node.data.id, node]));
  expect([...nodes.keys()].sort()).toEqual(['a', 'b', 'c', 'd']);
  expect(nodes.get('a')!.y).toBe(nodes.get('b')!.y);
  expect(nodes.get('c')!.y).toBe(nodes.get('d')!.y);
  expect(nodes.get('c')!.y).toBeGreaterThan(nodes.get('a')!.y);
  expect(nodes.get('c')!.x).not.toBe(nodes.get('d')!.x);
  expect(layout.graph_links?.filter(link => link.kind === 'partner')).toHaveLength(1);
  expect(layout.debug_crossings).toEqual([]);
});

test('fallback family units keep different participant IDs distinct even when IDs contain commas', () => {
  const tree: CanonicalGenealogyTree = { title: 'Distinct couples', people: ['a,b', 'c', 'a', 'b,c'].map(person), images: [],
    relationships: [
      { id: 'first-fact', type: 'partner', personIds: ['a,b', 'c'], childIds: [], events: [], source: 'json' },
      { id: 'second-fact', type: 'partner', personIds: ['a', 'b,c'], childIds: [], events: [], source: 'json' },
    ] };
  const model = toObservableFamilyModel(fromCanonicalGenealogyTree(tree));
  expect(model.families).toHaveLength(2);
  expect(model.families.map(family => family.spouses)).toEqual([['a,b', 'c'], ['a', 'b,c']]);
});
