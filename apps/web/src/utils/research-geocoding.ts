import type { Data } from '../types/data';
import { getPersonEventDraft } from './person-draft';
import type { MapSearchResult } from './research-place-search';
import { collectResearchPlaces, type ResearchPlace } from './research-geography';

const placeKey = (place: string) => place.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
export type MissingPlaceReference = { id: string; personId: string; kind: ResearchPlace['kind']; title: string; date: string };

/** Show exactly the records still missing coordinates, including partial/unknown dates. */
export function getMissingPlaceReferences(data: Data, place: string): MissingPlaceReference[] {
  return collectResearchPlaces(data, { notes: [], media: [] }).filter(point => !point.coordinates && placeKey(point.place) === placeKey(place))
    .flatMap(point => point.personIds.map(personId => ({ id: point.id, personId, kind: point.kind, title: point.title, date: point.date })));
}
const validLocation = (value: unknown) => {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  const lat = record.latitude ?? record.lat, lon = record.longitude ?? record.lon ?? record.lng;
  return typeof lat === 'number' && typeof lon === 'number' && Number.isFinite(lat) && Number.isFinite(lon)
    && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
};

const normalizedWords = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase().replace(/ß/g, 'ss').match(/[\p{L}\p{N}]+/gu) || [];
const regionWords = new Set(['raj', 'rajon', 'oblast', 'region', 'kreis', 'landkreis', 'gemeinde', 'siedlungsgemeinde', 'der', 'die', 'das', 'und', 'bei', 'von']);

/** A transparent suggestion, never a confidence percentage or an automatic selection. */
export function rankVitalPlaceResults(place: string, results: MapSearchResult[]): Array<MapSearchResult & { recommended: boolean; reason: string }> {
  const primaryWords = new Set(place.split('|').flatMap(alias => normalizedWords(alias.split(',')[0] || '')));
  const terms = new Map<string, string>();
  for (const word of place.match(/[\p{L}\p{N}]+/gu) || []) {
    const key = normalizedWords(word)[0]!;
    if (key.length >= 3 && !regionWords.has(key)) terms.set(key, word);
  }
  const ranked = results.map((result, index) => {
    const labelWords = new Set(normalizedWords([result.label, ...(result.names || [])].join(' ')));
    const matches = [...terms].filter(([key]) => labelWords.has(key));
    return { result, index, matches, score: matches.reduce((score, [key]) => score + (primaryWords.has(key) ? 8 : 2), 0) };
  }).sort((a, b) => b.score - a.score || a.index - b.index);
  const uniqueBest = ranked.length === 1 || (ranked[0]?.score || 0) > (ranked[1]?.score || 0);
  return ranked.map(({ result, matches }, index) => ({ ...result, recommended: index === 0,
    reason: index === 0 ? uniqueBest && matches.length ? `Passende Ortsangaben: ${matches.map(([, text]) => text).join(', ')}.`
      : 'Bei gleicher Übereinstimmung entscheidet die Reihenfolge des Suchdiensts; bitte die Ortsangaben prüfen.' : '',
  }));
}

export function missingVitalPlaces(data: Data): string[] {
  const places = new Map<string, string>();
  for (const person of data) for (const type of ['BIRT', 'DEAT'] as const) {
    const event = getPersonEventDraft(person, type);
    const place = event.place.trim();
    if (place && !validLocation(event.location)) places.set(placeKey(place), place);
  }
  return [...places.values()];
}

const countryCodes: Record<string, string> = {
  UA: 'Ukraine', UKR: 'Ukraine', DE: 'Deutschland', DEU: 'Deutschland', D: 'Deutschland',
  PL: 'Polen', POL: 'Polen', BR: 'Brasilien', BRA: 'Brasilien', US: 'USA', USA: 'USA',
  RU: 'Russland', RUS: 'Russland', BY: 'Belarus', BLR: 'Belarus', AT: 'Österreich', AUT: 'Österreich',
  CH: 'Schweiz', CHE: 'Schweiz', FR: 'Frankreich', FRA: 'Frankreich', CA: 'Kanada', CAN: 'Kanada',
  CZ: 'Tschechien', CZE: 'Tschechien', RO: 'Rumänien', ROU: 'Rumänien', MD: 'Moldau', MDA: 'Moldau',
};
const countryNames = new Map(Object.values(countryCodes).map(country => [country.toLocaleLowerCase(), country]));
for (const [name, country] of Object.entries({ germany: 'Deutschland', poland: 'Polen', brazil: 'Brasilien', brasil: 'Brasilien', russia: 'Russland', 'united states': 'USA', canada: 'Kanada', austria: 'Österreich', switzerland: 'Schweiz' })) countryNames.set(name, country);
// ISO UA-51 = Odeska oblast: https://assets.publishing.service.gov.uk/media/68f0de991c9076042263ef60/Ukraine_Toponymic_Factfile.pdf
const subdivisionNames: Record<string, string[]> = { 'UA-51': ['Odessa', 'Ukraine'] };

