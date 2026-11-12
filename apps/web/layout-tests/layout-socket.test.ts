import { expect, test } from 'bun:test';
import { withoutLayoutMedia } from '../src/auth/layout-socket';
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
