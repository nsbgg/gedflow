export type MapSearchResult = { id: string; label: string; lat: number; lon: number; names?: string[] };

export function parsePlaceSearchResults(value: unknown): MapSearchResult[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 5).flatMap((item: unknown) => {
    if (!item || typeof item !== 'object') return [];
    const row = item as Record<string, unknown>;
    const label = row.display_name ?? row.label;
    if (typeof label !== 'string' || !label.trim()
      || !['string', 'number'].includes(typeof row.lat) || !['string', 'number'].includes(typeof row.lon)
      || String(row.lat).trim() === '' || String(row.lon).trim() === '') return [];
    const lat = Number(row.lat), lon = Number(row.lon);
    const names = Array.isArray(row.names) ? row.names.slice(0, 40).filter((value): value is string => typeof value === 'string' && Boolean(value.trim())).map(value => value.slice(0, 500)) : [];
    return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
      ? [{ id: String(row.place_id ?? row.id ?? `${lat}:${lon}`), label: label.slice(0, 2000), lat, lon, ...(names.length ? { names } : {}) }] : [];
  });
}

const CACHE_KEY = 'gedflow-place-search-de-v3';
const CACHE_CLEAR_KEY = 'gedflow-place-cache-cleared';
const cache = new Map<string, { results: MapSearchResult[]; expires: number }>();
let cacheLoaded = false;
let cacheGeneration = 0;
let cacheWindow: Window | undefined;
let observedClearMarker: string | null | undefined;

function readClearMarker() {
  try { return localStorage.getItem(CACHE_CLEAR_KEY); } catch { return null; }
}

function invalidatePrivatePlaceMemory() {
  cacheGeneration++;
  cache.clear();
  cacheLoaded = true;
}

function observePlaceCacheDeletion() {
  if (typeof window === 'undefined' || cacheWindow === window) return;
  cacheWindow = window;
  window.addEventListener('storage', event => {
    if (event.key === null || event.key === CACHE_CLEAR_KEY || (event.key === CACHE_KEY && event.newValue === null)) {
      invalidatePrivatePlaceMemory();
      observedClearMarker = readClearMarker();
    }
  });
}

/** Clear personal place queries without changing the map consent/theme preferences. */
export function clearPrivatePlaceCache() {
  invalidatePrivatePlaceMemory();
  try { localStorage.removeItem(CACHE_KEY); } catch { /* Memory still clears when storage is unavailable. */ }
  // A non-personal marker prevents another tab's pending fetch from refilling
  // erased storage before that tab receives the asynchronous storage event.
  try { localStorage.setItem(CACHE_CLEAR_KEY, crypto.randomUUID()); } catch { /* The same-tab generation still fences pending requests. */ }
  observedClearMarker = readClearMarker();
}

function loadCache() {
  observePlaceCacheDeletion();
  const marker = readClearMarker();
  if (observedClearMarker !== undefined && marker !== observedClearMarker) invalidatePrivatePlaceMemory();
  observedClearMarker = marker;
  if (cacheLoaded) return;
  cacheLoaded = true;
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(CACHE_KEY) || '[]');
    if (!Array.isArray(stored)) return;
    for (const entry of stored.slice(-1000)) {
      if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !entry[1] || typeof entry[1].expires !== 'number' || entry[1].expires <= Date.now()) continue;
      cache.set(entry[0], { expires: entry[1].expires, results: parsePlaceSearchResults(entry[1].results) });
    }
  } catch { /* Lookup still works when browser storage is unavailable. */ }
}

/** Shared server queue limits provider traffic across manual and automatic searches. */
export async function searchMapLocations(query: string, signal: AbortSignal): Promise<MapSearchResult[]> {
  const text = query.trim();
  if (text.length < 2 || text.length > 200) throw new Error('Gib einen Ortsnamen mit 2 bis 200 Zeichen ein.');
  return lookupLocations('search', { query: text }, `search:${text.toLocaleLowerCase()}`, signal);
}

export async function reverseMapLocation(lat: number, lon: number, signal: AbortSignal): Promise<MapSearchResult | undefined> {
  return (await lookupLocations('reverse', { lat, lon }, `reverse:${lat}:${lon}`, signal))[0];
}

async function lookupLocations(procedure: 'search' | 'reverse', input: object, key: string, signal: AbortSignal): Promise<MapSearchResult[]> {
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  loadCache();
  const generation = cacheGeneration;
  const clearMarker = readClearMarker();
  const cached = cache.get(key);
  if (cached && cached.expires > Date.now()) return cached.results;
  const serverUrl = import.meta.env.VITE_SERVER_URL || 'http://localhost:3000';
  const response = await fetch(`${serverUrl}/trpc/geocoding.${procedure}?input=${encodeURIComponent(JSON.stringify(input))}`, {
    signal, credentials: 'omit',
  });
  if (!response.ok) throw new Error('Die Ortssuche ist momentan nicht verfügbar. Versuche es später erneut.');
  const payload = await response.json();
  if (generation !== cacheGeneration || clearMarker !== readClearMarker()) throw new DOMException('Place lookup was cleared', 'AbortError');
  const raw = payload.result?.data?.json ?? payload.result?.data;
  const results = parsePlaceSearchResults(Array.isArray(raw) ? raw : raw ? [raw] : []);
  if (!payload.result) throw new Error('Die Ortssuche konnte nicht gelesen werden.');
  if (cache.size >= 1000) cache.delete(cache.keys().next().value!);
  cache.set(key, { results, expires: Date.now() + (results.length ? 30 : 7) * 86400_000 });
  try { localStorage.setItem(CACHE_KEY, JSON.stringify([...cache])); } catch { /* In-memory cache remains available. */ }
  return results;
}
