import type { Datum } from "../types/data";
import { getPersonLifeStatus, isPersonDeceased, isPersonLifeStatus, type PersonLifeStatus } from './person-life-status';

export type LocationDraft = { latitude: number | null; longitude: number | null };
export type PersonImage = { id: string; src: string; name: string };
export type PersonNameDraft = { value: string; type: string; original?: string; [key: string]: unknown };
export type PersonEventDraft = { type: string; value?: string; date?: string; place?: string; [key: string]: unknown };
export type ResidenceDraft = { date?: string; place?: string; [key: string]: unknown };
export type PersonLinkDraft = { label: string; url: string; [key: string]: unknown };
export type PersonDraft = {
  personId: string; name: string; gender: Datum["data"]["gender"];
  birthday: string; birthPlace: string; birthLocation: LocationDraft;
  deceased: boolean; deathDate: string; deathPlace: string; deathLocation: LocationDraft;
  lifeStatus?: 'automatic' | PersonLifeStatus;
  automaticDeathRecorded?: boolean;
  notes: string; images: PersonImage[]; primaryImageId: string; avatar: string;
  additionalNames?: PersonNameDraft[];
  additionalEvents?: PersonEventDraft[];
  residences?: ResidenceDraft[];
  links?: PersonLinkDraft[];
};

export function emptyPersonDraft(): PersonDraft {
  return { personId: "new-person", name: "", gender: "U", birthday: "", birthPlace: "",
    birthLocation: { latitude: null, longitude: null }, deceased: false, lifeStatus: 'automatic', automaticDeathRecorded: false, deathDate: "", deathPlace: "",
    deathLocation: { latitude: null, longitude: null }, notes: "", images: [], primaryImageId: "", avatar: "" };
}

export function getPersonEventDraft(person: Datum, type: 'BIRT' | 'DEAT') {
  const event = Array.isArray(person.data.events) ? person.data.events.find((value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object' && 'type' in value && [type, type === 'BIRT' ? 'BIRTH' : 'DEATH'].includes(String(value.type).toUpperCase())) : undefined;
  const prefix = type === 'BIRT' ? 'birth' : 'death';
  const rawLocation = person.data[`${prefix}Location`];
  const legacyLocation = rawLocation && typeof rawLocation === 'object' ? rawLocation as Record<string, unknown> : undefined;
  const eventLocation = event?.location && typeof event.location === 'object' ? event.location as Record<string, unknown> : undefined;
  const hasCoordinates = (value: Record<string, unknown> | undefined) => typeof value?.latitude === 'number' && typeof value.longitude === 'number'
    && Number.isFinite(value.latitude) && Number.isFinite(value.longitude) && Math.abs(value.latitude) <= 90 && Math.abs(value.longitude) <= 180;
  const location = hasCoordinates(legacyLocation) ? legacyLocation : hasCoordinates(eventLocation) ? eventLocation : legacyLocation || eventLocation;
  return {
    date: String(person.data[type === 'BIRT' ? 'birthday' : 'deathDate'] || event?.date || ''),
    place: String(person.data[`${prefix}Place`] || event?.place || ''),
    location: { latitude: typeof location?.latitude === 'number' ? location.latitude : null,
      longitude: typeof location?.longitude === 'number' ? location.longitude : null },
  };
}

export function getPersonLifeStatusDraft(person: Datum): Pick<PersonDraft, 'lifeStatus' | 'deceased' | 'automaticDeathRecorded'> {
  return {
    lifeStatus: isPersonLifeStatus(person.data.lifeStatus) ? person.data.lifeStatus
      : typeof person.data.living === 'boolean' ? getPersonLifeStatus(person) : 'automatic',
    deceased: isPersonDeceased(person),
    automaticDeathRecorded: Array.isArray(person.data.events) && person.data.events.some((event: unknown) =>
      !!event && typeof event === 'object' && 'type' in event && event.type === 'DEAT'),
  };
}

export function getDraftLifeStatus(draft: PersonDraft): PersonLifeStatus {
  return getPersonLifeStatus({ data: {
    lifeStatus: draft.lifeStatus === 'automatic' ? undefined : draft.lifeStatus,
    living: draft.lifeStatus === undefined ? !draft.deceased : undefined,
    birthday: draft.birthday, deathDate: draft.deathDate, deathPlace: draft.deathPlace,
    events: [...(draft.automaticDeathRecorded ? [{ type: 'DEAT' }] : []), ...(draft.additionalEvents || [])],
  } });
}

export function getAdditionalPersonDetails(person: Datum): Pick<PersonDraft, 'additionalNames' | 'additionalEvents' | 'residences' | 'links'> {
  return {
    additionalNames: structuredClone(Array.isArray(person.data.names) ? person.data.names.slice(1) : []),
    additionalEvents: structuredClone(Array.isArray(person.data.events)
      ? person.data.events.filter((event: Record<string, unknown>) => event && typeof event.type === 'string' && !['BIRT', 'DEAT'].includes(event.type)) : []),
    residences: structuredClone(Array.isArray(person.data.residences) ? person.data.residences : []),
    links: (Array.isArray(person.data.links) ? person.data.links : []).flatMap((value: unknown) => {
      if (typeof value === 'string') return [{ label: '', url: value }];
      if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
      const link = value as Record<string, unknown>;
      return [{ ...link, label: typeof link.label === 'string' ? link.label : '', url: typeof link.url === 'string' ? link.url : '' }];
    }),
  };
}

export function safePersonLink(value: string): string | undefined {
  try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) ? url.href : undefined; }
  catch { return undefined; }
}

