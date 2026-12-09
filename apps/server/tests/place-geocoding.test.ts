import { expect, test } from 'bun:test';
import { createPlaceGeocoder } from '../../../packages/api/src/services/place-geocoding';

test('one client cannot fill the shared queue or block another client', async () => {
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  let time = 0;
  let providerMisses = 0;
  const geocoder = createPlaceGeocoder({ now: () => time, sleep: async milliseconds => { time += milliseconds; },
    onMiss: () => { providerMisses++; }, fetch: (async () => { await blocked; return Response.json([]); }) as unknown as typeof fetch });
  const attacker = { ip: '192.0.2.1' }, victim = { ip: '192.0.2.2' };
  const attempted = Array.from({ length: 50 }, (_, index) => geocoder.search(`Attacker ${index}`, attacker));
  const outcomes = Promise.allSettled(attempted);
  const legitimate = geocoder.search('Victim place', victim);
  release();
  const settled = await outcomes;
  expect(settled.filter(result => result.status === 'fulfilled')).toHaveLength(2);
  expect(settled.filter(result => result.status === 'rejected')).toHaveLength(48);
  await expect(legitimate).resolves.toEqual([]);
  expect(providerMisses).toBe(3);
  expect(time).toBe(2200);
});

test('search and reverse share caller quotas while cached and coalesced work does not consume new misses', async () => {
  let time = 0;
  let misses = 0;
  const geocoder = createPlaceGeocoder({ now: () => time, sleep: async milliseconds => { time += milliseconds; },
    onMiss: () => { misses++; }, fetch: (async url => Response.json(new URL(String(url)).pathname.endsWith('/reverse')
      ? { display_name: 'Equator', lat: 0, lon: 0 } : [])) as typeof fetch });
  const caller = { ip: '192.0.2.3', userId: 'owner' };
  await Promise.all([geocoder.search('Shared', caller), geocoder.search(' shared ', caller)]);
  for (let index = 0; index < 29; index++) await geocoder.search(`Place ${index}`, caller);
  expect(misses).toBe(30);
  await expect(geocoder.reverse(0, 0, caller)).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' });
  await expect(geocoder.search('Different account', { ip: caller.ip, userId: 'rotated-account' })).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' });
  await expect(geocoder.search('Different address', { ip: '192.0.2.33', userId: caller.userId })).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' });
  await expect(geocoder.search('Shared', caller)).resolves.toEqual([]);
  expect(misses).toBe(30);
  time = 60_000;
  await expect(geocoder.reverse(0, 0, caller)).resolves.toEqual({ id: '0:0', label: 'Equator', lat: 0, lon: 0 });
  expect(misses).toBe(31);
});

test('changing accounts or addresses cannot bypass caller pending limits and failures release slots', async () => {
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  let time = 0;
  const geocoder = createPlaceGeocoder({ now: () => time, sleep: async milliseconds => { time += milliseconds; },
    fetch: (async () => { await blocked; return new Response('unavailable', { status: 503 }); }) as unknown as typeof fetch });
  const failed = Promise.allSettled([
    geocoder.search('One', { ip: '192.0.2.4', userId: 'owner' }),
    geocoder.reverse(0, 0, { ip: '192.0.2.4', userId: 'owner' }),
  ]);
  await expect(geocoder.search('Changed account', { ip: '192.0.2.4', userId: 'different' })).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' });
  await expect(geocoder.search('Changed address', { ip: '192.0.2.5', userId: 'owner' })).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' });
  release();
  expect((await failed).map(result => result.status)).toEqual(['rejected', 'rejected']);
  await expect(geocoder.search('Retry after failure', { ip: '192.0.2.4', userId: 'owner' })).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
});

test('client tracking is bounded and expired idle clients do not prevent new callers', async () => {
  let time = 0;
  const geocoder = createPlaceGeocoder({ now: () => time, sleep: async () => {}, fetch: (async () => Response.json([])) as unknown as typeof fetch });
  for (let index = 0; index < 10_000; index++) await geocoder.search(`Place ${index}`, { ip: `test-client-${index}` });
  await expect(geocoder.search('Beyond tracking cap', { ip: 'new-client' })).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' });
  time = 60_000;
  await expect(geocoder.search('After cleanup', { ip: 'new-client' })).resolves.toEqual([]);
});

