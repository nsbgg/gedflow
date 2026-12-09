import { expect, test } from 'bun:test';
import { filterMapPlaces, buildMapJourneys, groupMapLocations, journeyHighlightStyle, MAP_CONSENT_KEY, readMapConsent, saveMapConsent, type ResearchMapFilters } from '../src/utils/research-map-controls';
import type { Data } from '../src/types/data';
import type { ResearchPlace } from '../src/utils/research-geography';

test('pin preview softly highlights every linked person and leaves unrelated routes readable', () => {
  expect(journeyHighlightStyle('anna', ['anna', 'clara'], 'soft')).toEqual({ weight: 4, opacity: 1, haloOpacity: .9 });
  expect(journeyHighlightStyle('clara', ['anna', 'clara'], 'soft').weight).toBe(4);
  expect(journeyHighlightStyle('bert', ['anna', 'clara'], 'soft')).toEqual({ weight: 2, opacity: .35, haloOpacity: .25 });
  expect(journeyHighlightStyle('bert', [], 'soft')).toEqual({ weight: 2, opacity: 1, haloOpacity: .9 });
});

test('highlighting strengthens the selected journey while keeping other routes visible and resettable', () => {
  const normal = journeyHighlightStyle('alice', '');
  const selected = journeyHighlightStyle('alice', 'alice');
  const other = journeyHighlightStyle('bob', 'alice');
  expect(selected.weight).toBeGreaterThan(normal.weight);
  expect(selected.opacity).toBe(normal.opacity);
  expect(other.opacity).toBeLessThan(normal.opacity);
  expect(other.opacity).toBeGreaterThan(0);
  expect(other.haloOpacity).toBeLessThan(normal.haloOpacity);
  expect(journeyHighlightStyle('bob', '')).toEqual(normal);
});

const people: Data = [
  { id: 'living', data: { gender: 'F', birthday: '2000' }, rels: { parents: [], spouses: [], children: [] } },
  { id: 'old', data: { gender: 'M', birthday: '1800' }, rels: { parents: [], spouses: [], children: [] } },
  { id: 'unknown', data: { gender: 'U', lifeStatus: 'unknown' }, rels: { parents: [], spouses: [], children: [] } },
];
const filters: ResearchMapFilters = { query: '', personId: '', lifeStatus: 'all', kinds: ['birth', 'death', 'residence', 'event', 'image'] };
const point = (id: string, personIds: string[], kind: ResearchPlace['kind'] = 'residence', place = 'Köln'): ResearchPlace => ({
  id, personIds, kind, place, title: 'Residence', date: '2020', year: 2020, approximate: false, coordinates: [50.94, 6.96],
});

test('living filter uses shared status rules and narrows grouped photo participants without mutating input', () => {
  const grouped = point('photo', ['living', 'old', 'unknown'], 'image');
  const points = [point('living-home', ['living']), point('old-home', ['old']), grouped, point('unlinked', [], 'image')];
  const result = filterMapPlaces(points, people, { ...filters, lifeStatus: 'living' }, new Date(2026, 11, 8));
  expect(result.map(value => [value.id, value.personIds])).toEqual([['living-home', ['living']], ['photo', ['living']]]);
  expect(grouped.personIds).toEqual(['living', 'old', 'unknown']);
});

test('place search combines diacritic-insensitive place matching, kinds, person and life status', () => {
  const points = [point('home', ['living']), point('birth', ['living'], 'birth'), point('dead', ['old']), point('other', ['living'], 'residence', 'Berlin')];
  expect(filterMapPlaces(points, people, { ...filters, query: 'KOLN', kinds: ['residence'], personId: 'living' }).map(value => value.id)).toEqual(['home']);
  expect(filterMapPlaces([point('photo', ['living', 'old', 'unknown'], 'image')], people, { ...filters, lifeStatus: 'unknown' }).map(value => value.personIds)).toEqual([['unknown']]);
  expect(filterMapPlaces(points, people, { ...filters, kinds: [] })).toEqual([]);
  expect(filterMapPlaces(points, people, { ...filters, personId: 'missing' })).toEqual([]);
});

test('person journeys connect all located pins, flag unknown order and collapse adjacent identical locations', () => {
  const a = point('birth', ['living'], 'birth');
  const duplicate = point('residence', ['living']);
  const photo = { ...point('photo', ['living', 'old'], 'image'), coordinates: [48.85, 2.35] as [number, number] };
  const undated = { ...point('undated', ['living']), date: '', year: undefined, coordinates: [52.52, 13.4] as [number, number] };
  const unlocated = { ...point('unlocated', ['living']), coordinates: undefined };
  const result = buildMapJourneys([a, duplicate, photo, undated, unlocated]);
  expect(result.map(journey => ({ personId: journey.personId, ids: journey.points.map(value => value.id), chronological: journey.chronological }))).toEqual([
    { personId: 'living', ids: ['birth', 'photo', 'undated'], chronological: false },
  ]);
  expect(buildMapJourneys([a, photo]).map(journey => journey.chronological)).toEqual([true]);
  expect(buildMapJourneys([a, { ...photo, approximate: true }]).map(journey => journey.chronological)).toEqual([false]);
  expect(buildMapJourneys([a, duplicate])).toEqual([]);
});

test('map consent remembers both choices and safely handles blocked or malformed browser storage', () => {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  expect(readMapConsent(storage)).toBe('unset');
  saveMapConsent('allowed', storage);
  expect(values.get(MAP_CONSENT_KEY)).toBe('allowed');
  expect(readMapConsent(storage)).toBe('allowed');
  saveMapConsent('denied', storage);
  expect(readMapConsent(storage)).toBe('denied');
  values.set(MAP_CONSENT_KEY, 'true');
  expect(readMapConsent(storage)).toBe('unset');
  const blocked = { getItem: () => { throw new Error('Storage disabled'); }, setItem: () => { throw new Error('Storage disabled'); } };
  expect(readMapConsent(blocked)).toBe('unset');
  expect(() => saveMapConsent('allowed', blocked)).not.toThrow();
});

test('coincident residence pins retain all people and records while separated locations remain distinct', () => {
  const first = point('anna-home', ['living']);
  const second = point('bob-home', ['old']);
  const distinct = { ...point('new-home', ['living']), coordinates: [52.52, 13.4] as [number, number] };
  const missing = { ...point('unlocated', ['living']), coordinates: undefined };
  const groups = groupMapLocations([first, second, distinct, missing]);
  expect(groups.map(group => ({ coordinates: group.coordinates, ids: group.points.map(value => value.id) }))).toEqual([
    { coordinates: [50.94, 6.96], ids: ['anna-home', 'bob-home'] },
    { coordinates: [52.52, 13.4], ids: ['new-home'] },
  ]);
  expect(first.personIds).toEqual(['living']);
  expect(second.personIds).toEqual(['old']);
});
