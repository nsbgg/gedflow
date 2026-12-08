import { expect, test } from 'bun:test';
import { calculateTreeStatistics } from '../src/utils/tree-statistics';
import type { Datum } from '../src/types/data';
import { fromCanonicalGenealogyTree } from '../src/domain/genealogy-model';

const person = (id: string, data: Record<string, unknown> = {}): Datum => ({
  id, data: { gender: 'U', ...data }, rels: { parents: [], spouses: [], children: [] },
});

test('reports parent ages, longest generation chain and distinct full and half siblings', () => {
  const people = [person('a', { birthday: '15 JUN 1980' }), person('b', { birthday: '01 MAR 1982' }),
    person('c', { birthday: '14 JUN 2000' }), person('d', { birthday: '15 JUN 2002' }),
    person('e', { birthday: '01 JAN 2005' }), person('f', { birthday: '14 JUN 2020' })];
  people[0].rels.children = ['c', 'd', 'e'];
  people[1].rels.children = ['c', 'd'];
  people[2].rels.children = ['f'];
  const statistics = calculateTreeStatistics(people, new Date('2026-01-09T12:00:00Z'));
  expect(statistics.averageParentAge).toBe(20.5);
  expect(statistics.parentAgeSampleSize).toBe(6);
  expect(statistics.youngestParentAge).toBe(18);
  expect(statistics.oldestParentAge).toBe(24);
  expect(statistics.generations).toBe(3);
  expect(statistics.averageSiblings).toBe(1);
  expect(statistics.youngestParentBirths).toEqual([expect.objectContaining({ parentId: 'b', childId: 'c', age: 18,
    otherParents: [{ personId: 'a', age: 19, notBornYet: false }],
    children: [{ personId: 'c', age: 0, notBornYet: false }, { personId: 'd', age: null, notBornYet: true }],
  })]);
  expect(statistics.youngestParentBirths[0].laterChildren).toEqual([
    { personId: 'd', birthDate: '2002-06-15', years: 2, months: 0, days: 1 },
  ]);
  expect(statistics.oldestParentBirths).toEqual([expect.objectContaining({ parentId: 'a', childId: 'e', age: 24,
    children: [{ personId: 'c', age: 4, notBornYet: false }, { personId: 'd', age: 2, notBornYet: false }, { personId: 'e', age: 0, notBornYet: false }],
  })]);
});

test('excludes approximate, incomplete, impossible and future dates and reads exact event dates', () => {
  const statistics = calculateTreeStatistics([
    person('approximate', { living: true, birthday: 'ABT 2000' }),
    person('year', { living: true, birthday: '2000' }),
    person('invalid', { living: true, birthday: '31 FEB 2000' }),
    person('future', { living: true, birthday: '01.01.2030' }),
    person('negative', { living: false, birthday: '01.01.2000', deathDate: '01.01.1990' }),
    person('future-death', { living: false, birthday: '01.01.2000', deathDate: '01.01.2030' }),
    person('events', { living: false, events: [null, { type: 'BIRT', date: '01 JAN 1980' }, { type: 'DEAT', date: '01 JAN 2020' }] }),
  ], new Date('2026-01-09T12:00:00Z'));
  expect(statistics.ageSampleSize).toBe(1);
  expect(statistics.excludedAges).toBe(6);
  expect(statistics.totalYears).toBe(40);
  expect(statistics.averageLifespan).toBe(40);
});

test('empty trees report no age average rather than zero years', () => {
  const statistics = calculateTreeStatistics([], new Date('2026-01-09T12:00:00Z'));
  expect(statistics.people).toBe(0);
  expect(statistics.averageAge).toBeNull();
  expect(statistics.averageLifespan).toBeNull();
  expect(statistics.averageParentAge).toBeNull();
  expect(statistics.averageSiblings).toBeNull();
  expect(statistics.generations).toBe(0);
});

test('typed family facts are deduplicated and guardianships do not become parenthood', () => {
  const data = fromCanonicalGenealogyTree({ title: 'Family', images: [],
    people: ['parent', 'birth', 'adopted', 'ward'].map((id, index) => ({ id, gender: 'U', names: [],
      events: [{ type: 'BIRT', date: `01 JAN ${index ? 2000 + index : 1980}` }],
      notes: [], residences: [], media: [], rawData: {} })),
    relationships: [
      { id: 'bio', type: 'parent_child', subtype: 'biological', personIds: ['parent'], childIds: ['birth'], events: [], source: 'user' },
      { id: 'bio-copy', type: 'parent_child', subtype: 'biological', personIds: ['parent'], childIds: ['birth'], events: [], source: 'user' },
      { id: 'adoption', type: 'parent_child', subtype: 'adopted', personIds: ['parent'], childIds: ['adopted'], events: [], source: 'user' },
      { id: 'guardian', type: 'guardian', personIds: ['parent'], childIds: ['ward'], events: [], source: 'user' },
    ],
  });
  const statistics = calculateTreeStatistics(data, new Date('2026-01-09T12:00:00Z'));
  expect(statistics.parentAgeSampleSize).toBe(1);
  expect(statistics.averageParentAge).toBe(21);
  expect(statistics.averageSiblings).toBe(.5);
  expect(statistics.generations).toBe(2);
});

