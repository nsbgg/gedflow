import { expect, test } from 'bun:test';
import { searchGenealogyPlace } from '../src/utils/research-geocoding-search';

const place = 'Baden, Kutschurgan, | Otscheretiwka, Lymanske, Rosdilna, UA-51';
const candidate = { id: 'baden', label: 'Baden, Rajon Rosdilna, Oblast Odessa, Ukraine', lat: 46.7087013, lon: 29.979911 };

test('historical search falls back to the old settlement within the modern country and requires review', async () => {
  const calls: string[] = [];
  const found = await searchGenealogyPlace(place, new AbortController().signal, async query => { calls.push(query); return query === 'Baden, Ukraine' ? [candidate] : []; });
  expect(calls[0]).toBe('Otscheretiwka, Lymanske, Rosdilna, Odessa, Ukraine');
  expect(calls.at(-1)).toBe('Baden, Ukraine');
  expect(found.results).toEqual([candidate]);
  expect(found.requiresReview).toBe(true);
  expect(found.query).toBe('Baden, Ukraine');
});

test('a direct unique ordinary place retains automatic matching while shortened matches require review', async () => {
  const direct = await searchGenealogyPlace('Berlin', new AbortController().signal, async () => [candidate]);
  expect(direct.requiresReview).toBe(false);
  const shortened = await searchGenealogyPlace('Itapiranga, Santa Catarina, BRA', new AbortController().signal, async query => query === 'Itapiranga, Brasilien' ? [candidate] : []);
  expect(shortened.requiresReview).toBe(true);
  expect(shortened.query).toBe('Itapiranga, Brasilien');
});

test('historical matches require review even when the full modern alias has a single result', async () => {
  const found = await searchGenealogyPlace(place, new AbortController().signal, async () => [candidate, { ...candidate, id: 'duplicate' }]);
  expect(found.results).toHaveLength(1);
  expect(found.requiresReview).toBe(true);
});

test('cancelled searches make no provider calls and service errors do not trigger more lookups', async () => {
  const controller = new AbortController(); controller.abort(); let calls = 0;
  await expect(searchGenealogyPlace(place, controller.signal, async () => { calls++; return []; })).rejects.toThrow();
  expect(calls).toBe(0);
  await expect(searchGenealogyPlace(place, new AbortController().signal, async () => { calls++; throw new Error('unavailable'); })).rejects.toThrow('unavailable');
  expect(calls).toBe(1);
});
