import { expect, test } from 'bun:test';
import { parsePlaceSearchResults } from '../src/utils/research-place-search';

test('location search accepts bounded coordinates and treats provider labels as plain text', () => {
  expect(parsePlaceSearchResults([{ place_id: 7, display_name: '<img src=x onerror=alert(1)>', lat: '52.52', lon: '13.405' },
    { place_id: 8, display_name: 'Invalid', lat: '91', lon: '0' }, { display_name: 'Missing', lat: '', lon: '0' }])).toEqual([
    { id: '7', label: '<img src=x onerror=alert(1)>', lat: 52.52, lon: 13.405 },
  ]);
  expect(parsePlaceSearchResults({ error: 'invalid' })).toEqual([]);
});
