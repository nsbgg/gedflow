import type { Data, Datum, GenealogyRelation } from "../types/data";
import { normalizeGender, type Gender } from "@gedflow/api/domain/gender";
import { fromCanonicalGenealogyTree, toCanonicalGenealogyTree, type CanonicalRelationship } from '../domain/genealogy-model';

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

const personEventTags = new Set(["BIRT", "DEAT", "BURI", "CHR", "BAPM", "ADOP", "GRAD", "CONF", "EMIG", "IMMI", "NATU", "CENS", "PROB", "WILL", "RESI", "OCCU", "EDUC", "RETI", "EVEN", "FACT", "RELI", "DSCR", "NATI", "CAST", "TITL", "CREM", "BARM", "BASM", "ORDN", "FCOM", "BLES", "CHRA"]);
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
  const match = line.match(/^(\d+)\s+(?:(@[^\s]+@)\s+)?([^\s]+)(?:[ \t](.*))?$/);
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
  let currentNote: { values: string[]; index: number; level: number } | null = null;
  let currentFamilyLink: FamilyLink | null = null;
  let currentPersonImage: { src: string; name: string } | null = null;
  let inHeader = false;
  let hasRelationshipExtension = false;
  const exportedRelationships: CanonicalRelationship[] = [];

  for (const line of gedText.split(/\r?\n/)) {
    const parsed = parseLine(line);
    if (!parsed) continue;

    if (parsed.level === 0) {
      inHeader = parsed.tag === 'HEAD';
      currentEvent = null;
      currentNote = null;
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

    if (inHeader && parsed.level === 1 && parsed.tag === '_GEDFLOW_RELATIONSHIPS') hasRelationshipExtension = parsed.value === '1';
    if (inHeader && parsed.level === 1 && parsed.tag === '_GEDFLOW_RELATIONSHIP') {
      let relation: CanonicalRelationship;
      try { relation = JSON.parse(parsed.value); } catch { throw new Error('Invalid GedFlow relationship data in GEDCOM.'); }
      if (!relation || typeof relation.id !== 'string' || !relation.id || !['partner', 'parent_child', 'guardian', 'other'].includes(relation.type)
        || !Array.isArray(relation.personIds) || !Array.isArray(relation.childIds) || ![...relation.personIds, ...relation.childIds].every(id => typeof id === 'string')
        || !Array.isArray(relation.events) || relation.subtype !== undefined && typeof relation.subtype !== 'string'
        || relation.startDate !== undefined && typeof relation.startDate !== 'string' || relation.endDate !== undefined && typeof relation.endDate !== 'string') {
        throw new Error('Invalid GedFlow relationship data in GEDCOM.');
      }
      exportedRelationships.push({ ...relation, source: ['gedcom', 'json', 'inferred', 'user'].includes(relation.source) ? relation.source : 'json' });
    }

    if (!current) continue;
    current.value.rawGedcom.push(line);
    const record = current.value;
    if (currentNote && parsed.level <= currentNote.level) currentNote = null;
    if (currentNote && parsed.level === currentNote.level + 1 && (parsed.tag === 'CONT' || parsed.tag === 'CONC')) {
      currentNote.values[currentNote.index] = appendContinuation(currentNote.values[currentNote.index]!, parsed.tag, parsed.value);
      continue;
    }

    if (current.type === "person") {
      const person = record as ParsedPerson;
      if (parsed.level === 1) currentPersonImage = null;
      if (parsed.level === 1 && !personEventTags.has(parsed.tag)) currentEvent = null;
      if (parsed.level === 1 && parsed.tag !== "FAMC") currentFamilyLink = null;
      if (parsed.level === 1 && parsed.tag === "NAME") {
        if (!Array.isArray(person.data.names)) person.data.names = [];
        (person.data.names as Array<Record<string, unknown>>).push({ value: parsed.value, type: 'birth', original: parsed.value });
        person.data.name ||= parsed.value;
      }
      else if (parsed.level === 2 && parsed.tag === 'TYPE' && !currentEvent && Array.isArray(person.data.names)) {
        const name = person.data.names.at(-1);
        if (name) name.type = parsed.value;
      }
      else if (parsed.level === 1 && parsed.tag === "SEX") person.data.gender = parsed.value;
      else if (parsed.level === 1 && parsed.tag === "_GEDFLOW_GENDER") {
        const gender = normalizeGender(parsed.value);
        if (gender === "NB" || gender === "O") person.genderOverride = gender;
        addCustomTag(person, parsed.tag, parsed.value);
      }
      else if (parsed.level === 1 && parsed.tag === '_GEDFLOW_LIFE_STATUS') {
        if (!['living', 'unknown', 'deceased'].includes(parsed.value)) throw new Error('Invalid GEDCOM life status.');
        person.data.lifeStatus = parsed.value;
        if (parsed.value === 'unknown') delete person.data.living;
        else person.data.living = parsed.value === 'living';
      }
      else if (parsed.level === 1 && parsed.tag === '_GEDFLOW_LIVING') {
        if (!['Y', 'N'].includes(parsed.value)) throw new Error('Invalid GEDCOM living status.');
        if (!person.data.lifeStatus) person.data.living = parsed.value === 'Y';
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
        if (parsed.tag === 'RESI') person.data.residences = [...(Array.isArray(person.data.residences) ? person.data.residences : []), currentEvent];
        else person.events.push(currentEvent);
      } else if (parsed.level === 1 && parsed.tag === 'WWW') {
        const links = Array.isArray(person.data.links) ? person.data.links : [];
        if (!links.some(link => link?.url === parsed.value)) person.data.links = [...links, { label: '', url: parsed.value }];
      } else if (parsed.level === 1 && parsed.tag === '_GEDFLOW_LINK') {
        try {
          const link = JSON.parse(parsed.value);
          if (link && typeof link.url === 'string' && typeof link.label === 'string') person.data.links = [...(Array.isArray(person.data.links) ? person.data.links : []).filter(item => item?.url !== link.url), link];
        } catch { addCustomTag(person, parsed.tag, parsed.value); }
      } else if (parsed.level === 1 && parsed.tag === "NOTE") {
        person.notes.push(parsed.value);
        currentNote = { values: person.notes, index: person.notes.length - 1, level: 1 };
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
      else if (parsed.level === 2 && currentEvent && parsed.tag === "NOTE") {
        currentEvent.notes ||= [];
        currentEvent.notes.push(parsed.value);
        currentNote = { values: currentEvent.notes, index: currentEvent.notes.length - 1, level: 2 };
      }
      else if (parsed.level === 2 && currentEvent && parsed.tag === "SOUR") currentEvent.sources = [...(currentEvent.sources || []), parsed.value];
      else if (parsed.level === 2 && currentEvent && parsed.tag === "OBJE") currentEvent.media = [...(currentEvent.media || []), parsed.value];
      else if (parsed.level === 2 && currentFamilyLink && parsed.tag === "PEDI") currentFamilyLink.pedigree = parsed.value;
      else if (parsed.level === 2 && currentFamilyLink && parsed.tag === "ADOP") currentFamilyLink.adoptionBy = parsed.value;
      else if (parsed.level === 2 && currentFamilyLink && parsed.tag === "STAT") currentFamilyLink.status = parsed.value;
      else if (parsed.level === 2 && parsed.tag === "GIVN") person.data.firstName = parsed.value;
      else if (parsed.level === 2 && parsed.tag === "SURN") person.data.lastName = parsed.value;
      else if (parsed.level <= 2) addCustomTag(person, parsed.tag, parsed.value);
    } else {
      const family = record as ParsedFamily;
      if (parsed.level === 1 && !familyEventTags.has(parsed.tag)) currentEvent = null;
      if (parsed.level === 1 && (parsed.tag === "HUSB" || parsed.tag === "WIFE")) family.spouses.push(cleanId(parsed.value));
      else if (parsed.level === 1 && parsed.tag === "CHIL") family.children.push(cleanId(parsed.value));
      else if (parsed.level === 1 && familyEventTags.has(parsed.tag)) {
        currentEvent = { type: parsed.tag, value: parsed.value || undefined };
        family.events.push(currentEvent);
      } else if (parsed.level === 1 && parsed.tag === "NOTE") {
        family.notes.push(parsed.value);
        currentNote = { values: family.notes, index: family.notes.length - 1, level: 1 };
      } else if (parsed.level === 1 && parsed.tag === "SOUR") addReference(family, "sources", parsed.value);
      else if (parsed.level === 1 && parsed.tag === "OBJE") addReference(family, "media", parsed.value);
      else if (parsed.level === 2 && currentEvent && parsed.tag === "DATE") currentEvent.date = parsed.value;
      else if (parsed.level === 2 && currentEvent && parsed.tag === "PLAC") currentEvent.place = parsed.value;
      else if (parsed.level === 2 && currentEvent && parsed.tag === "NOTE") {
        currentEvent.notes ||= [];
        currentEvent.notes.push(parsed.value);
        currentNote = { values: currentEvent.notes, index: currentEvent.notes.length - 1, level: 2 };
      }
      else if (parsed.level === 2 && currentEvent && parsed.tag === "SOUR") currentEvent.sources = [...(currentEvent.sources || []), parsed.value];
      else if (parsed.level === 2 && currentEvent && parsed.tag === "OBJE") currentEvent.media = [...(currentEvent.media || []), parsed.value];
      else if (parsed.level <= 2) addCustomTag(family, parsed.tag, parsed.value);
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
    // A prior engagement must not become the marriage date when exporting the
    // canonical relationship; retain engagement-only families as a fallback.
    const startEvent = family.events.find(event => ["MARR", "_MARR"].includes(event.type))
      || family.events.find(event => ["ENGA", "MARB", "MARC"].includes(event.type));
    const startDate = startEvent?.date;
    const endEvent = family.events.find(event => event.type === "DIV") || family.events.find(event => event.type === "ANUL");
    const endDate = endEvent?.date;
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

  const result = people.map((person): Datum => ({
    id: person.id,
    data: { ...person.data, images: person.images, gender: normalizeGender(person.genderOverride ?? person.data.gender), birthday: person.data.birthday || person.events.find((event) => event.type === "BIRT")?.date || "", gedcomId: `@${person.id}@`, events: person.events, notes: person.notes, sources: person.sources, media: person.media, customTags: person.customTags, rawGedcom: person.rawGedcom },
    rels: person.rels,
  }));
  if (!hasRelationshipExtension) return result;
  const knownIds = new Set(result.map(person => person.id));
  if (new Set(exportedRelationships.map(relation => relation.id)).size !== exportedRelationships.length
    || exportedRelationships.some(relation => [...relation.personIds, ...relation.childIds].some(id => !knownIds.has(id))
      || new Set([...relation.personIds, ...relation.childIds]).size !== relation.personIds.length + relation.childIds.length)) {
    throw new Error('The GEDCOM relationship extension contains duplicate or missing participants.');
  }
  return fromCanonicalGenealogyTree({ ...toCanonicalGenealogyTree(result), relationships: exportedRelationships });
}
