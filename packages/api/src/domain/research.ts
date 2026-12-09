import { z } from 'zod';

const id = z.string().min(1).max(200);
const personIds = z.array(id).max(10_000).refine(values => new Set(values).size === values.length, 'Linked people must be distinct');
const webUrl = z.string().max(4096).refine(value => {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password;
  } catch { return false; }
}, 'Use an http or https URL without credentials');

export const researchNoteSchema = z.object({
  id, title: z.string().trim().min(1).max(300), text: z.string().max(200_000),
  parentId: id.optional(), personIds,
  sources: z.array(z.object({ title: z.string().trim().min(1).max(500), url: webUrl.optional(), citation: z.string().max(10_000).optional() })).max(200),
});

export const researchMediaSchema = z.object({
  id, title: z.string().trim().min(1).max(300),
  src: z.string().max(20_000_000).refine(value => webUrl.safeParse(value).success
    || /^data:(?:image\/(?:png|jpeg|gif|webp|avif)|application\/pdf);base64,[A-Za-z0-9+/]+=*$/.test(value)
    || /^data:application\/octet-stream;base64,[A-Za-z0-9+/]*=*$/.test(value), 'Use an image, file attachment or an http or https URL'),
  fileName: z.string().min(1).max(1000).optional(),
  personIds, date: z.string().max(100).optional(),
  place: z.object({ name: z.string().trim().min(1).max(1000), lat: z.number().finite().min(-90).max(90), lon: z.number().finite().min(-180).max(180) }).optional(),
});

export const researchDataSchema = z.object({
  notes: z.array(researchNoteSchema).max(5000), media: z.array(researchMediaSchema).max(5000),
}).superRefine((research, context) => {
  for (const [collection, values] of [['notes', research.notes], ['media', research.media]] as const) {
    if (new Set(values.map(value => value.id)).size !== values.length) context.addIssue({ code: 'custom', path: [collection], message: 'Research IDs must be unique' });
  }
  const notes = new Map(research.notes.map(note => [note.id, note]));
  const checked = new Set<string>();
  for (const note of research.notes) {
    const path = new Set<string>();
    let current: typeof note | undefined = note;
    while (current && !checked.has(current.id)) {
      if (path.has(current.id)) { context.addIssue({ code: 'custom', path: ['notes'], message: 'Notes cannot contain a parent cycle' }); break; }
      path.add(current.id);
      if (current.parentId && !notes.has(current.parentId)) context.addIssue({ code: 'custom', path: ['notes'], message: 'A parent note must belong to this collection' });
      current = current.parentId ? notes.get(current.parentId) : undefined;
    }
    for (const value of path) checked.add(value);
  }
});

export type ResearchData = z.infer<typeof researchDataSchema>;
export type ResearchNote = z.infer<typeof researchNoteSchema>;
export type ResearchMedia = z.infer<typeof researchMediaSchema>;
export const emptyResearchData = (): ResearchData => ({ notes: [], media: [] });

/** Storage and form drafts may insert optional keys in different orders. */
export function sameResearchData(before: ResearchData, after: ResearchData): boolean {
  return JSON.stringify(researchDataSchema.parse(before)) === JSON.stringify(researchDataSchema.parse(after));
}

export function readResearchData(document: unknown): ResearchData {
  const tree = document && typeof document === 'object' && 'tree' in document ? document.tree : undefined;
  const research = tree && typeof tree === 'object' && 'research' in tree ? tree.research : undefined;
  return research === undefined ? emptyResearchData() : researchDataSchema.parse(research);
}

/** Custom GEDCOM header data may use CONC lines to preserve large inline images. */
export function readGedcomResearchData(text: string): ResearchData {
  let inHeader = false;
  let active = false;
  let json: string | undefined;
  for (const line of text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/)) {
    if (/^0\s/.test(line)) { inHeader = /^0\s+HEAD\s*$/.test(line); active = false; }
    if (!inHeader) continue;
    const start = line.match(/^1\s+_GEDFLOW_RESEARCH\s+(.+)$/);
    if (start) {
      if (json !== undefined) throw new Error('The GEDCOM file contains duplicate research metadata.');
      json = start[1]!; active = true; continue;
    }
    const continuation = active && line.match(/^2\s+CONC\s?(.*)$/);
    if (continuation) json += continuation[1]!;
    else active = false;
  }
  if (json === undefined) return emptyResearchData();
  try { return researchDataSchema.parse(JSON.parse(json)); }
  catch { throw new Error('The GEDCOM file contains invalid research metadata.'); }
}

/** Imported IDs are tree-local; remap collisions together with note ancestry. */
export function mergeResearchData(existing: ResearchData, incoming: ResearchData): ResearchData {
  const before = researchDataSchema.parse(existing), imported = researchDataSchema.parse(incoming);
  const remap = (oldIds: string[], incomingIds: string[]) => {
    const reserved = new Set([...oldIds, ...incomingIds]);
    const previous = new Set(oldIds);
    return new Map(incomingIds.map(value => {
      let next = value, suffix = 1;
      if (previous.has(value)) { do { next = `${value.slice(0, 170)}:import:${suffix++}`; } while (reserved.has(next)); }
      reserved.add(next);
      return [value, next];
    }));
  };
  const notes = remap(before.notes.map(note => note.id), imported.notes.map(note => note.id));
  const media = remap(before.media.map(item => item.id), imported.media.map(item => item.id));
  return researchDataSchema.parse({ notes: [...before.notes, ...imported.notes.map(note => ({ ...note, id: notes.get(note.id)!, ...(note.parentId ? { parentId: notes.get(note.parentId)! } : {}) }))],
    media: [...before.media, ...imported.media.map(item => ({ ...item, id: media.get(item.id)! }))] });
}

/** Person deletion removes links, while retaining the historical research itself. */
export function pruneResearchPeople(research: ResearchData, people: Iterable<string>): ResearchData {
  const ids = new Set(people);
  return { notes: research.notes.map(note => ({ ...note, personIds: note.personIds.filter(id => ids.has(id)) })),
    media: research.media.map(item => ({ ...item, personIds: item.personIds.filter(id => ids.has(id)) })) };
}
