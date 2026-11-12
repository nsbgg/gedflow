import { createHash } from "node:crypto";
import { db } from "@gedflow/db";
import { treeHistoryObject, type HistoryState, type HistoryStateReference, type StoredTreeState } from "@gedflow/db/schema/tree-history";
import { and, eq, inArray } from "drizzle-orm";

export type HistoryTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Connection = HistoryTransaction | typeof db;
type Packed = [0, string | number | boolean | null] | [1, Packed[]] | [2, Array<[string, Packed]>] | [3, string];
type HistoryObject = { kind: "string"; value: string } | { kind: "json"; value: Packed }
  | { kind: "state"; title: string; metadata: string; people: string[]; relationships: string[]; images: string[] };
const collections = ["people", "relationships", "images"] as const;
const hashObject = (object: unknown) => createHash("sha256").update(JSON.stringify(object)).digest("hex");
const validHash = (hash: unknown): hash is string => typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash);
export const isHistoryReference = (value: HistoryState): value is HistoryStateReference => "format" in value && value.format === "gedflow-history-ref-v1";
const corrupt = () => new Error("History data is missing or damaged; the tree was not changed");

async function readObjects(connection: Connection, treeId: string, hashes: string[], objects: Map<string, HistoryObject>) {
  const needed = [...new Set(hashes)].filter(hash => !objects.has(hash));
  if (needed.some(hash => !validHash(hash))) throw corrupt();
  for (let offset = 0; offset < needed.length; offset += 300) {
    const rows = await connection.select().from(treeHistoryObject).where(and(eq(treeHistoryObject.treeId, treeId), inArray(treeHistoryObject.hash, needed.slice(offset, offset + 300))));
    for (const row of rows) {
      if (hashObject(row.data) !== row.hash) throw corrupt();
      objects.set(row.hash, row.data as HistoryObject);
    }
  }
  if (needed.some(hash => !objects.has(hash))) throw corrupt();
}

/** Build immutable entity objects and extract repeated large strings (including images). */
export async function storeHistoryStates(tx: HistoryTransaction, treeId: string, states: Array<StoredTreeState | null>): Promise<Array<HistoryStateReference | null>> {
  const objects = new Map<string, HistoryObject>();
  const strings = new Map<string, string>();
  const put = (object: HistoryObject) => { const hash = hashObject(object); objects.set(hash, object); return hash; };
  const pack = (value: any): Packed => {
    if (typeof value === "string" && value.length >= 4096) {
      let hash = strings.get(value);
      if (!hash) { hash = put({ kind: "string", value }); strings.set(value, hash); }
      return [3, hash];
    }
    if (Array.isArray(value)) return [1, value.map(pack)];
    if (value && typeof value === "object") return [2, Object.keys(value).sort().map(key => [key, pack(value[key])] as [string, Packed])];
    return [0, value];
  };
  const putJson = (value: unknown) => put({ kind: "json", value: pack(value) });
  const references = states.map(state => {
    if (!state) return null;
    // Preserve JSON's existing undefined/date semantics before calculating identity.
    const normalized = JSON.parse(JSON.stringify(state)) as StoredTreeState;
    const document = normalized.document as Record<string, any>;
    const { people, relationships, images, ...metadata } = document;
    const hash = put({ kind: "state", title: normalized.title, metadata: putJson(metadata),
      people: people.map(putJson), relationships: relationships.map(putJson), images: images.map(putJson) });
    return { format: "gedflow-history-ref-v1" as const, hash };
  });
  const existing = new Set<string>();
  const hashes = [...objects.keys()];
  for (let offset = 0; offset < hashes.length; offset += 300) {
    const rows = await tx.select({ hash: treeHistoryObject.hash }).from(treeHistoryObject)
      .where(and(eq(treeHistoryObject.treeId, treeId), inArray(treeHistoryObject.hash, hashes.slice(offset, offset + 300))));
    rows.forEach(row => existing.add(row.hash));
  }
  const fresh = [...objects].filter(([hash]) => !existing.has(hash)).map(([hash, data]) => ({ treeId, hash, data }));
  for (let offset = 0; offset < fresh.length; offset += 100) await tx.insert(treeHistoryObject).values(fresh.slice(offset, offset + 100)).onConflictDoNothing();
  return references;
}

/** Resolve in bounded batches, never one query per person, and never across trees. */
export async function loadHistoryStates(connection: Connection, treeId: string, states: Array<HistoryState | null>): Promise<Array<StoredTreeState | null>> {
  const objects = new Map<string, HistoryObject>();
  const references = states.filter((state): state is HistoryStateReference => !!state && isHistoryReference(state));
  await readObjects(connection, treeId, references.map(ref => ref.hash), objects);
  const manifests = references.map(ref => {
    const object = objects.get(ref.hash)!;
    if (object.kind !== "state" || typeof object.title !== "string" || !collections.every(key => Array.isArray(object[key]))) throw corrupt();
    return object;
  });
  const entityHashes = manifests.flatMap(manifest => [manifest.metadata, ...manifest.people, ...manifest.relationships, ...manifest.images]);
  await readObjects(connection, treeId, entityHashes, objects);
  const stringHashes: string[] = [];
  const inspect = (packed: Packed) => {
    if (!Array.isArray(packed)) throw corrupt();
    if (packed[0] === 3) stringHashes.push(packed[1]);
    else if (packed[0] === 1) packed[1].forEach(inspect);
    else if (packed[0] === 2) packed[1].forEach(([, value]) => inspect(value));
    else if (packed[0] !== 0) throw corrupt();
  };
  for (const hash of entityHashes) {
    const object = objects.get(hash)!;
    if (object.kind !== "json") throw corrupt();
    inspect(object.value);
  }
  await readObjects(connection, treeId, stringHashes, objects);
  const unpack = (packed: Packed): any => {
    if (packed[0] === 0) return packed[1];
    if (packed[0] === 1) return packed[1].map(unpack);
    if (packed[0] === 2) return Object.fromEntries(packed[1].map(([key, value]) => [key, unpack(value)]));
    const object = objects.get(packed[1]);
    if (object?.kind !== "string") throw corrupt();
    return object.value;
  };
  const json = (hash: string) => {
    const object = objects.get(hash);
    if (object?.kind !== "json") throw corrupt();
    return unpack(object.value);
  };
  return states.map(state => {
    if (!state || !isHistoryReference(state)) return state;
    const manifest = objects.get(state.hash);
    if (manifest?.kind !== "state") throw corrupt();
    return { title: manifest.title, document: { ...json(manifest.metadata), people: manifest.people.map(json), relationships: manifest.relationships.map(json), images: manifest.images.map(json) } };
  });
}
