import { describe, expect, test } from "bun:test";
import { getTopologySignature } from "../src/layout/topology-signature";
import { fromCanonicalGenealogyTree } from '../src/domain/genealogy-model';
import { saveRelationship } from '../src/utils/relationship-editing';

test('relationship status and explicit roles affect layout identity but dates and private metadata do not', () => {
  const people = ['a', 'b', 'c'].map(id => ({ id, gender: 'U' as const, names: [{ value: id, type: 'birth' }], events: [], notes: [], residences: [], media: [], rawData: {} }));
  const data = fromCanonicalGenealogyTree({ title: 'Family', people, images: [], relationships: [
    { id: 'couple', type: 'partner', subtype: 'married', personIds: ['a', 'b'], childIds: [], startDate: '1900', events: [{ type: 'MARR', date: '1900' }], source: 'gedcom', customData: { familyId: 'original-fam' } },
  ] });
  const updatedDate = saveRelationship(data, { id: 'couple', type: 'partner', subtype: 'married', personIds: ['a', 'b'], childIds: [], startDate: '1901' });
  expect(getTopologySignature(updatedDate)).toBe(getTopologySignature(data));
  const divorced = saveRelationship(data, { id: 'couple', type: 'partner', subtype: 'divorced', personIds: ['a', 'b'], childIds: [], endDate: '1920' });
  expect(getTopologySignature(divorced)).not.toBe(getTopologySignature(data));
  const alteredRoles = structuredClone(data);
  alteredRoles[0].data.relations[0].childIds = ['c'];
  expect(getTopologySignature(alteredRoles)).not.toBe(getTopologySignature(data));
});
import type { Data } from "../src/types/data";

const sample: Data = [
  { id: "a", data: { gender: "F", label: "A" }, rels: { parents: [], spouses: ["b"], children: [] } },
  { id: "b", data: { gender: "M", label: "B" }, rels: { parents: [], spouses: ["a"], children: [] } },
];

describe("layout topology signature", () => {
  test("ignores person display/detail edits and relation order", () => {
    const edited = structuredClone(sample);
    edited[0]!.data.label = "Updated name";
    edited.reverse();
    edited[0]!.rels.spouses.reverse();
    expect(getTopologySignature(edited)).toBe(getTopologySignature(sample));
  });

  test("changes when people or relationships are added or removed", () => {
    const changed = structuredClone(sample);
    changed[0]!.rels.children.push("c");
    expect(getTopologySignature(changed)).not.toBe(getTopologySignature(sample));
    expect(getTopologySignature(sample.slice(0, 1))).not.toBe(getTopologySignature(sample));
  });
});