export function personDraftValidationError(draft: PersonDraft): string | undefined {
  if (draft.lifeStatus !== undefined && draft.lifeStatus !== 'automatic' && !isPersonLifeStatus(draft.lifeStatus)) return 'Choose a valid life status.';
  if ((draft.additionalNames?.length || 0) > 100 || (draft.additionalEvents?.length || 0) > 100 ||
    (draft.residences?.length || 0) > 100 || (draft.links?.length || 0) > 100) return 'Use at most 100 entries per section.';
  if (draft.links?.some(link => link.url.trim() && !safePersonLink(link.url.trim()))) return 'Use a complete http:// or https:// link.';
  if (draft.additionalNames?.some(name => name.value.length > 300)) return 'Names must be at most 300 characters.';
}

/** Apply both editor and creation fields without losing imported event metadata. */
export function applyPersonDraft(person: Datum, draft: PersonDraft): Datum {
  const validationError = personDraftValidationError(draft);
  if (validationError) throw new Error(validationError);
  let events: Record<string, unknown>[] = Array.isArray(person.data.events) ? person.data.events : [];
  for (const [type, date, place, location] of [
    ["BIRT", draft.birthday, draft.birthPlace, draft.birthLocation],
    ["DEAT", draft.deathDate, draft.deathPlace, draft.deathLocation],
  ] as const) {
    if (events.some(event => event?.type === type)) {
      events = events.map(event => event?.type === type ? { ...event, date, place, location } : event);
    } else if (date || place || location.latitude !== null) {
      events = [...events, { type, date, place, location }];
    }
  }
  if (draft.additionalEvents !== undefined) {
    events = [...events.filter(event => event.type === 'BIRT' || event.type === 'DEAT'),
      ...draft.additionalEvents.filter(event => !['BIRT', 'DEAT'].includes(event.type)).map(event => ({ ...event }))];
  }
  // An autosave may have created DEAT while this draft was open. Clearing its
  // fields must not leave that generated empty marker behind. Imported DEAT
  // markers are tracked separately and remain intact, including undated ones.
  if (draft.lifeStatus === 'automatic' && draft.automaticDeathRecorded === false && !draft.deathDate.trim() && !draft.deathPlace.trim()
    && draft.deathLocation.latitude === null && draft.deathLocation.longitude === null) {
    events = events.filter(event => event.type !== 'DEAT');
  }
  const originalNames: PersonNameDraft[] = Array.isArray(person.data.names) ? person.data.names : [];
  const names = [{ ...originalNames[0], value: draft.name, type: originalNames[0]?.type || 'birth' },
    ...(draft.additionalNames ?? originalNames.slice(1)).filter(name => name.value.trim()).map(name => ({ ...name, value: name.value.trim() }))];
  return { ...person, data: { ...person.data, label: draft.name, name: draft.name, names,
    gender: draft.gender, birthday: draft.birthday, birthPlace: draft.birthPlace, birthLocation: draft.birthLocation,
    lifeStatus: draft.lifeStatus === 'automatic' ? undefined : draft.lifeStatus,
    living: draft.lifeStatus === undefined ? !draft.deceased : draft.lifeStatus === 'living' ? true : draft.lifeStatus === 'deceased' ? false : undefined,
    deathDate: draft.deathDate, deathPlace: draft.deathPlace, deathLocation: draft.deathLocation,
    events, ...(draft.residences === undefined ? {} : { residences: draft.residences.map(residence => ({ ...residence })) }),
    ...(draft.links === undefined ? {} : { links: draft.links.filter(link => link.url.trim()).map(link => ({ ...link, url: link.url.trim() })) }),
    notes: draft.notes ? [draft.notes] : [], images: draft.images,
    avatar: draft.images.find(image => image.id === draft.primaryImageId)?.src || "" } };
}
