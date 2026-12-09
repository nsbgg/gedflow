import { z } from 'zod';

export type HistorySnapshot = { title: string; document: unknown };
export type HistoryArchiveEntry = {
  revision: number; actorName: string; source: 'web' | 'mcp' | 'baseline' | 'import';
  operation: string; targetRevision: number | null; createdAt: string | Date;
  before: HistorySnapshot | null; after: HistorySnapshot;
};
export type ExpandedHistoryArchive = { version: 1; entries: HistoryArchiveEntry[] };
type Packed = [0, string | number | boolean | null] | [1, Packed[]] | [2, Array<[string, Packed]>] | [3, number] | [4, number];
type PackedSnapshot = { title: string; document: Packed };
export type CompactHistoryArchive = {
  version: 2; strings: string[]; objects: Packed[];
  entries: Array<Omit<HistoryArchiveEntry, 'before' | 'after'> & { before: PackedSnapshot | null; after: PackedSnapshot }>;
};
export type HistoryArchive = ExpandedHistoryArchive | CompactHistoryArchive;

const snapshot = z.object({ title: z.string().min(1).max(160), document: z.unknown() }).strict();
const entry = z.object({
  revision: z.number().int().nonnegative(), actorName: z.string().min(1).max(200),
  source: z.enum(['web', 'mcp', 'baseline', 'import']), operation: z.string().min(1).max(100),
  targetRevision: z.number().int().nonnegative().nullable(), createdAt: z.coerce.date(),
  before: snapshot.nullable(), after: snapshot,
}).strict();
const archiveSchema = z.discriminatedUnion('version', [
  z.object({ version: z.literal(1), entries: z.array(entry) }).strict(),
  z.object({ version: z.literal(2), strings: z.array(z.string().max(20_000_000)).max(100_000), objects: z.array(z.unknown()).max(2_000_000), entries: z.array(entry) }).strict(),
]);
const invalid = () => new Error('The version history archive contains invalid encoded data.');

/** Large repeated strings (photos, attachments and text) appear once in the file
 * and transport. Documents stay separate, so edits/revision metadata remain intact. */
export function compactHistoryArchive(archive: ExpandedHistoryArchive): CompactHistoryArchive {
  const strings: string[] = [], objects: Packed[] = [];
  const indices = new Map<string, number>(), objectIndices = new Map<string, number>();
  const ancestors = new WeakSet<object>(), packedObjects = new WeakMap<object, Packed>();
  const pack = (value: unknown, depth = 0): Packed => {
    if (depth > 256) throw invalid();
    if (typeof value === 'string') {
      if (value.length < 256) return [0, value];
      let index = indices.get(value);
      if (index === undefined) { index = strings.length; indices.set(value, index); strings.push(value); }
      return [3, index];
    }
    if (value === null || typeof value === 'boolean') return [0, value];
    if (typeof value === 'number') return [0, Number.isFinite(value) ? value : null];
    if (value instanceof Date) return pack(value.toJSON(), depth + 1);
    if (typeof value !== 'object') return [0, null];
    if (ancestors.has(value)) throw invalid();
    const cached = packedObjects.get(value); if (cached) return cached;
    ancestors.add(value);
    try {
      const packed: Packed = Array.isArray(value) ? [1, value.map(item => pack(item, depth + 1))]
        : [2, Object.entries(value).filter(([, item]) => item !== undefined && typeof item !== 'function' && typeof item !== 'symbol')
          .map(([key, item]) => [key, pack(item, depth + 1)])];
      // Children are already references: this key never contains duplicated media.
      const key = JSON.stringify(packed);
      let index = objectIndices.get(key);
      if (index === undefined) { index = objects.length; objectIndices.set(key, index); objects.push(packed); }
      const reference: Packed = [4, index]; packedObjects.set(value, reference);
      return reference;
    } finally { ancestors.delete(value); }
  };
  const encode = (state: HistorySnapshot): PackedSnapshot => ({ title: state.title, document: pack(state.document) });
  const entries = archive.entries.map(item => ({ ...item, before: item.before ? encode(item.before) : null, after: encode(item.after) }));
  const result: CompactHistoryArchive = { version: 2, strings, objects, entries };
  expandHistoryArchive(result);
  return result;
}

