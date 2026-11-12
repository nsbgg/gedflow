import type { Data, Datum } from "../types/data";
import { getDisplayName } from "./chart-data";
import { normalizeGender } from "@gedflow/api/domain/gender";

type EventRecord = { type?: string; date?: string; place?: string; notes?: string[]; sources?: string[]; media?: string[] };

function clean(value: unknown) {
  return String(value || "").replace(/[\r\n]/g, " ").trim();
}

function addEvent(lines: string[], event: EventRecord) {
  if (!event.type) return;
  lines.push(`1 ${clean(event.type)}`);
  if (event.date) lines.push(`2 DATE ${clean(event.date)}`);
  if (event.place) lines.push(`2 PLAC ${clean(event.place)}`);
  for (const note of event.notes || []) lines.push(`2 NOTE ${clean(note)}`);
  for (const source of event.sources || []) lines.push(`2 SOUR ${clean(source)}`);
  for (const media of event.media || []) lines.push(`2 OBJE ${clean(media)}`);
}

function addNotes(lines: string[], notes: unknown) {
  const values = Array.isArray(notes) ? notes : notes ? [notes] : [];
  for (const note of values) lines.push(`1 NOTE ${clean(note)}`);
}

function addPersonMedia(lines: string[], person: Datum) {
  for (const media of Array.isArray(person.data.media) ? person.data.media : []) lines.push(`1 OBJE ${clean(media)}`);
  for (const image of Array.isArray(person.data.images) ? person.data.images : []) {
    if (image && typeof image === "object" && typeof (image as { src?: unknown }).src === "string") {
      lines.push("1 OBJE");
      lines.push(`2 FILE ${clean((image as { src: string }).src)}`);
    }
  }
}

export function createGedcom(data: Data) {
  const idFor = new Map(data.map((person, index) => [person.id, `@I${index + 1}@`]))
  const lines = ["0 HEAD", "1 SOUR GEDFLOW", "1 GEDC", "2 VERS 5.5.1", "1 CHAR UTF-8"];

  for (const person of data) {
    const id = idFor.get(person.id);
    if (!id) continue;
    lines.push(`0 ${id} INDI`);
    lines.push(`1 NAME ${clean(getDisplayName(person))}`);
    const gender = normalizeGender(person.data.gender);
    // Keep SEX within GEDCOM 5.5.1's defined values; preserve GedFlow identities separately.
    lines.push(`1 SEX ${gender === "M" || gender === "F" ? gender : "U"}`);
    if (gender === "NB" || gender === "O") lines.push(`1 _GEDFLOW_GENDER ${gender}`);
    const events = Array.isArray(person.data.events) ? person.data.events : [];
    for (const event of events) if (event && typeof event === "object") addEvent(lines, event as EventRecord);
    addNotes(lines, person.data.notes);
    for (const source of Array.isArray(person.data.sources) ? person.data.sources : []) lines.push(`1 SOUR ${clean(source)}`);
    addPersonMedia(lines, person);
  }

  const families = new Map<string, { spouses: string[]; children: string[] }>();
  const addFamily = (spouses: string[], children: string[]) => {
    const normalizedSpouses = [...new Set(spouses)].filter((id) => idFor.has(id));
    const normalizedChildren = [...new Set(children)].filter((id) => idFor.has(id));
    if (normalizedSpouses.length === 0 || normalizedChildren.length === 0 && normalizedSpouses.length < 2) return;
    const key = `${normalizedSpouses.slice().sort().join(",")}|${normalizedChildren.slice().sort().join(",")}`;
    families.set(key, { spouses: normalizedSpouses, children: normalizedChildren });
  };
  for (const person of data) {
    const spouseIds = (person.rels.spouses || []).filter((id) => idFor.has(id));
    for (const spouseId of spouseIds) {
      const spouse = data.find((candidate) => candidate.id === spouseId);
      addFamily([person.id, spouseId], [...(person.rels.children || []), ...(spouse?.rels.children || [])]);
    }
    if ((person.rels.parents || []).length > 0) addFamily(person.rels.parents, [person.id]);
  }
  let familyIndex = 1;
  for (const family of families.values()) {
    const familyId = `@F${familyIndex++}@`;
    lines.push(`0 ${familyId} FAM`);
    if (family.spouses[0]) lines.push(`1 HUSB ${idFor.get(family.spouses[0])}`);
    if (family.spouses[1]) lines.push(`1 WIFE ${idFor.get(family.spouses[1])}`);
    for (const child of family.children) lines.push(`1 CHIL ${idFor.get(child)}`);
  }
  lines.push("0 TRLR", "");
  return lines.join("\r\n");
}
