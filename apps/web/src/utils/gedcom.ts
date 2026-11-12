import type { Data, Datum, GenealogyRelation } from "../types/data";
import { normalizeGender, type Gender } from "@gedflow/api/domain/gender";

type GedcomEvent = {
  type: string;
  value?: string;
  date?: string;
  place?: string;
  notes?: string[];
  sources?: string[];
  media?: string[];
};

type ParsedRecord = {
  id: string;
  events: GedcomEvent[];
  notes: string[];
  sources: string[];
  media: string[];
  customTags: Record<string, string[]>;
  rawGedcom: string[];
};

type FamilyLink = { familyId: string; role: "spouse" | "child"; pedigree?: string; adoptionBy?: string; status?: string };
type ParsedPerson = ParsedRecord & { data: Record<string, unknown>; rels: Datum["rels"]; familyLinks: FamilyLink[]; images: Array<{ src: string; name: string }>; genderOverride?: Gender };
type ParsedFamily = ParsedRecord & { spouses: string[]; children: string[] };
type CurrentRecord = { type: "person"; value: ParsedPerson } | { type: "family"; value: ParsedFamily } | null;

const personEventTags = new Set(["BIRT", "DEAT", "BURI", "CHR", "BAPM", "ADOP", "GRAD", "CONF", "EMIG", "IMMI", "NATU", "CENS", "PROB", "WILL", "RESI", "OCCU", "EDUC", "RETI"]);
const familyEventTags = new Set(["MARR", "DIV", "ANUL", "ENGA", "MARB", "MARC", "_MARR"]);

function cleanId(value: string) { return value.replace(/^@|@$/g, ""); }

function addCustomTag(target: ParsedRecord, tag: string, value: string) {
  if (!tag.startsWith("_")) return;
  target.customTags[tag] ||= [];
  target.customTags[tag].push(value);
}

function appendContinuation(current: string, tag: string, value: string) {
  return tag === "CONC" ? `${current}${value}` : `${current}\n${value}`;
}

function parseLine(line: string) {
  const match = line.match(/^(\d+)\s+(?:(@[^\s]+@)\s+)?([^\s]+)(?:\s+(.*))?$/);
  return match ? { level: Number(match[1]), xref: match[2], tag: match[3], value: match[4] || "" } : null;
}

function addReference(target: Pick<ParsedRecord, "sources" | "media">, kind: "sources" | "media", value: string) {
  if (value) target[kind].push(value);
}

function newRecord(id: string): ParsedRecord {
  return { id, events: [], notes: [], sources: [], media: [], customTags: {}, rawGedcom: [] };
}