/** Accept old portable archives and validate every compact reference before use. */
export function expandHistoryArchive(input: unknown): ExpandedHistoryArchive {
  const archive = archiveSchema.parse(input);
  if (archive.version === 1) {
    // Both formats use the same resource budgets, rather than a revision-count
    // ceiling that makes a valid import unexportable after its next edit.
    compactHistoryArchive(archive);
    return archive;
  }
  type Decoded = { value: unknown; nodes: number; height: number; chars: number };
  const cache = new Map<number, Decoded>();
  const checked = (result: Decoded) => {
    // Bound logical expansion as well as encoded input: shared references cannot
    // disguise an exponential document for downstream schema validation.
    if (result.nodes > 2_000_000 || result.height > 256 || result.chars > 128 * 1024 * 1024) throw invalid();
    return result;
  };
  const unpack = (packed: unknown, parentIndex = archive.objects.length, depth = 0): Decoded => {
    if (depth > 512 || !Array.isArray(packed) || packed.length !== 2) throw invalid();
    const [tag, value] = packed;
    if (tag === 0) {
      if (value === null || typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return { value, nodes: 1, height: 1, chars: typeof value === 'string' ? value.length : 0 };
      throw invalid();
    }
    if (tag === 3) {
      if (!Number.isInteger(value) || value < 0 || value >= archive.strings.length) throw invalid();
      return { value: archive.strings[value], nodes: 1, height: 1, chars: archive.strings[value]!.length };
    }
    if (tag === 4) {
      // Encoders create a DAG with backwards-only references; no cycles or
      // external-object lookups are accepted from portable archives.
      if (!Number.isInteger(value) || value < 0 || value >= parentIndex) throw invalid();
      if (!cache.has(value)) cache.set(value, unpack(archive.objects[value], value, depth + 1));
      return cache.get(value)!;
    }
    if (!Array.isArray(value)) throw invalid();
    if (tag !== 1 && tag !== 2) throw invalid();
    const keys = new Set<string>(), children: unknown[] = [];
    let nodes = 1, chars = 0, height = 1;
    for (const item of value) {
      if (tag === 2 && (!Array.isArray(item) || item.length !== 2 || typeof item[0] !== 'string' || keys.has(item[0]))) throw invalid();
      const child = unpack(tag === 1 ? item : item[1], parentIndex, depth + 1);
      nodes += child.nodes; chars += child.chars + (tag === 2 ? item[0].length : 0); height = Math.max(height, child.height + 1);
      checked({ value: null, nodes, height, chars });
      if (tag === 1) children.push(child.value);
      else { keys.add(item[0]); children.push([item[0], child.value]); }
    }
    return { value: tag === 1 ? children : Object.fromEntries(children as Array<[string, unknown]>), nodes, chars, height };
  };
  let archiveNodes = 0, archiveChars = 0;
  const decode = (state: HistorySnapshot): HistorySnapshot => {
    const result = checked(unpack(state.document));
    archiveNodes += result.nodes; archiveChars += result.chars;
    if (archiveNodes > 100_000_000 || archiveChars > 1024 * 1024 * 1024) throw invalid();
    return { title: state.title, document: result.value };
  };
  return { version: 1, entries: archive.entries.map(item => ({ ...item, before: item.before ? decode(item.before) : null, after: decode(item.after) })) };
}

/** Repacking also discards unused dictionary strings, including excluded research. */
export function mapHistoryArchiveDocuments(archive: HistoryArchive, mapper: (document: unknown) => unknown): HistoryArchive {
  const expanded = expandHistoryArchive(archive);
  const map = (state: HistorySnapshot): HistorySnapshot => ({ ...state, document: mapper(state.document) });
  const mapped: ExpandedHistoryArchive = { version: 1, entries: expanded.entries.map(item => ({ ...item, before: item.before ? map(item.before) : null, after: map(item.after) })) };
  return archive.version === 2 ? compactHistoryArchive(mapped) : mapped;
}
