import { vitalPlaceQueries } from './research-geocoding';
import { searchMapLocations, type MapSearchResult } from './research-place-search';

/** Use the same bounded, cached provider lookup for automatic and edited searches. */
export async function searchGenealogyPlace(place: string, signal: AbortSignal, lookup: typeof searchMapLocations = searchMapLocations): Promise<{ results: MapSearchResult[]; query: string; requiresReview: boolean }> {
  const queries = vitalPlaceQueries(place);
  for (const query of queries) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    const results = await lookup(query, signal);
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    if (results.length) return {
      results: [...new Map(results.map(result => [`${result.lat}:${result.lon}`, result])).values()],
      query,
      requiresReview: place.includes('|') || query !== queries[0],
    };
  }
  return { results: [], query: queries[0] || '', requiresReview: true };
}
