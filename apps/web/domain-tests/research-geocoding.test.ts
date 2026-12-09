import { expect, test } from 'bun:test';
import { missingVitalPlaces, vitalPlaceQueries, applyVitalPlaceCoordinates, rankVitalPlaceResults, getMissingPlaceReferences } from '../src/utils/research-geocoding';
import { collectResearchPlaces } from '../src/utils/research-geography';

const person = (id: string, data: Record<string, unknown>) => ({ id, data: { gender: 'U' as const, ...data }, rels: { parents: [], spouses: [], children: [] } });

test('unresolved place references identify each affected person, event and original date', () => {
  const data = [person('anna', { birthday: '1800', birthPlace: ' Berlin ', deathDate: '31 DEC 1900', deathPlace: 'Berlin', residences: [{place:'Berlin',date:'ABT 1850'}] }),
    person('bert', {birthPlace:'BERLIN',events:[{type:'GRAD',place:'Berlin',date:'1870'}]}),
    person('located', {birthPlace:'Berlin',birthday:'1920',birthLocation:{latitude:52.52,longitude:13.4}}),
    person('other', {birthPlace:'Paris',birthday:'1900'})];
  const references = getMissingPlaceReferences(data, ' berlin ');
  expect(references.map(reference => [reference.personId, reference.kind, reference.date])).toEqual([
    ['anna','birth','1800'], ['anna','residence','ABT 1850'], ['bert','event','1870'], ['anna','death','31 DEC 1900'], ['bert','birth',''],
  ]);
  expect(getMissingPlaceReferences(data,'Hamburg')).toEqual([]);
  expect(data[0]?.data.birthPlace).toBe(' Berlin ');
});

test('likely place matches modern settlement and historical region instead of blindly selecting the first result', () => {
  const results = [
    { id: 'a', label: 'Krasne, Rajon Podilsk, Oblast Odessa, Ukraine', lat: 47.49, lon: 29.96 },
    { id: 'b', label: 'Krasne, Rajon Beresiwka, Oblast Odessa, Ukraine', lat: 47.27, lon: 30.56 },
    { id: 'c', label: 'Krasne, Bessarabien, Rajon Bolhrad, Oblast Odessa, Ukraine', lat: 46.12, lon: 29.24 },
  ];
  const ranked = rankVitalPlaceResults('Krasna, Akkerman, Bessarabien | Krasne, Rajon Tarutyne, Oblast Odessa (Ukraine)', results);
  expect(ranked.map(result => result.id)).toEqual(['c', 'a', 'b']);
  expect(ranked.filter(result => result.recommended).map(result => result.id)).toEqual(['c']);
  expect(ranked[0]?.reason).toContain('Bessarabien');
  expect(results.map(result => result.id)).toEqual(['a', 'b', 'c']);
});

test('equal place matches preserve provider order and disclose that the suggestion comes from the search service', () => {
  const ranked = rankVitalPlaceResults('Berlin', [{ id: 'first', label: 'Berlin, Deutschland', lat: 52.52, lon: 13.4 }, { id: 'second', label: 'Berlin, Deutschland', lat: 52.51, lon: 13.41 }]);
  expect(ranked.map(result => result.id)).toEqual(['first', 'second']);
  expect(ranked[0]?.reason).toContain('Suchdienst');
  expect(rankVitalPlaceResults('Berlin', [])).toEqual([]);
});

test('a tie among the best matching places does not claim that the recommendation was the first provider result', () => {
  const ranked = rankVitalPlaceResults('Berlin, Deutschland', [
    { id: 'weak', label: 'Berlin, USA', lat: 1, lon: 2 },
    { id: 'best-a', label: 'Berlin, Deutschland', lat: 52.52, lon: 13.4 },
    { id: 'best-b', label: 'Berlin, Deutschland', lat: 52.51, lon: 13.41 },
  ]);
  expect(ranked[0]?.id).toBe('best-a');
  expect(ranked[0]?.reason).toContain('Bei gleicher Übereinstimmung');
});

test('historical and current names from the provider distinguish Krasna from other Krasne settlements', () => {
  const ranked = rankVitalPlaceResults('Krasna, Akkerman, Bessarabien | Krasne, Rajon Tarutyne, Oblast Odessa (Ukraine)', [
    { id: 'other', label: 'Krasne, Rajon Podilsk, Oblast Odessa, Ukraine', lat: 47.49, lon: 29.96, names: ['Krasne'] },
    { id: 'krasna', label: 'Krasna, Rajon Bolhrad, Oblast Odessa, Ukraine', lat: 46.12, lon: 29.24, names: ['Krasna', 'Krasne', 'Красне'] },
  ]);
  expect(ranked[0]?.id).toBe('krasna');
  expect(ranked[0]?.reason).toContain('Krasna');
  expect(ranked[0]?.reason).toContain('Krasne');
});

