import type { Datum } from "../types/data";

export type LocationDraft = { latitude: number | null; longitude: number | null };
export type PersonImage = { id: string; src: string; name: string };
export type PersonDraft = {
  personId: string; name: string; gender: Datum["data"]["gender"];
  birthday: string; birthPlace: string; birthLocation: LocationDraft;
  deceased: boolean; deathDate: string; deathPlace: string; deathLocation: LocationDraft;
  notes: string; images: PersonImage[]; primaryImageId: string; avatar: string;
};

export function emptyPersonDraft(): PersonDraft {
  return { personId: "new-person", name: "", gender: "U", birthday: "", birthPlace: "",
    birthLocation: { latitude: null, longitude: null }, deceased: false, deathDate: "", deathPlace: "",
    deathLocation: { latitude: null, longitude: null }, notes: "", images: [], primaryImageId: "", avatar: "" };
}

/** Apply both editor and creation fields without losing imported event metadata. */
export function applyPersonDraft(person: Datum, draft: PersonDraft): Datum {
  // Keep the primary canonical name in sync while retaining alternate names
  // and imported source spelling. Canonical exports prefer this array.
  const names = Array.isArray(person.data.names) && person.data.names.length
    ? person.data.names.map((name: Record<string, unknown>, index: number) => index === 0 ? { ...name, value: draft.name } : name)
    : [{ value: draft.name, type: "birth" }];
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
  return { ...person, data: { ...person.data, label: draft.name, name: draft.name, names,
    gender: draft.gender, birthday: draft.birthday, birthPlace: draft.birthPlace, birthLocation: draft.birthLocation,
    living: !draft.deceased, deathDate: draft.deathDate, deathPlace: draft.deathPlace, deathLocation: draft.deathLocation,
    events, notes: draft.notes ? [draft.notes] : [], images: draft.images,
    avatar: draft.images.find(image => image.id === draft.primaryImageId)?.src || "" } };
}
