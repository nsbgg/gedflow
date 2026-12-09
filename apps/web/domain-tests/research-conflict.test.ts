import { expect, test } from 'bun:test';
import { sameResearchData } from '@gedflow/api/domain/research';

test('a saved subnote can be edited again regardless of object property order', () => {
  const first = { notes: [{ id: 'parent', title: 'Archive', text: '', sources: [], personIds: [] },
    { id: 'child', title: 'Transcript', text: 'Original', sources: [], personIds: [], parentId: 'parent' }], media: [] };
  const stored = { media: [], notes: [{ id: 'parent', title: 'Archive', text: '', personIds: [], sources: [] },
    { id: 'child', title: 'Transcript', text: 'Original', parentId: 'parent', personIds: [], sources: [] }] };
  expect(sameResearchData(first, stored)).toBe(true);
  stored.notes[1]!.text = 'Changed by another edit';
  expect(sameResearchData(first, stored)).toBe(false);
});
