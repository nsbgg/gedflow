import { expect, test } from 'bun:test';
import { collectResearchPlaces, researchYearRange, filterResearchPlacesByYear, researchYear } from '../src/utils/research-geography';
import type { Data } from '../src/types/data';

const people: Data = [{ id: 'alice', data: { gender: 'F', label: 'Alice', birthday: '1900', birthPlace: 'Berlin', birthLocation: { latitude: 52.52, longitude: 13.405 },
  deathDate: '1970', deathPlace: 'Paris', deathLocation: { latitude: 48.8566, longitude: 2.3522 },
  events: [{ type: 'BIRT', date: '1900', place: 'Berlin', location: { latitude: 52.52, longitude: 13.405 } }],
  residences: [{ date: 'ABT 1930', place: 'Hamburg', location: { latitude: 53.55, longitude: 10 } }, { date: '1920', place: 'Unknown coordinates' }],
}, rels: { parents: [], spouses: [], children: [] } }];

test('research map presents each person’s dated journey once, including places without coordinates', () => {
  const places = collectResearchPlaces(people, { notes: [], media: [] });
  expect(places.map(point => [point.place, point.year, point.kind])).toEqual([
    ['Berlin', 1900, 'birth'], ['Unknown coordinates', 1920, 'residence'], ['Hamburg', 1930, 'residence'], ['Paris', 1970, 'death'],
  ]);
  expect(places[1].coordinates).toBeUndefined();
  expect(places[2].approximate).toBe(true);
  expect(places[0].personIds).toEqual(['alice']);
});

test('timeline includes dated births even when no place was recorded and shows all events through the selected year', () => {
  const data: Data = [{ id: 'bob', data: { gender: 'M', birthday: '1940', deathDate: '2000' }, rels: { parents: [], spouses: [], children: [] } }];
  const points = collectResearchPlaces(data, { notes: [], media: [] });
  expect(researchYearRange(points)).toEqual({ min: 1940, max: 2000 });
  expect(filterResearchPlacesByYear(points, 1950).map(point => point.title)).toEqual(['Birth']);
});

test('invalid coordinates remain an unmapped place and zero coordinates are valid', () => {
  const points = collectResearchPlaces([], { notes: [], media: [
    { id: 'a', src: 'data:image/png;base64,abc', title: 'Equator', personIds: [], place: { name: 'Zero', lat: 0, lon: 0 }, date: 'ABT 1930' },
    { id: 'b', src: 'https://example.test/image', title: 'Invalid', personIds: [], place: { name: 'Invalid', lat: 91, lon: 0 } },
  ] });
  expect(points[0].coordinates).toEqual([0, 0]);
  expect(points[1].coordinates).toBeUndefined();
  expect(filterResearchPlacesByYear(points, 1930).map(point => point.id)).toEqual(['media:a']);
});

test('exploration parses partial and approximate dates without accepting invalid calendar dates or ambiguous ranges', () => {
  expect(['1900', 'ABT 1900', '12 JAN 1900', '1900-01-12', '12.01.1900', 'JAN 1900'].map(researchYear)).toEqual([1900, 1900, 1900, 1900, 1900, 1900]);
  expect(['31 FEB 1900', '1900-13-01', '29.02.1900', 'BET 1900 AND 1910', 'somewhere 1900', '0'].map(researchYear)).toEqual([undefined, undefined, undefined, undefined, undefined, undefined]);
  expect(researchYearRange([])).toBeUndefined();
});

test('dated photographs remain available on the timeline even before a location is added', () => {
  const points = collectResearchPlaces([], { notes: [], media: [{ id: 'portrait', src: 'data:image/png;base64,abc', title: 'Family portrait', personIds: [], date: '1950' }] });
  expect(points.map(point => [point.title, point.year, point.coordinates])).toEqual([['Family portrait', 1950, undefined]]);
});

test('moves and life events in the same year follow the known month and day across date formats', () => {
  const data: Data = [{ id: 'alice', data: { gender: 'F', birthday: '01 JAN 1920', birthPlace: 'Birthplace', deathDate: '1920-12-31', deathPlace: 'Deathplace',
    residences: [{ place: 'December', date: '15 DEC 1920' }, { place: 'February', date: '15.02.1920' }, { place: 'January', date: '1920-01-15' }, { place: 'About March', date: 'ABT MAR 1920' }],
  }, rels: { parents: [], spouses: [], children: [] } }];
  const points = collectResearchPlaces(data, { notes: [], media: [] });
  expect(points.map(point => point.place)).toEqual(['Birthplace', 'January', 'February', 'About March', 'December', 'Deathplace']);
  expect(points[3]!.date).toBe('ABT MAR 1920');
  expect(points[3]!.approximate).toBe(true);
});

test('timeline bounds handle large event collections without spreading the collection into function arguments', () => {
  const points = Array.from({ length: 200_000 }, (_, i) => ({ id: String(i), kind: 'birth' as const, title: 'Birth', place: '', date: '', year: i % 2 ? 1900 : 2000, approximate: false, personIds: [] }));
  expect(researchYearRange(points)).toEqual({ min: 1900, max: 2000 });
});