export function parseGedcom(gedText: string): Data {
  const individuals: Record<string, ParsedPerson> = {};
  const families: Record<string, ParsedFamily> = {};
  let current: CurrentRecord = null;
  let currentEvent: GedcomEvent | null = null;
  let currentNote = "";
  let currentFamilyLink: FamilyLink | null = null;
  let currentPersonImage: { src: string; name: string } | null = null;

  for (const line of gedText.split(/\r?\n/)) {
    const parsed = parseLine(line);
    if (!parsed) continue;

    if (parsed.level === 0) {
      currentEvent = null;
      currentNote = "";
      currentFamilyLink = null;
      currentPersonImage = null;
      if (parsed.xref && parsed.tag === "INDI") {
        const id = cleanId(parsed.xref);
        individuals[id] = { ...newRecord(id), data: {}, rels: { parents: [], spouses: [], children: [] }, familyLinks: [], images: [] };
        current = { type: "person", value: individuals[id] };
      } else if (parsed.xref && parsed.tag === "FAM") {
        const id = cleanId(parsed.xref);
        families[id] = { ...newRecord(id), spouses: [], children: [] };
        current = { type: "family", value: families[id] };
      } else current = null;
    }

    if (!current) continue;
    current.value.rawGedcom.push(line);
    const record = current.value;

    if (current.type === "person") {
      const person = record as ParsedPerson;
      if (parsed.level === 1) currentPersonImage = null;
      if (parsed.level === 1 && !personEventTags.has(parsed.tag)) currentEvent = null;
      if (parsed.level === 1 && parsed.tag !== "FAMC") currentFamilyLink = null;
      if (parsed.level === 1 && parsed.tag === "NAME") person.data.name = parsed.value;
      else if (parsed.level === 1 && parsed.tag === "SEX") person.data.gender = parsed.value;
      else if (parsed.level === 1 && parsed.tag === "_GEDFLOW_GENDER") {
        const gender = normalizeGender(parsed.value);
        if (gender === "NB" || gender === "O") person.genderOverride = gender;
        addCustomTag(person, parsed.tag, parsed.value);
      }
      // FAMS/FAMC point to family records, not directly to people. The family
      // pass below resolves them into chart relationships without leaking the
      // family ID into the person relationship arrays.
      else if (parsed.level === 1 && parsed.tag === "FAMS") {
        currentFamilyLink = { familyId: cleanId(parsed.value), role: "spouse" };
        person.familyLinks.push(currentFamilyLink);
        addCustomTag(person, parsed.tag, parsed.value);
      }
      else if (parsed.level === 1 && parsed.tag === "FAMC") {
        currentFamilyLink = { familyId: cleanId(parsed.value), role: "child" };
        person.familyLinks.push(currentFamilyLink);
        addCustomTag(person, parsed.tag, parsed.value);
      }
      else if (parsed.level === 1 && personEventTags.has(parsed.tag)) {
        currentEvent = { type: parsed.tag, value: parsed.value || undefined };
        person.events.push(currentEvent);
      } else if (parsed.level === 1 && parsed.tag === "NOTE") {
        currentNote = parsed.value;
        person.notes.push(currentNote);
      } else if (parsed.level === 1 && parsed.tag === "SOUR") addReference(person, "sources", parsed.value);
      else if (parsed.level === 1 && parsed.tag === "OBJE") {
        if (parsed.value) addReference(person, "media", parsed.value);
        else currentPersonImage = { src: "", name: "Character portrait" };
      }
      else if (parsed.level >= 2 && currentPersonImage && parsed.tag === "FILE") {
        const src = parsed.value.trim();
        // GEDCOM OBJE records can also contain links to biographies, email
        // addresses, and other media. Only treat actual image URLs as avatars.
        if (/^https?:\/\//i.test(src) && /\.(?:avif|gif|jpe?g|png|svg|webp)(?:[?#].*)?$/i.test(src)) {
          currentPersonImage.src = src;
          person.images.push(currentPersonImage);
          if (!person.data.avatar) person.data.avatar = src;
        }
        currentPersonImage = null;
      }
      else if (parsed.level === 2 && currentEvent && parsed.tag === "DATE") currentEvent.date = parsed.value;
      else if (parsed.level === 2 && currentEvent && parsed.tag === "PLAC") currentEvent.place = parsed.value;
      else if (parsed.level === 2 && currentEvent && parsed.tag === "NOTE") currentEvent.notes = [...(currentEvent.notes || []), parsed.value];
      else if (parsed.level === 2 && currentEvent && parsed.tag === "SOUR") currentEvent.sources = [...(currentEvent.sources || []), parsed.value];
      else if (parsed.level === 2 && currentEvent && parsed.tag === "OBJE") currentEvent.media = [...(currentEvent.media || []), parsed.value];
      else if (parsed.level === 2 && currentFamilyLink && parsed.tag === "PEDI") currentFamilyLink.pedigree = parsed.value;
      else if (parsed.level === 2 && currentFamilyLink && parsed.tag === "ADOP") currentFamilyLink.adoptionBy = parsed.value;
      else if (parsed.level === 2 && currentFamilyLink && parsed.tag === "STAT") currentFamilyLink.status = parsed.value;
      else if (parsed.level === 2 && parsed.tag === "GIVN") person.data.firstName = parsed.value;
      else if (parsed.level === 2 && parsed.tag === "SURN") person.data.lastName = parsed.value;
      else if (parsed.level >= 2 && (parsed.tag === "CONT" || parsed.tag === "CONC") && currentNote) {
        currentNote = appendContinuation(currentNote, parsed.tag, parsed.value);
        person.notes[person.notes.length - 1] = currentNote;
      } else if (parsed.level <= 2) addCustomTag(person, parsed.tag, parsed.value);
    } else {
      const family = record as ParsedFamily;
      if (parsed.level === 1 && !familyEventTags.has(parsed.tag)) currentEvent = null;
      if (parsed.level === 1 && (parsed.tag === "HUSB" || parsed.tag === "WIFE")) family.spouses.push(cleanId(parsed.value));
      else if (parsed.level === 1 && parsed.tag === "CHIL") family.children.push(cleanId(parsed.value));
      else if (parsed.level === 1 && familyEventTags.has(parsed.tag)) {
        currentEvent = { type: parsed.tag, value: parsed.value || undefined };
        family.events.push(currentEvent);
      } else if (parsed.level === 1 && parsed.tag === "NOTE") {
        currentNote = parsed.value;
        family.notes.push(currentNote);
      } else if (parsed.level === 1 && parsed.tag === "SOUR") addReference(family, "sources", parsed.value);
      else if (parsed.level === 1 && parsed.tag === "OBJE") addReference(family, "media", parsed.value);
      else if (parsed.level === 2 && currentEvent && parsed.tag === "DATE") currentEvent.date = parsed.value;
      else if (parsed.level === 2 && currentEvent && parsed.tag === "PLAC") currentEvent.place = parsed.value;
      else if (parsed.level === 2 && currentEvent && parsed.tag === "NOTE") currentEvent.notes = [...(currentEvent.notes || []), parsed.value];
      else if (parsed.level === 2 && currentEvent && parsed.tag === "SOUR") currentEvent.sources = [...(currentEvent.sources || []), parsed.value];
      else if (parsed.level === 2 && currentEvent && parsed.tag === "OBJE") currentEvent.media = [...(currentEvent.media || []), parsed.value];
      else if (parsed.level >= 2 && (parsed.tag === "CONT" || parsed.tag === "CONC") && currentNote) {
        currentNote = appendContinuation(currentNote, parsed.tag, parsed.value);
        family.notes[family.notes.length - 1] = currentNote;
      } else if (parsed.level <= 2) addCustomTag(family, parsed.tag, parsed.value);
    }
  }

  // FAMS/FAMC is authoritative membership information as well. Some GEDCOM
  // writers emit only one side of a family record, so use these links to repair
  // the family before deriving the reciprocal chart relationships.
  for (const person of Object.values(individuals)) {
    for (const link of person.familyLinks) {
      const family = families[link.familyId];
      if (!family) continue;
      const target = link.role === "spouse" ? family.spouses : family.children;
      if (!target.includes(person.id)) target.push(person.id);
    }
  }

  const addUnique = (values: string[], value: string) => {
    if (value && !values.includes(value)) values.push(value);
  };

  for (const family of Object.values(families)) {
    const familyId = `@${family.id}@`;
    const familyEvents = family.events.map((event) => ({ ...event }));
    for (const spouseId of family.spouses) {
      const spouse = individuals[spouseId];
      if (!spouse) continue;
      for (const otherSpouseId of family.spouses) if (otherSpouseId !== spouseId && !spouse.rels.spouses.includes(otherSpouseId)) spouse.rels.spouses.push(otherSpouseId);
      for (const childId of family.children) if (individuals[childId]) addUnique(spouse.rels.children, childId);
    }
    for (const childId of family.children) {
      if (!individuals[childId]) continue;
      for (const spouseId of family.spouses) if (individuals[spouseId]) addUnique(individuals[childId].rels.parents, spouseId);
    }
    for (const spouseId of family.spouses) {
      const spouse = individuals[spouseId];
      if (!spouse) continue;
      spouse.data.relationships = [...((spouse.data.relationships as unknown[]) || []), ...familyEvents.map((event) => ({ ...event, familyId, personIds: family.spouses }))];
    }
  }

  const people = Object.values(individuals);
  const byId = new Map(people.map((person) => [person.id, person]));
  for (const family of Object.values(families)) {
    const familyId = `@${family.id}@`;
    const familyEvents = family.events.map((event) => ({ ...event }));
    const startDate = family.events.find((event) => ["MARR", "ENGA", "MARB", "MARC", "_MARR"].includes(event.type))?.date;
    const endDate = family.events.find((event) => ["DIV", "ANUL"].includes(event.type))?.date;
    const validSpouses = family.spouses.filter((id) => byId.has(id));
    const validChildren = family.children.filter((id) => byId.has(id));
    if (validSpouses.length > 1) {
      for (const spouseId of validSpouses) {
        const spouse = byId.get(spouseId);
        if (!spouse) continue;
        spouse.data.relations = [...((spouse.data.relations as GenealogyRelation[]) || []), {
          type: 'partner', personIds: validSpouses, familyId, events: familyEvents, startDate, endDate, source: 'gedcom'
        }];
      }
    }
    for (const childId of validChildren) {
      const child = byId.get(childId);
      if (!child) continue;
      const link = child.familyLinks.find((candidate) => candidate.familyId === family.id);
      const type = link?.pedigree === 'BIRTH' ? 'birth'
        : link?.pedigree === 'ADOPTED' ? 'adopted'
          : link?.pedigree === 'FOSTER' ? 'foster'
            : link?.pedigree === 'SEALING' ? 'sealing'
              : 'parent-child';
      const relation: GenealogyRelation = {
        type, personIds: [...validSpouses, childId], familyId,
        pedigree: link?.pedigree, adoptionBy: link?.adoptionBy,
        events: familyEvents, source: 'gedcom',
        customData: { familyStatus: link?.status }
      };
      child.data.relations = [...((child.data.relations as GenealogyRelation[]) || []), relation];
      for (const spouseId of validSpouses) {
        const spouse = byId.get(spouseId);
        if (spouse) spouse.data.relations = [...((spouse.data.relations as GenealogyRelation[]) || []), relation];
      }
    }
  }

  return people.map((person): Datum => ({
    id: person.id,
    data: { ...person.data, images: person.images, gender: normalizeGender(person.genderOverride ?? person.data.gender), birthday: person.data.birthday || person.events.find((event) => event.type === "BIRT")?.date || "", gedcomId: `@${person.id}@`, events: person.events, notes: person.notes, sources: person.sources, media: person.media, customTags: person.customTags, rawGedcom: person.rawGedcom },
    rels: person.rels,
  }));
}