/** Prefer the modern alias; search historical names within its current country. */
export function vitalPlaceQueries(place: string): string[] {
  const aliases = place.split('|').reverse().map(alias => {
    const parts = alias.replace(/[()]/g, ',').replace(/\b(?:Rajon|Oblast|Landkreis|Kreis)\s+/gi, '')
      .split(',').map(part => part.trim().replace(/\s+/g, ' ')).filter(Boolean);
    if (parts.length > 1) {
      const code = parts.at(-1)!.toUpperCase();
      if (subdivisionNames[code]) parts.splice(-1, 1, ...subdivisionNames[code]!);
      else if (countryCodes[code]) parts[parts.length - 1] = countryCodes[code]!;
    }
    return parts;
  }).filter(parts => parts.length);
  const modernCountry = countryNames.get(aliases[0]?.at(-1)?.toLocaleLowerCase() || '');
  const queries = new Set<string>();
  const add = (parts: string[]) => { const query = parts.join(', '); if (query.length >= 2 && query.length <= 200) queries.add(query); };
  for (const [index, originalParts] of aliases.entries()) {
    const parts = [...originalParts];
    if (index > 0 && modernCountry) {
      if (countryNames.has(parts.at(-1)!.toLocaleLowerCase())) parts[parts.length - 1] = modernCountry;
      else parts.push(modernCountry);
    }
    add(parts);
    if (parts.length > 3) add([parts[0]!, ...parts.slice(-2)]);
    if (parts.length > 2) add([parts[0]!, parts.at(-1)!]);
    if (queries.size >= 12) break;
  }
  return [...queries].slice(0, 12);
}

/** Apply only to still-matching missing fields in the latest tree, never a stale snapshot. */
export function applyVitalPlaceCoordinates(data: Data, place: string, result: { lat: number; lon: number }): Data {
  const location = { latitude: result.lat, longitude: result.lon };
  if (!validLocation(location)) throw new Error('Ungültige Ortskoordinaten.');
  const fillMatchingPlace = (entry: Record<string, unknown>) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || typeof entry.place !== 'string'
      || placeKey(entry.place) !== placeKey(place) || validLocation(entry.location as typeof location | undefined)
      || validLocation(entry)) return entry;
    return { ...entry, location: { ...(entry.location && typeof entry.location === 'object' ? entry.location : {}), ...location } };
  };
  return data.map(person => {
    let updated = person;
    for (const type of ['BIRT', 'DEAT'] as const) {
      const event = getPersonEventDraft(updated, type);
      const prefix = type === 'BIRT' ? 'birth' : 'death';
      const recordedEvent: Record<string, unknown> | undefined = Array.isArray(updated.data.events) ? updated.data.events.find((entry: Record<string, unknown>) =>
        entry && [type, type === 'BIRT' ? 'BIRTH' : 'DEATH'].includes(String(entry.type).toUpperCase())) : undefined;
      if (placeKey(event.place) !== placeKey(place) || validLocation(event.location)
        || validLocation(updated.data[`${prefix}Location`]) || validLocation(recordedEvent) || validLocation(recordedEvent?.location)) continue;
      const events = Array.isArray(updated.data.events) ? updated.data.events.map((entry: Record<string, unknown>) => {
        if (!entry || ![type, type === 'BIRT' ? 'BIRTH' : 'DEATH'].includes(String(entry.type).toUpperCase())
          || (typeof entry.place === 'string' && entry.place.trim() && placeKey(entry.place) !== placeKey(place))
          || validLocation(entry.location) || validLocation(entry)) return entry;
        return { ...entry, location: { ...(entry.location as object || {}), ...location } };
      }) : undefined;
      const previousLocation = updated.data[`${prefix}Location`];
      updated = { ...updated, data: { ...updated.data,
        [`${prefix}Location`]: { ...(previousLocation && typeof previousLocation === 'object' ? previousLocation : {}), ...location },
        ...(events ? { events } : {}) } };
    }
    for (const field of ['residences', 'events'] as const) {
      const entries = updated.data[field];
      if (!Array.isArray(entries)) continue;
      const next = entries.map(fillMatchingPlace);
      if (next.some((entry, index) => entry !== entries[index])) updated = { ...updated, data: { ...updated.data, [field]: next } };
    }
    return updated;
  });
}
