import { expect, test } from 'bun:test';
import { collaborationLayoutData } from '../src/layout/collaboration-data';
import { toObservableFamilyModel } from '../src/layout/observable-family';
import type { Data } from '../src/types/data';

test('shared geometry keeps its family model but excludes private record metadata', () => {
  const data: Data = [
    { id: 'a', data: { gender: 'F', label: 'Alice', birthday: '01.01.1900', notes: ['private note'], images: [{ src: 'private image' }], media: [{ value: 'private media' }],
      relations: [{ type: 'partner', personIds: ['a', 'b'], familyId: 'family', customData: { private: 'secret' }, events: [{ type: 'MARR', place: 'private place' }] }] }, rels: { parents: [], spouses: ['b'], children: [] } },
    { id: 'b', data: { gender: 'M', label: 'Bob' }, rels: { parents: [], spouses: ['a'], children: [] } },
  ];
  const before = structuredClone(data);
  const shared = collaborationLayoutData(data);
  expect(toObservableFamilyModel(shared)).toEqual(toObservableFamilyModel(data));
  expect(JSON.stringify(shared)).not.toContain('private');
  expect(JSON.stringify(shared)).not.toContain('secret');
  const other = structuredClone(data); other[0]!.data.notes = ['different note']; other[0]!.data.media = [];
  expect(collaborationLayoutData(other)).toEqual(shared);
  expect(data).toEqual(before);
});

test('shared layout transport retains edited relationship status and explicit parent/child roles', () => {
  const data: Data = [
    { id: 'a', data: { gender: 'U', relations: [{ id: 'couple', type: 'partner', personIds: ['a', 'b'], familyId: 'couple', subtype: 'divorced', events: [{ type: 'MARR' }] }] }, rels: { parents: [], spouses: ['b'], children: [] } },
    { id: 'b', data: { gender: 'U' }, rels: { parents: [], spouses: ['a'], children: [] } },
  ];
  expect(toObservableFamilyModel(collaborationLayoutData(data))).toEqual(toObservableFamilyModel(data));
});
