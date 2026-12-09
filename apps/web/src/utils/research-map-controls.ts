import { getPersonLifeStatus } from '@gedflow/api/domain/person-life-status';
import type { Data } from '../types/data';
import type { ResearchPlace } from './research-geography';

export type ResearchMapFilters = {
  query: string;
  personId: string;
  lifeStatus: 'all' | 'living' | 'deceased' | 'unknown';
  kinds: ResearchPlace['kind'][];
};

function searchText(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase().trim();
}

/** A filtered photograph must not expose people excluded by the current filters. */
export function filterMapPlaces(points: ResearchPlace[], data: Data, filters: ResearchMapFilters, now = new Date()): ResearchPlace[] {
  const people = new Map(data.map(person => [person.id, person]));
  const query = searchText(filters.query);
  const identityFilter = Boolean(filters.personId) || filters.lifeStatus !== 'all';
  return points.flatMap(point => {
    if (!filters.kinds.includes(point.kind) || (query && !searchText(point.place).includes(query))) return [];
    const personIds = point.personIds.filter(id => {
      const person = people.get(id);
      return person && (!filters.personId || filters.personId === id)
        && (filters.lifeStatus === 'all' || getPersonLifeStatus(person, now) === filters.lifeStatus);
    });
    if (identityFilter && !personIds.length) return [];
    return [{ ...point, personIds }];
  });
}

export type MapJourney = { personId: string; points: ResearchPlace[]; chronological: boolean };

export function journeyHighlightStyle(personId: string, highlighted: string | readonly string[], strength: 'strong' | 'soft' = 'strong') {
  const ids = typeof highlighted === 'string' ? highlighted ? [highlighted] : [] : highlighted;
  const selected = ids.includes(personId);
  const muted = ids.length > 0 && !selected;
  return { weight: selected ? strength === 'soft' ? 4 : 5 : 2, opacity: muted ? strength === 'soft' ? .35 : .16 : 1, haloOpacity: muted ? strength === 'soft' ? .25 : .12 : .9 };
}

/** Shared homes must expose every visible resident instead of hiding lower pins. */
export function groupMapLocations(points: ResearchPlace[]): Array<{ coordinates: [number, number]; points: ResearchPlace[] }> {
  const locations = new Map<string, { coordinates: [number, number]; points: ResearchPlace[] }>();
  for (const point of points) {
    if (!point.coordinates) continue;
    const key = `${point.coordinates[0]},${point.coordinates[1]}`;
    const location = locations.get(key) || { coordinates: point.coordinates, points: [] };
    location.points.push(point);
    locations.set(key, location);
  }
  return [...locations.values()];
}

/** Input is in recorded date order; undated/approximate stops are visibly uncertain. */
export function buildMapJourneys(points: ResearchPlace[]): MapJourney[] {
  const journeys = new Map<string, MapJourney>();
  for (const point of points) {
    if (!point.coordinates) continue;
    for (const personId of point.personIds) {
      const journey = journeys.get(personId) || { personId, points: [], chronological: true };
      journey.chronological &&= point.year !== undefined && !point.approximate;
      const previous = journey.points.at(-1)?.coordinates;
      if (!previous || previous[0] !== point.coordinates[0] || previous[1] !== point.coordinates[1]) journey.points.push(point);
      journeys.set(personId, journey);
    }
  }
  return [...journeys.values()].filter(journey => journey.points.length > 1);
}

export const MAP_CONSENT_KEY = 'gedflow-map-consent';
export type MapConsent = 'allowed' | 'denied' | 'unset';

export function readMapConsent(storage?: Pick<Storage, 'getItem'>): MapConsent {
  try {
    const target = storage ?? (typeof localStorage === 'undefined' ? undefined : localStorage);
    const value = target?.getItem(MAP_CONSENT_KEY);
    return value === 'allowed' || value === 'denied' ? value : 'unset';
  } catch { return 'unset'; }
}

/** Saving only the display choice stores no person or location information. */
export function saveMapConsent(choice: Exclude<MapConsent, 'unset'>, storage?: Pick<Storage, 'setItem'>): void {
  try {
    const target = storage ?? (typeof localStorage === 'undefined' ? undefined : localStorage);
    target?.setItem(MAP_CONSENT_KEY, choice);
  } catch { /* The current view still applies the user's choice if storage is blocked. */ }
}