test('birth and death geocoding groups repeated places and skips existing valid coordinates', () => {
  const data = [person('a', { birthPlace: ' Berlin ', deathPlace: 'Berlin' }), person('b', { birthPlace: 'Berlin', birthLocation: { latitude: 0, longitude: 0 } }),
    person('c', { events: [{ type: 'DEAT', place: 'Paris' }] })];
  expect(missingVitalPlaces(data)).toEqual(['Berlin', 'Paris']);
});

test('historical pipe-separated places search the present-day alias first', () => {
  expect(vitalPlaceQueries('Krasna, Akkerman, Bessarabien | Krasne, Rajon Tarutyne, Oblast Odessa (Ukraine)')[0]).toBe('Krasne, Tarutyne, Odessa, Ukraine');
  expect(vitalPlaceQueries('Krasna, Akkerman, Bessarabien | Krasne, Rajon Tarutyne, Oblast Odessa (Ukraine)')[1]).toBe('Krasne, Odessa, Ukraine');
  expect(vitalPlaceQueries('Berlin')).toEqual(['Berlin']);
  expect(vitalPlaceQueries('  ')).toEqual([]);
});

test('historical settlement searches expand region codes and reuse the modern country for the old name', () => {
  const place = 'Baden, Kutschurgan, | Otscheretiwka, Lymanske, Rosdilna, UA-51';
  const queries = vitalPlaceQueries(place);
  expect(queries[0]).toBe('Otscheretiwka, Lymanske, Rosdilna, Odessa, Ukraine');
  expect(queries).toContain('Otscheretiwka, Odessa, Ukraine');
  expect(queries).toContain('Baden, Kutschurgan, Ukraine');
  expect(queries).toContain('Baden, Ukraine');
  expect(queries.every(query => !query.includes('|') && !query.includes('UA-51') && !query.includes(', ,'))).toBe(true);
  expect(place).toBe('Baden, Kutschurgan, | Otscheretiwka, Lymanske, Rosdilna, UA-51');
});

test('common country codes expand only as trailing geographic context', () => {
  expect(vitalPlaceQueries('Itapiranga, Santa Catarina, BRA')).toContain('Itapiranga, Brasilien');
  expect(vitalPlaceQueries('Breslau, Schlesien, Deutschland | Wrocław, POL')).toContain('Breslau, Polen');
  expect(vitalPlaceQueries('Paris, Texas, USA')[0]).toBe('Paris, Texas, USA');
  expect(vitalPlaceQueries('BR, Deutschland')[0]).toBe('BR, Deutschland');
  expect(vitalPlaceQueries('Berlin')).toEqual(['Berlin']);
  expect(vitalPlaceQueries('Dorf, ZZ-123')[0]).toBe('Dorf, ZZ-123');
  expect(vitalPlaceQueries(Array.from({length: 100}, (_,i) => `Ort ${i}, BRA`).join('|')).length).toBeLessThanOrEqual(12);
});

test('valid imported event coordinates take precedence over an empty legacy location object', () => {
  const data = [person('a', { birthPlace: 'Berlin', birthLocation: { latitude: null, longitude: null },
    events: [{ type: 'BIRT', place: 'Berlin', location: { latitude: 1, longitude: 2 } }] })];
  expect(missingVitalPlaces(data)).toEqual([]);
  expect(applyVitalPlaceCoordinates(data, 'Berlin', { lat: 52.52, lon: 13.405 })[0]).toBe(data[0]);
  expect(collectResearchPlaces(data, { notes: [], media: [] })[0]?.coordinates).toEqual([1, 2]);
});

test('coordinate assignment preserves text, unrelated fields and manual positions and updates matching events', () => {
  const original = [person('a', { birthPlace: 'Berlin', birthLocation: { latitude: null, longitude: null }, notes: ['keep'], events: [{ type: 'BIRT', place: 'Berlin', citation: 'keep' }] }),
    person('b', { deathPlace: 'Berlin', deathLocation: { latitude: 1, longitude: 2 } }), person('c', { events: [{ type: 'DEATH', place: 'Berlin', date: '1920' }] })];
  const next = applyVitalPlaceCoordinates(original, 'Berlin', { lat: 52.52, lon: 13.405 });
  expect(next[0]?.data.birthLocation).toEqual({ latitude: 52.52, longitude: 13.405 });
  expect(next[0]?.data.events[0]).toEqual({ type: 'BIRT', place: 'Berlin', citation: 'keep', location: { latitude: 52.52, longitude: 13.405 } });
  expect(next[0]?.data.notes).toEqual(['keep']);
  expect(next[1]).toBe(original[1]);
  expect(next[2]?.data.deathLocation).toEqual({ latitude: 52.52, longitude: 13.405 });
  expect(original[0]?.data.birthLocation).toEqual({ latitude: null, longitude: null });
  expect(() => applyVitalPlaceCoordinates(original, 'Berlin', { lat: 91, lon: 0 })).toThrow();
});

