import { expect, test } from 'bun:test';
import { mergeImportedTree } from '../src/utils/merge-imported-tree';
import { createGedflowJson, parseGedflowJson } from '../src/utils/gedflow-json';
import type { Data } from '../src/types/data';

const person = (id: string, name: string) => ({ id, data: { name, gender: 'U' as const },
  rels: { parents: [] as string[], spouses: [] as string[], children: [] as string[] } });

test('additional imports preserve existing people and isolate reused person, family and image IDs', () => {
  const existing: Data = [person('I1', 'Existing'), person('I2', 'Existing child')];
  existing[0].data.relations = [{ type: 'parent-child', familyId: 'F1', personIds: ['I1', 'I2'] }];
  existing[0].rels.children = ['I2'];
  existing[1].rels.parents = ['I1'];
  const imported: Data = [person('I1', 'Imported'), person('I2', 'Imported child')];
  imported[0].rels.children = ['I2'];
  imported[1].rels.parents = ['I1'];
  imported[0].data.relations = [{ type: 'parent-child', id: 'relation-1', familyId: 'F1', personIds: ['I1', 'I2'], parentIds: ['I1'], childIds: ['I2'], customData: { familyId: 'F1' } }];
  imported[0].data.relationships = [{ type: 'child', personId: 'I2', startDate: '01.02.2000' }];
  imported[0].data.familyLinks = [{ familyId: 'F1', role: 'spouse' }];
  imported[0].data.images = [{ id: 'image-1', src: 'data:image/png;base64,AA==', name: 'Example' }];
  imported[0].data.avatar = 'data:image/png;base64,AA==';
  const untouched = structuredClone({ existing, imported });
  const merged = mergeImportedTree(existing, imported, 'second');
  expect(merged.slice(0, 2)).toEqual(existing);
  expect(merged.map(p => p.id)).toEqual(['I1', 'I2', 'second:I1', 'second:I2']);
  expect(merged[2].rels.children).toEqual(['second:I2']);
  expect(merged[3].rels.parents).toEqual(['second:I1']);
  expect(merged[2].data.relations[0]).toMatchObject({ id: 'second:relation-1', familyId: 'second:F1', personIds: ['second:I1', 'second:I2'], parentIds: ['second:I1'], childIds: ['second:I2'], customData: { familyId: 'second:F1' } });
  expect(merged[2].data.relationships[0]).toMatchObject({ personId: 'second:I2', startDate: '01.02.2000' });
  expect(merged[2].data.familyLinks[0].familyId).toBe('second:F1');
  expect(merged[2].data.images[0].id).toBe('second:image-1');
  expect(merged[2].data.avatar).toBe(imported[0].data.avatar);
  expect({ existing, imported }).toEqual(untouched);
  const restored = parseGedflowJson(createGedflowJson(merged));
  expect(restored).toHaveLength(4);
  expect(restored.find(p => p.id === 'second:I1')!.rels.children).toEqual(['second:I2']);
  expect(restored.find(p => p.id === 'I1')!.rels.children).toEqual(['I2']);
});

test('reimporting a tree creates independent identities, even on a namespace collision', () => {
  const source = [person('I1', 'Example')];
  const first = mergeImportedTree(source, source, 'second');
  const second = mergeImportedTree(first, source, 'second');
  expect(second.map(p => p.id)).toEqual(['I1', 'second:I1', 'second-copy:I1']);
  expect(new Set(second.map(p => p.id)).size).toBe(3);
});

test('rejects empty imports and duplicate imported identities without modifying the existing tree', () => {
  const existing = [person('I1', 'Existing')];
  expect(() => mergeImportedTree(existing, [])).toThrow('does not contain any people');
  expect(() => mergeImportedTree(existing, [person('I1', 'First'), person('I1', 'Second')])).toThrow('duplicate person IDs');
  expect(existing).toEqual([person('I1', 'Existing')]);
});