test('a rejected global admission does not consume caller slots or miss budgets', async () => {
  let accept = false;
  let release!: () => void;
  let time = 0;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const geocoder = createPlaceGeocoder({ now: () => time, sleep: async milliseconds => { time += milliseconds; },
    onMiss: () => { if (!accept) throw new Error('Global provider budget'); },
    fetch: (async () => { await blocked; return Response.json([]); }) as unknown as typeof fetch });
  const caller = { ip: '192.0.2.6' };
  for (let index = 0; index < 31; index++) await expect(geocoder.search(`Rejected ${index}`, caller)).rejects.toThrow('Global provider budget');
  accept = true;
  const pending = [geocoder.search('Allowed one', caller), geocoder.search('Allowed two', caller)];
  await expect(geocoder.search('Beyond pending cap', caller)).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' });
  release(); await Promise.all(pending);
});

test('geocoding validates provider coordinates and caches normalized queries', async () => {
  const requests: { url: string; options?: RequestInit }[] = [];
  const geocoder = createPlaceGeocoder({ fetch: (async (url, options) => {
    requests.push({ url: String(url), options });
    return Response.json([
      { place_id: 7, display_name: 'Berlin, Deutschland', lat: '52.52', lon: '13.405' },
      { place_id: 8, display_name: 'Invalid', lat: '91', lon: '0' },
      { place_id: 9, display_name: 'Blank', lat: '', lon: '0' },
    ]);
  }) as typeof fetch });
  expect(await geocoder.search(' Berlin ')).toEqual([{ id: '7', label: 'Berlin, Deutschland', lat: 52.52, lon: 13.405 }]);
  expect(await geocoder.search('berlin')).toEqual([{ id: '7', label: 'Berlin, Deutschland', lat: 52.52, lon: 13.405 }]);
  expect(requests).toHaveLength(1);
  const url = new URL(requests[0]!.url);
  expect(url.hostname).toBe('nominatim.openstreetmap.org');
  expect(url.searchParams.get('q')).toBe('Berlin');
  expect(url.searchParams.get('limit')).toBe('5');
  expect(url.searchParams.get('accept-language')).toBe('de,en');
  expect(url.searchParams.get('namedetails')).toBe('1');
  expect(new Headers(requests[0]!.options?.headers).get('User-Agent')).toContain('GedFlow');
  expect(requests[0]!.options?.signal).toBeInstanceOf(AbortSignal);
});

test('historical and multilingual place names are returned as bounded plain text evidence', async () => {
  const geocoder = createPlaceGeocoder({ fetch: (async () => Response.json([{ place_id: 1, display_name: 'Krasna, Ukraine', lat: 46.12, lon: 29.24,
    namedetails: { 'name:de': 'Krasna', 'name:en': 'Krasne', old_name: 'Krasna', invalid: 17 } }])) as unknown as typeof fetch });
  expect(await geocoder.search('Krasne')).toEqual([{ id: '1', label: 'Krasna, Ukraine', lat: 46.12, lon: 29.24, names: ['Krasna', 'Krasne'] }]);
});

test('one queue serializes lookups, merges in-flight duplicates and spaces errors too', async () => {
  let time = 0;
  let active = 0;
  let peak = 0;
  const starts: number[] = [];
  const geocoder = createPlaceGeocoder({
    now: () => time,
    sleep: async milliseconds => { time += milliseconds; },
    fetch: (async url => {
      starts.push(time); active++; peak = Math.max(peak, active);
      await Promise.resolve(); active--;
      if (new URL(String(url)).searchParams.get('q') === 'Broken') return new Response('unavailable', { status: 503 });
      return Response.json([]);
    }) as typeof fetch,
  });
  const results = await Promise.allSettled([geocoder.search('Berlin'), geocoder.search(' berlin '), geocoder.search('Broken'), geocoder.search('Hamburg')]);
  expect(results.map(result => result.status)).toEqual(['fulfilled', 'fulfilled', 'rejected', 'fulfilled']);
  expect(starts).toEqual([0, 1100, 2200]);
  expect(peak).toBe(1);
  await geocoder.search('Hamburg'); // Negative results are cached too.
  expect(starts).toHaveLength(3);
});

test('cache expires after a day and bounds distinct entries at 5000', async () => {
  let time = 0;
  const queries: string[] = [];
  const geocoder = createPlaceGeocoder({ now: () => time, sleep: async milliseconds => { time += milliseconds; }, fetch: (async url => {
    queries.push(new URL(String(url)).searchParams.get('q')!); return Response.json([]);
  }) as typeof fetch });
  await geocoder.search('Berlin');
  time += 24 * 60 * 60 * 1000;
  await geocoder.search('Berlin');
  expect(queries).toEqual(['Berlin', 'Berlin']);
  for (let index = 0; index < 5000; index++) await geocoder.search(`Place ${index}`);
  const before = queries.length;
  await geocoder.search('Place 4999');
  expect(queries).toHaveLength(before);
  await geocoder.search('Berlin');
  expect(queries).toHaveLength(before + 1);
});