test('incomplete and inconsistent birth dates cannot enter parent age averages', () => {
  const parent = person('p', { birthday: '01 JAN 2000' });
  parent.rels.children = ['earlier', 'future', 'partial', 'approximate', 'missing'];
  const statistics = calculateTreeStatistics([parent, person('earlier', { birthday: '01 JAN 1999' }),
    person('future', { birthday: '01 JAN 2030' }), person('partial', { birthday: '2020' }),
    person('approximate', { birthday: 'ABT 01 JAN 2020' })], new Date('2026-01-09T12:00:00Z'));
  expect(statistics.parentAgeSampleSize).toBe(0);
  expect(statistics.averageParentAge).toBeNull();
  expect(statistics.youngestParentAge).toBeNull();
  expect(statistics.oldestParentAge).toBeNull();
  expect(statistics.generations).toBe(2);
});

test('generation count spans disconnected families and reports cycles as unavailable', () => {
  const a = person('a'), b = person('b'), c = person('c'), isolated = person('isolated');
  b.rels.parents = ['a']; c.rels.parents = ['b'];
  expect(calculateTreeStatistics([isolated, c, b, a]).generations).toBe(3);
  a.rels.parents = ['c'];
  expect(calculateTreeStatistics([isolated, c, b, a]).generations).toBeNull();
  expect(calculateTreeStatistics([isolated]).generations).toBe(1);
});

test('birth records retain ties and show unknown relatives without inventing their ages', () => {
  const first = person('first', { birthday: '01 JAN 1980' }), second = person('second', { birthday: '01 JAN 1980' });
  first.rels.children = ['child', 'unknown-child']; second.rels.children = ['child'];
  const unknownParent = person('unknown-parent', { birthday: '1980' });
  unknownParent.rels.children = ['child'];
  const result = calculateTreeStatistics([first, second, unknownParent, person('child', { birthday: '01 JAN 2000' }), person('unknown-child')]);
  expect(result.youngestParentBirths.map(record => record.parentId)).toEqual(['first', 'second']);
  expect(result.oldestParentBirths).toEqual(result.youngestParentBirths);
  expect(result.youngestParentBirths[0].birthDate).toBe('2000-01-01');
  expect(result.youngestParentBirths[0].otherParents).toEqual([
    { personId: 'second', age: 20, notBornYet: false }, { personId: 'unknown-parent', age: 20, notBornYet: false, estimated: true },
  ]);
  expect(result.youngestParentBirths[0].children).toContainEqual({ personId: 'unknown-child', age: null, notBornYet: false });
});

test('birth context falls back to known years and marks estimates without accepting invalid or ambiguous dates', () => {
  const parent = person('parent', { birthday: '01 JAN 1960' });
  parent.rels.children = ['earlier', 'later', 'deceased', 'invalid', 'invalid-month', 'range', 'newborn'];
  const other = person('other', { birthday: '1980-03' }); other.rels.children = ['newborn'];
  const result = calculateTreeStatistics([parent, other,
    person('earlier', { birthday: 'JAN 1999' }), person('later', { birthday: '2001' }),
    person('deceased', { birthday: '1985', deathDate: '1990' }),
    person('invalid', { birthday: '31 FEB 1980' }), person('range', { birthday: 'BET 1980 AND 1982' }),
    person('invalid-month', { birthday: '1980-13' }),
    person('newborn', { birthday: '01 JUL 2000' }),
  ]);
  const record = result.oldestParentBirths[0];
  expect(record.otherParents).toEqual([{ personId: 'other', age: 20, notBornYet: false, estimated: true }]);
  expect(record.children).toContainEqual({ personId: 'earlier', age: 1, notBornYet: false, estimated: true });
  expect(record.children).toContainEqual({ personId: 'later', age: null, notBornYet: true });
  expect(record.children).toContainEqual({ personId: 'deceased', age: 5, notBornYet: false, deceasedBeforeBirth: true, estimated: true });
  expect(record.children).toContainEqual({ personId: 'invalid', age: null, notBornYet: false });
  expect(record.children).toContainEqual({ personId: 'invalid-month', age: null, notBornYet: false });
  expect(record.children).toContainEqual({ personId: 'range', age: null, notBornYet: false });
  expect(result.parentAgeSampleSize).toBe(1);
});

