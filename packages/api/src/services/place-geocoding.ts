import { TRPCError } from '@trpc/server';
import { consumeRequestBudget } from './request-limit';

export type GeocodingResult = { id: string; label: string; lat: number; lon: number; names?: string[] };
/** Server-derived identity only; request inputs/forwarding headers are not identities. */
export type GeocodingCaller = { ip: string; userId?: string };
type GeocodingDependencies = {
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (milliseconds: number) => Promise<void>;
  endpoint?: string;
  onMiss?: () => void;
};

function parseResults(value: unknown): GeocodingResult[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 5).flatMap(item => {
    if (!item || typeof item !== 'object') return [];
    const row = item as Record<string, unknown>;
    if (typeof row.display_name !== 'string' || !row.display_name.trim()
      || !['string', 'number'].includes(typeof row.lat) || !['string', 'number'].includes(typeof row.lon)
      || String(row.lat).trim() === '' || String(row.lon).trim() === '') return [];
    const lat = Number(row.lat), lon = Number(row.lon);
    const names = row.namedetails && typeof row.namedetails === 'object' && !Array.isArray(row.namedetails)
      ? [...new Set(Object.values(row.namedetails).slice(0, 60).filter((value): value is string => typeof value === 'string' && Boolean(value.trim())).map(value => value.trim().slice(0, 500)))].slice(0, 40) : [];
    return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
      ? [{ id: String(row.place_id ?? `${lat}:${lon}`), label: row.display_name.slice(0, 2000), lat, lon, ...(names.length ? { names } : {}) }] : [];
  });
}

/** One server-wide queue: provider traffic stays below one request per second. */
export function createPlaceGeocoder(dependencies: GeocodingDependencies = {}) {
  const request = dependencies.fetch || fetch;
  const now = dependencies.now || Date.now;
  const sleep = dependencies.sleep || (milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)));
  const endpoint = dependencies.endpoint || 'https://nominatim.openstreetmap.org/search';
  const cache = new Map<string, { results: GeocodingResult[]; expiresAt: number }>();
  const pending = new Map<string, Promise<GeocodingResult[]>>();
  const callers = new Map<string, { count: number; expiresAt: number; pending: number }>();
  let queue: Promise<unknown> = Promise.resolve();
  let lastStartedAt: number | undefined;

  function search(query: string, caller?: GeocodingCaller): Promise<GeocodingResult[]> {
    const text = query.trim().replace(/\s+/g, ' ');
    if (text.length < 2 || text.length > 200) return Promise.reject(new TRPCError({ code: 'BAD_REQUEST', message: 'Gib einen Ortsnamen mit 2 bis 200 Zeichen ein.' }));
    return lookup(`search:${text.toLocaleLowerCase()}`, { q: text, limit: '5' }, false, caller);
  }

  function reverse(lat: number, lon: number, caller?: GeocodingCaller): Promise<GeocodingResult | null> {
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      return Promise.reject(new TRPCError({ code: 'BAD_REQUEST', message: 'Gib gültige Koordinaten ein.' }));
    }
    return lookup(`reverse:${lat},${lon}`, { lat: String(lat), lon: String(lon) }, true, caller).then(results => results[0] || null);
  }

  function lookup(key: string, parameters: Record<string, string>, reverseLookup = false, caller?: GeocodingCaller): Promise<GeocodingResult[]> {
    const cached = cache.get(key);
    if (cached && cached.expiresAt > now()) return Promise.resolve(structuredClone(cached.results));
    cache.delete(key);
    const existing = pending.get(key);
    if (existing) return existing.then(results => structuredClone(results));
    if (pending.size >= 50) return Promise.reject(new TRPCError({ code: 'TOO_MANY_REQUESTS', message: 'Die Ortssuche ist ausgelastet. Versuche es später erneut.' }));
    const time = now();
    for (const [id, state] of callers) if (state.expiresAt <= time && !state.pending) callers.delete(id);
    // Both dimensions apply: changing accounts cannot evade the address budget,
    // and changing addresses cannot evade a signed-in account's budget.
    // Calls without identity are trusted in-process consumers, not public routes.
    const keys = caller ? [`ip:${caller.ip || 'unknown'}`, ...(caller.userId ? [`user:${caller.userId}`] : [])] : [];
    const states = keys.map(id => {
      const state = callers.get(id) || { count: 0, expiresAt: time + 60_000, pending: 0 };
      if (state.expiresAt <= time) { state.count = 0; state.expiresAt = time + 60_000; }
      return state;
    });
    try {
      if (states.some(state => state.pending >= 2 || state.count >= 30)
        || callers.size + keys.filter(id => !callers.has(id)).length > 10_000) {
        throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: 'Zu viele Ortssuchen. Versuche es in einer Minute erneut.' });
      }
      dependencies.onMiss?.();
      keys.forEach((id, index) => {
        const state = states[index]!;
        state.pending++; state.count++;
        callers.set(id, state);
      });
    }
    catch (error) { return Promise.reject(error); }
    const task = queue.then(async () => {
      if (lastStartedAt !== undefined) {
        const delay = 1100 - (now() - lastStartedAt);
        if (delay > 0) await sleep(delay);
      }
      lastStartedAt = now();
      try {
        const url = new URL(endpoint);
        if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('Invalid configured provider');
        // A configured /search endpoint becomes /reverse; a base path gains /reverse.
        if (reverseLookup) url.pathname = url.pathname.replace(/\/$/, '').replace(/\/search$/, '') + '/reverse';
        else if (url.pathname.endsWith('/')) url.pathname += 'search';
        url.searchParams.set('format', 'jsonv2');
        url.searchParams.set('accept-language', 'de,en');
        url.searchParams.set('namedetails', '1');
        for (const [name, value] of Object.entries(parameters)) url.searchParams.set(name, value);
        const response = await request(url, {
          headers: { 'User-Agent': 'GedFlow/0.9 (genealogy place lookup)', Accept: 'application/json' },
          signal: AbortSignal.timeout(10_000), redirect: 'error',
        });
        if (!response.ok) throw new Error('Provider request failed');
        const payload: unknown = await response.json();
        const results = parseResults(reverseLookup ? [payload] : payload);
        if (cache.size >= 5000) cache.delete(cache.keys().next().value!);
        cache.set(key, { results, expiresAt: now() + 24 * 60 * 60 * 1000 });
        return results;
      } catch {
        throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: 'Die Ortssuche ist momentan nicht verfügbar. Versuche es später erneut.' });
      }
    });
    pending.set(key, task);
    queue = task.catch(() => {});
    const release = () => { pending.delete(key); for (const state of states) state.pending--; };
    void task.then(release, release);
    return task.then(results => structuredClone(results));
  }
  return { search, reverse };
}

export const placeGeocoder = createPlaceGeocoder({
  endpoint: process.env.GEDFLOW_GEOCODING_URL,
  onMiss: () => consumeRequestBudget('geocoding-provider', 60),
});
