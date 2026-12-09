import type { Data, Datum } from "../types/data";
import { getDisplayName } from "./chart-data";
import { normalizeGender } from "@gedflow/api/domain/gender";
import { toCanonicalGenealogyTree } from '../domain/genealogy-model';
import { researchDataSchema, pruneResearchPeople, type ResearchData } from '@gedflow/api/domain/research';

type EventRecord = { type?: string; value?: string; date?: string; place?: string; notes?: string[]; sources?: string[]; media?: string[] };

function clean(value: unknown) {
  return String(value || "").replace(/[\r\n]/g, " ").trim();
}

function addEvent(lines: string[], event: EventRecord) {
  if (!event.type) return;
  if (!/^[A-Z_][A-Z_0-9]*$/i.test(event.type)) return;
  lines.push(`1 ${clean(event.type)}${event.value ? ` ${clean(event.value)}` : ''}`);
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

export function createGedcom(data: Data, options: { relationshipTypes?: ReadonlyArray<{ id: string; label: string; type: string }>; research?: ResearchData; includeResearch?: boolean } = {}) {
  const idFor = new Map(data.map((person, index) => [person.id, `@I${index + 1}@`]))
  const lines = ["0 HEAD", "1 SOUR GEDFLOW", "1 GEDC", "2 VERS 5.5.1", "1 CHAR UTF-8"];
  const relationships = toCanonicalGenealogyTree(data).relationships;
  lines.push('1 _GEDFLOW_RELATIONSHIPS 1');
  for (const definition of options.relationshipTypes || []) lines.push(`1 _GEDFLOW_RELATIONSHIP_TYPE ${JSON.stringify(definition)}`);
  if (options.research && options.includeResearch !== false) {
    const research = pruneResearchPeople(researchDataSchema.parse(options.research), data.map(person => person.id));
    const remapPeople = (ids: string[]) => ids.map(id => {
      const exported = idFor.get(id);
      if (!exported) throw new Error('Research links must refer to people in this tree');
      return exported.replace(/@/g, '');
    });
    const json = JSON.stringify({ notes: research.notes.map(note => ({ ...note, personIds: remapPeople(note.personIds) })),
      media: research.media.map(item => ({ ...item, personIds: remapPeople(item.personIds) })) });
    const chunks = Array.from(json);
    for (let index = 0; index < chunks.length; index += 60) lines.push(`${index === 0 ? '1 _GEDFLOW_RESEARCH' : '2 CONC'} ${chunks.slice(index, index + 60).join('')}`);
  }
  // GEDCOM 5.5.1 has no representation for arbitrary relation types, IDs,
  // or multiple independent facts for one pair. Retain them in an extension
  // alongside standard family/pedigree/event records for other applications.
  for (const relation of relationships) lines.push(`1 _GEDFLOW_RELATIONSHIP ${JSON.stringify({ ...relation,
    personIds: relation.personIds.map(id => idFor.get(id)!.replace(/@/g, '')),
    childIds: relation.childIds.map(id => idFor.get(id)!.replace(/@/g, '')),
  })}`);
  const families = relationships.filter(relation => relation.type === 'partner' || relation.type === 'parent_child')
    .map((relation, index) => ({ id: `@F${index + 1}@`, relation }));

  for (const person of data) {
    const id = idFor.get(person.id);
    if (!id) continue;
    lines.push(`0 ${id} INDI`);
    const names = Array.isArray(person.data.names) && person.data.names.length ? person.data.names : [{ value: getDisplayName(person), type: 'birth' }];
    for (const name of names) {
      lines.push(`1 NAME ${clean(name.value || name.name)}`);
      if (name.type) lines.push(`2 TYPE ${clean(name.type)}`);
    }
    const gender = normalizeGender(person.data.gender);
    // Keep SEX within GEDCOM 5.5.1's defined values; preserve GedFlow identities separately.
    lines.push(`1 SEX ${gender === "M" || gender === "F" ? gender : "U"}`);
    if (gender === "NB" || gender === "O") lines.push(`1 _GEDFLOW_GENDER ${gender}`);
    if (['living', 'unknown', 'deceased'].includes(person.data.lifeStatus)) {
      lines.push(`1 _GEDFLOW_LIFE_STATUS ${person.data.lifeStatus}`);
    } else if (typeof person.data.living === 'boolean') {
      lines.push(`1 _GEDFLOW_LIVING ${person.data.living ? 'Y' : 'N'}`);
    }
    const events = Array.isArray(person.data.events) ? person.data.events : [];
    for (const event of events) if (event && typeof event === "object") addEvent(lines, event as EventRecord);
    for (const residence of Array.isArray(person.data.residences) ? person.data.residences : []) addEvent(lines, { ...residence, type: 'RESI' });
    for (const link of Array.isArray(person.data.links) ? person.data.links : []) {
      if (typeof link?.url !== 'string') continue;
      lines.push(`1 WWW ${clean(link.url)}`);
      lines.push(`1 _GEDFLOW_LINK ${JSON.stringify(link)}`);
    }
    addNotes(lines, person.data.notes);
    for (const source of Array.isArray(person.data.sources) ? person.data.sources : []) lines.push(`1 SOUR ${clean(source)}`);
    addPersonMedia(lines, person);
    for (const family of families) {
      if (family.relation.personIds.includes(person.id)) lines.push(`1 FAMS ${family.id}`);
      if (family.relation.childIds.includes(person.id)) {
        lines.push(`1 FAMC ${family.id}`);
        const pedigree = ({ biological: 'BIRTH', birth: 'BIRTH', adopted: 'ADOPTED', foster: 'FOSTER', sealing: 'SEALING' } as Record<string, string>)[family.relation.subtype || ''];
        if (pedigree) lines.push(`2 PEDI ${pedigree}`);
      }
    }
  }
  for (const { id, relation } of families) {
    lines.push(`0 ${id} FAM`);
    if (relation.personIds[0]) lines.push(`1 HUSB ${idFor.get(relation.personIds[0])}`);
    if (relation.personIds[1]) lines.push(`1 WIFE ${idFor.get(relation.personIds[1])}`);
    for (const child of relation.childIds) lines.push(`1 CHIL ${idFor.get(child)}`);
    const events = (relation.events.filter(event => event && typeof event === 'object') as EventRecord[]);
    const addStatusEvent = (type: string, date: string | undefined) => {
      const originals = events.filter(event => event.type === type);
      if (!originals.length) addEvent(lines, { type, date });
      else originals.forEach((event, index) => addEvent(lines, index === 0 ? { ...event, date } : event));
    };
    if (relation.type === 'partner') {
      // Current subtype/dates take precedence over historical imported events.
      if (['married', 'divorced', 'separated'].includes(relation.subtype || '')) addStatusEvent('MARR', relation.startDate);
      if (relation.subtype === 'divorced') {
        // The canonical status groups divorce and annulment; preserve the
        // original event kind rather than turning an annulment into a divorce.
        const ending = events.some(event => event.type === 'ANUL') && !events.some(event => event.type === 'DIV') ? 'ANUL' : 'DIV';
        addStatusEvent(ending, relation.endDate);
      }
      else if (relation.subtype === 'separated') addStatusEvent('_SEPARATED', relation.endDate);
    }
    for (const event of events) {
      if (relation.type === 'partner' && relation.subtype && ['MARR', 'DIV', 'ANUL', '_SEPARATED'].includes(event.type || '')) continue;
      addEvent(lines, event);
    }
  }
  lines.push("0 TRLR", "");
  return lines.join("\r\n");
}
