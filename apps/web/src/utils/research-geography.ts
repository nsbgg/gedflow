import type { ResearchData } from '@gedflow/api/domain/research';
import type { Data } from '../types/data';
import { getPersonEventDraft } from './person-draft';

export type ResearchPlace = {
  id: string;
  kind: 'birth' | 'death' | 'residence' | 'event' | 'image';
  title: string;
  place: string;
  date: string;
  year?: number;
  approximate: boolean;
  personIds: string[];
  coordinates?: [number, number];
};

type ResearchDate = { year: number; month: number; day: number; approximate: boolean };

/** Unknown month/day use zero only for stable sorting, never as asserted calendar dates. */
function parseResearchDate(value: unknown): ResearchDate | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim().toUpperCase();
  const approximate = /^(ABT|ABOUT|CAL|EST|BEF|AFT|BEFORE|AFTER)\b/.test(text);
  const qualified = text.replace(/^(ABT|ABOUT|CAL|EST|BEF|AFT|BEFORE|AFTER)\s+/, '');
  let match = /^(\d{1,4})$/.exec(qualified);
  if (match) return Number(match[1]) > 0 ? { year: Number(match[1]), month: 0, day: 0, approximate } : undefined;
  match = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(qualified);
  if (match) {
    const year = Number(match[1]), month = Number(match[2]), day = Number(match[3] || 1);
    const date = new Date(0); date.setUTCFullYear(year, month - 1, day);
    return year > 0 && date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
      ? { year, month, day: match[3] ? day : 0, approximate } : undefined;
  }
  match = /^(?:(\d{1,2})\s+)?(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\s+(\d{1,4})$/.exec(qualified);
  if (match) {
    const year = Number(match[3]), month = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'].indexOf(match[2]!);
    const day = Number(match[1] || 1), date = new Date(0); date.setUTCFullYear(year, month, day);
    return year > 0 && date.getUTCFullYear() === year && date.getUTCMonth() === month && date.getUTCDate() === day
      ? { year, month: month + 1, day: match[1] ? day : 0, approximate } : undefined;
  }
  match = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(qualified);
  if (match) {
    const parsed = parseResearchDate(`${match[3]}-${match[2]!.padStart(2, '0')}-${match[1]!.padStart(2, '0')}`);
    return parsed ? { ...parsed, approximate } : undefined;
  }
  return undefined;
}

/** A year for chronological exploration; qualifiers remain visible in the original date. */
export function researchYear(value: unknown): number | undefined {
  return parseResearchDate(value)?.year;
}

function coordinates(value: unknown): [number, number] | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const location = value as Record<string, unknown>;
  const lat = location.latitude ?? location.lat, lon = location.longitude ?? location.lon ?? location.lng;
  return typeof lat === 'number' && typeof lon === 'number' && Number.isFinite(lat) && Number.isFinite(lon)
    && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180 ? [lat, lon] : undefined;
}

export function collectResearchPlaces(data: Data, research: ResearchData): ResearchPlace[] {
  const points: ResearchPlace[] = [];
  const dateOrders = new Map<ResearchPlace, number>();
  const addPoint = (value: Omit<ResearchPlace, 'year' | 'approximate'>) => {
    const parsed = parseResearchDate(value.date);
    const point = { ...value, year: parsed?.year, approximate: parsed?.approximate ?? /^(ABT|ABOUT|CAL|EST|BEF|AFT|BEFORE|AFTER)\b/i.test(value.date.trim()) };
    dateOrders.set(point, parsed ? parsed.year * 10000 + parsed.month * 100 + parsed.day : Infinity);
    points.push(point);
  };
  for (const person of data) {
    const add = (kind: ResearchPlace['kind'], key: string, value: Record<string, unknown>, title: string) => {
      const place = typeof value.place === 'string' ? value.place : '';
      const position = coordinates(value.location) || coordinates(value);
      const date = typeof value.date === 'string' ? value.date : '';
      if (!place && !position && !date) return;
      addPoint({ id: `${person.id}:${key}`, kind, title, place: place || 'Place not recorded', date, personIds: [person.id], coordinates: position });
    };
    add('birth', 'birth', getPersonEventDraft(person, 'BIRT'), 'Birth');
    add('death', 'death', getPersonEventDraft(person, 'DEAT'), 'Death');
    const residences: Record<string, unknown>[] = Array.isArray(person.data.residences) ? person.data.residences.filter(isRecord) : [];
    residences.forEach((value, index) => add('residence', `residence:${index}`, value, 'Residence'));
    if (Array.isArray(person.data.events)) person.data.events.filter(isRecord).forEach((value: Record<string, unknown>, index: number) => {
      const type = String(value.type || '').toUpperCase();
      if (['BIRT', 'BIRTH', 'DEAT', 'DEATH'].includes(type)) return;
      if (type === 'RESI' && residences.some(residence => residence.place === value.place && residence.date === value.date)) return;
      add(type === 'RESI' ? 'residence' : 'event', `event:${index}`, value, type === 'RESI' ? 'Residence' : type || 'Event');
    });
  }
  for (const media of research.media) {
    if (!media.place && !media.date) continue;
    addPoint({ id: `media:${media.id}`, kind: 'image', title: media.title, place: media.place?.name || 'Place not recorded', date: media.date || '', personIds: media.personIds,
      coordinates: coordinates(media.place) });
  }
  return points.sort((a, b) => dateOrders.get(a)! - dateOrders.get(b)! || a.id.localeCompare(b.id));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function researchYearRange(points: ResearchPlace[]): { min: number; max: number } | undefined {
  let min = Infinity, max = -Infinity;
  for (const point of points) if (point.year !== undefined) { min = Math.min(min, point.year); max = Math.max(max, point.year); }
  return min === Infinity ? undefined : { min, max };
}

/** Undated records cannot be assigned to a year and are excluded from a dated view. */
export function filterResearchPlacesByYear(points: ResearchPlace[], year: number): ResearchPlace[] {
  return points.filter(point => point.year !== undefined && point.year <= year);
}