test('birth context does not keep aging relatives who died before the recorded birth', () => {
  const parent = person('parent', { birthday: '01 JAN 1960' });
  parent.rels.children = ['earlier', 'newborn'];
  const result = calculateTreeStatistics([parent,
    person('earlier', { birthday: '01 JAN 1985', deathDate: '01 JAN 1990' }),
    person('newborn', { birthday: '01 JAN 2000' }),
  ]);
  expect(result.oldestParentBirths[0].children).toContainEqual({ personId: 'earlier', age: 5, notBornYet: false, deceasedBeforeBirth: true });
});

test.each([
  ['31 JAN 2000', '29 FEB 2000', { years: 0, months: 1, days: 0 }],
  ['29 FEB 2000', '28 FEB 2001', { years: 1, months: 0, days: 0 }],
])('later births handle calendar boundaries from %s to %s', (firstDate, laterDate, interval) => {
  const parent = person('p', { birthday: '01 JAN 1960' }); parent.rels.children = ['first', 'later'];
  const result = calculateTreeStatistics([parent, person('first', { birthday: firstDate }), person('later', { birthday: laterDate })]);
  expect(result.youngestParentBirths.find(record => record.childId === 'first')?.laterChildren).toEqual([
    expect.objectContaining({ personId: 'later', ...interval }),
  ]);
});

test('later births are chronological, use labelled year estimates, and exclude twins and future or unknown births', () => {
  const parent = person('p', { birthday: '01 JAN 1960' });
  parent.rels.children = ['first', 'last', 'middle', 'twin', 'future', 'unknown'];
  const result = calculateTreeStatistics([parent, person('first', { birthday: '01 JAN 2000' }),
    person('last', { birthday: '2003' }), person('middle', { birthday: '01 MAR 2002' }),
    person('twin', { birthday: '01 JAN 2000' }), person('future', { birthday: '01 JAN 2030' }), person('unknown'),
  ], new Date('2026-01-09T12:00:00Z'));
  expect(result.youngestParentBirths.find(record => record.childId === 'first')?.laterChildren).toEqual([
    { personId: 'middle', birthDate: '2002-03-01', years: 2, months: 2, days: 0 },
    { personId: 'last', birthDate: '2003', years: 3, estimated: true },
  ]);
  expect(result.oldestParentBirths[0].laterChildren).toEqual([
    { personId: 'last', birthDate: '2003', years: 1, estimated: true },
  ]);
  expect(calculateTreeStatistics([{ ...parent, rels: { ...parent.rels, children: ['first'] } },
    person('first', { birthday: '01 JAN 2000' })]).youngestParentBirths[0].laterChildren).toEqual([]);
});

test('later births retain known months for same-year ordering and exclude future partial dates', () => {
  const parent = person('p', { birthday: '01 JAN 1960' });
  parent.rels.children = ['first', 'sameyear', 'futuremonth', 'uncertain'];
  const result = calculateTreeStatistics([parent, person('first', { birthday: '01 JAN 2000' }),
    person('sameyear', { birthday: 'MAR 2000' }), person('futuremonth', { birthday: '2026-12' }),
    person('uncertain', { birthday: 'JAN 2000' }),
  ], new Date('2026-01-09T12:00:00Z'));
  expect(result.youngestParentBirths[0].laterChildren).toEqual([
    { personId: 'sameyear', birthDate: 'MAR 2000', years: 0, months: 2, estimated: true },
  ]);
});

test('reports living, deceased and unknown people without guessing missing lifespans', () => {
  const statistics = calculateTreeStatistics([
    person('living', { living: true, birthday: '10 JAN 2000' }),
    person('deceased', { living: false, birthday: '15.06.1950', deathDate: '2000-06-14' }),
    person('unknown', { birthday: '01.01.1990', lifeStatus: 'unknown' }),
    person('old', { birthday: '1800' }),
  ], new Date('2026-01-09T12:00:00Z'));
  expect(statistics.people).toBe(4);
  expect(statistics.living).toBe(1);
  expect(statistics.deceased).toBe(2);
  expect(statistics.unknown).toBe(1);
  expect(statistics.ageSampleSize).toBe(2);
  expect(statistics.totalYears).toBe(74);
  expect(statistics.averageAge).toBe(37);
  expect(statistics.excludedAges).toBe(2);
});

test('statistics use automatic living inference while respecting a manual unknown choice', () => {
  const statistics = calculateTreeStatistics([person('automatic', { birthday: '01 JAN 2000' }),
    person('manual', { birthday: '01 JAN 1990', lifeStatus: 'unknown' }),
  ], new Date('2026-01-09T12:00:00Z'));
  expect(statistics.living).toBe(1);
  expect(statistics.unknown).toBe(1);
  expect(statistics.ageSampleSize).toBe(1);
  expect(statistics.totalYears).toBe(26);
});