test('pending queue is capped and invalid queries never reach the provider', async () => {
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  let calls = 0;
  let time = 0;
  const geocoder = createPlaceGeocoder({ now: () => time, sleep: async milliseconds => { time += milliseconds; }, fetch: (async () => {
    calls++; await blocked; return Response.json([]);
  }) as unknown as typeof fetch });
  const pending = Array.from({ length: 50 }, (_, index) => geocoder.search(`Place ${index}`));
  await expect(geocoder.search('Overflow')).rejects.toThrow('ausgelastet');
  await expect(geocoder.search('x')).rejects.toThrow('2 bis 200');
  release(); await Promise.all(pending);
  expect(calls).toBe(50);
});

test('provider query is encoded, configured origin is fixed and malformed payloads stay inert', async () => {
  let requested: URL | undefined;
  const geocoder = createPlaceGeocoder({ endpoint: 'https://geocoder.example.test/lookup', fetch: (async url => {
    requested = new URL(String(url));
    return Response.json([{ display_name: '<script>unsafe text</script>', lat: 0, lon: 0 }, { display_name: 'Invalid', lat: Infinity, lon: 1 }]);
  }) as typeof fetch });
  const text = 'Krasne & https://private.test/?token=anything';
  expect(await geocoder.search(text)).toEqual([{ id: '0:0', label: '<script>unsafe text</script>', lat: 0, lon: 0 }]);
  expect(requested?.origin).toBe('https://geocoder.example.test');
  expect(requested?.searchParams.get('q')).toBe(text);
  expect(requested?.searchParams.has('token')).toBe(false);
});

test('reverse lookup shares the search queue and caches zero coordinates', async () => {
  let time = 0;
  const requests: { at: number; url: URL }[] = [];
  const geocoder = createPlaceGeocoder({ now: () => time, sleep: async milliseconds => { time += milliseconds; }, fetch: (async url => {
    const target = new URL(String(url)); requests.push({ at: time, url: target });
    return Response.json(target.pathname.endsWith('/reverse')
      ? { place_id: 8, display_name: 'Equator', lat: '0', lon: '0' }
      : []);
  }) as typeof fetch });
  const [search, reverse] = await Promise.all([geocoder.search('Berlin'), geocoder.reverse(0, 0)]);
  expect(search).toEqual([]);
  expect(reverse).toEqual({ id: '8', label: 'Equator', lat: 0, lon: 0 });
  expect(requests.map(request => request.at)).toEqual([0, 1100]);
  expect(requests[1]!.url.pathname).toBe('/reverse');
  expect(requests[1]!.url.searchParams.get('lat')).toBe('0');
  expect(requests[1]!.url.searchParams.get('lon')).toBe('0');
  expect(requests[1]!.url.searchParams.get('accept-language')).toBe('de,en');
  expect(requests[1]!.url.searchParams.has('q')).toBe(false);
  expect(await geocoder.reverse(0, 0)).toEqual(reverse);
  expect(requests).toHaveLength(2);
  await expect(geocoder.reverse(91, 0)).rejects.toThrow('Koordinaten');
  await expect(geocoder.reverse(0, Infinity)).rejects.toThrow('Koordinaten');
});

test('reverse lookup derives configured provider paths and caches no-match responses', async () => {
  const targets: string[] = [];
  const provider = (async url => { targets.push(new URL(String(url)).pathname); return Response.json({ error: 'Unable to geocode' }); }) as typeof fetch;
  const searchEndpoint = createPlaceGeocoder({ endpoint: 'https://geo.example.test/api/search', fetch: provider });
  expect(await searchEndpoint.reverse(-90, -180)).toBeNull();
  expect(await searchEndpoint.reverse(-90, -180)).toBeNull();
  const baseEndpoint = createPlaceGeocoder({ endpoint: 'https://geo.example.test/api/', fetch: provider });
  expect(await baseEndpoint.search('Berlin')).toEqual([]);
  expect(await baseEndpoint.reverse(90, 180)).toBeNull();
  expect(targets).toEqual(['/api/reverse', '/api/search', '/api/reverse']);
});