test('one place assignment fills matching birth, death, residences and other events without renaming original places', () => {
  const place = 'São Paulo, Brasil';
  const original = [
    person('birth', { birthPlace: place, notes: ['original note'], events: [{ type: 'BIRT', place, raw: { citation: 'birth source' } }] }),
    person('death', { deathPlace: '  SÃO  PAULO,  Brasil ', events: [{ type: 'DEAT', place: 'são paulo, brasil', date: '1990' }] }),
    person('residence', { residences: [{ place, date: '1980', location: { source: 'original map' }, notes: ['residence note'] }, { place: 'Berlin', raw: 'unrelated' }] }),
    person('event', { events: [{ type: 'GRAD', place, date: '1970', notes: ['graduation note'], raw: { original: true } }] }),
  ];
  const before = structuredClone(original);
  const selectedResult = { lat: -23.55, lon: -46.63, label: 'São Paulo, Região Metropolitana, Brazil' };
  const next = applyVitalPlaceCoordinates(original, place, selectedResult);
  const location = { latitude: -23.55, longitude: -46.63 };
  expect(next[0]?.data.birthLocation).toEqual(location);
  expect(next[0]?.data.events[0]).toEqual({ ...before[0]!.data.events[0], location });
  expect(next[1]?.data.deathLocation).toEqual(location);
  expect(next[1]?.data.events[0]).toEqual({ ...before[1]!.data.events[0], location });
  expect(next[2]?.data.residences[0]).toEqual({ ...before[2]!.data.residences[0], location: { source: 'original map', ...location } });
  expect(next[2]?.data.residences[1]).toBe(original[2]!.data.residences[1]);
  expect(next[3]?.data.events[0]).toEqual({ ...before[3]!.data.events[0], location });
  expect(next[0]?.data.birthPlace).toBe(place);
  expect(next[1]?.data.deathPlace).toBe('  SÃO  PAULO,  Brasil ');
  expect(next[2]?.data.residences[0].place).toBe(place);
  expect(next[3]?.data.events[0].place).toBe(place);
  expect(next[0]?.data.notes).toEqual(['original note']);
  expect(original).toEqual(before);
  expect(collectResearchPlaces(next, { notes: [], media: [] }).filter(point => point.place !== 'Berlin').every(point => point.coordinates?.[0] === -23.55 && point.coordinates?.[1] === -46.63)).toBe(true);
});

test('existing valid flat and nested coordinates are never replaced by a shared-place assignment', () => {
  const place = 'Brasília, Brasil';
  for (const coordinates of [{ latitude: 0, longitude: 0 }, { lat: 1, lon: 2 }, { lat: -10, lng: -20 }]) {
    for (const nested of [false, true]) {
      const locationFields = nested ? { location: coordinates } : coordinates;
      const original = [person('positioned', { birthPlace: place, birthLocation: { ...coordinates, source: 'keep' },
        events: [{ type: 'DEAT', place, ...locationFields }, { type: 'GRAD', place, ...locationFields }],
        residences: [{ place, ...locationFields }],
      })];
      const before = structuredClone(original);
      const next = applyVitalPlaceCoordinates(original, place, { lat: -15.79, lon: -47.88 });
      expect(next[0]).toBe(original[0]);
      expect(next).toEqual(before);
    }
  }
});

test('filling missing vital coordinates retains original location metadata', () => {
  const place = 'Brasília, Brasil';
  const original = [person('vital', { birthPlace: place, deathPlace: place,
    birthLocation: { latitude: null, longitude: null, source: { id: 'birth-map' } },
    deathLocation: { latitude: null, longitude: null, notes: ['death-map note'] },
  })];
  const next = applyVitalPlaceCoordinates(original, place, { lat: -15.79, lon: -47.88 });
  expect(next[0]?.data.birthLocation).toEqual({ latitude: -15.79, longitude: -47.88, source: { id: 'birth-map' } });
  expect(next[0]?.data.deathLocation).toEqual({ latitude: -15.79, longitude: -47.88, notes: ['death-map note'] });
  expect(original[0]?.data.birthLocation).toEqual({ latitude: null, longitude: null, source: { id: 'birth-map' } });
});
