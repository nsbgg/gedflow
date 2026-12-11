import type { Data } from "../types/data";
import { relationshipTypeDefinitionsSchema, type RelationshipTypeDefinition } from '@gedflow/api/domain/relationship-types';
import { emptyResearchData, researchDataSchema, pruneResearchPeople, type ResearchData } from '@gedflow/api/domain/research';
import { compactGuestHistory, expandGuestHistory } from './guest-history-codec';
import type { CompactHistoryArchive } from '@gedflow/api/domain/history-archive';
import { clearPrivatePlaceCache } from '../utils/research-place-search';

const DATABASE_NAME = "gedflow-guest";
const DATABASE_VERSION = 1;
const STORE_NAME = "trees";
const RECORD_ID = "current";
const ACTIVITY_ID = "activity";
const SESSION_STORAGE_KEY = "gedflow-guest-session";
const FALLBACK_STORAGE_KEY = "gedflow-guest-tree";
const ACTIVITY_STORAGE_KEY = "gedflow-guest-activity";
export const DEFAULT_GUEST_TIMEOUT_MS = 30 * 60 * 1000;
let fallbackSessionId: string | undefined;

export type GuestTreeRecord = {
  id: typeof RECORD_ID;
  data: Data;
  mainId?: string;
  lastActivity: number;
  expiresAt: number;
  sessionId: string;
  title?: string;
  relationshipTypes?: RelationshipTypeDefinition[];
  research?: ResearchData;
  history?: GuestHistoryRecord[];
};

export type GuestHistoryRecord = {
  revision: number;
  operation: string;
  createdAt: string;
  before: Data;
  after: Data;
  beforeRelationshipTypes?: RelationshipTypeDefinition[];
  afterRelationshipTypes?: RelationshipTypeDefinition[];
  beforeResearch?: ResearchData;
  afterResearch?: ResearchData;
};

type GuestActivity = Pick<GuestTreeRecord, 'sessionId' | 'lastActivity' | 'expiresAt'> & { id: typeof ACTIVITY_ID };
type StoredGuestTree = Omit<GuestTreeRecord, 'history'> & { history?: GuestHistoryRecord[]; historyArchive?: CompactHistoryArchive | CompactHistoryArchive[] };
function storedTree(record: GuestTreeRecord): StoredGuestTree {
  const { history, ...tree } = record;
  return history ? { ...tree, historyArchive: compactGuestHistory(history) } : tree;
}
function expandedTree(record: StoredGuestTree): GuestTreeRecord {
  const { historyArchive, ...tree } = record;
  return historyArchive ? { ...tree, history: expandGuestHistory(historyArchive) } : tree;
}
const activityOf = (record: GuestTreeRecord): GuestActivity => ({ id: ACTIVITY_ID, sessionId: record.sessionId, lastActivity: record.lastActivity, expiresAt: record.expiresAt });
function applyActivity<T extends GuestTreeRecord>(record: T, activity?: GuestActivity | null): T {
  return activity?.sessionId === record.sessionId && activity.lastActivity >= record.lastActivity
    ? { ...record, lastActivity: activity.lastActivity, expiresAt: activity.expiresAt } : record;
}
function readFallbackActivity(): GuestActivity | null {
  try { const raw = localStorage.getItem(ACTIVITY_STORAGE_KEY); return raw ? JSON.parse(raw) : null; }
  catch { return null; }
}
function putTree(store: IDBObjectStore, record: GuestTreeRecord) {
  const request = store.put(storedTree(record));
  store.put(activityOf(record));
  return request;
}

export function isGuestTreeExpired(record: Pick<GuestTreeRecord, "expiresAt">, now = Date.now()) {
  return record.expiresAt <= now;
}

function createSessionId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function getGuestSessionId() {
  if (typeof sessionStorage === "undefined") return fallbackSessionId || (fallbackSessionId = createSessionId());
  try {
    const existing = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (existing) return existing;
    const sessionId = createSessionId();
    sessionStorage.setItem(SESSION_STORAGE_KEY, sessionId);
    return sessionId;
  } catch {
    return fallbackSessionId || (fallbackSessionId = createSessionId());
  }
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is not available in this browser"));
      return;
    }

    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE_NAME, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open guest storage"));
  });
}

async function withStore<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>) {
  const database = await openDatabase();
  return new Promise<T>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, mode);
    const request = operation(transaction.objectStore(STORE_NAME));
    request.onerror = () => reject(request.error ?? new Error("Guest storage operation failed"));
    transaction.oncomplete = () => {
      database.close();
      resolve(request.result);
    };
    transaction.onabort = transaction.onerror = () => {
      database.close();
      reject(transaction.error ?? new Error("Guest storage transaction failed"));
    };
  });
}

function readFallbackTree(): GuestTreeRecord | null {
  let record: StoredGuestTree | null;
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(FALLBACK_STORAGE_KEY);
    record = raw ? applyActivity(JSON.parse(raw) as StoredGuestTree, readFallbackActivity()) : null;
  } catch {
    return null;
  }
  if (!record) return null;
  if (record.sessionId !== getGuestSessionId() || isGuestTreeExpired(record)) {
    removeFallbackTree();
    return null;
  }
  // A damaged history is an error, not an absent tree. In particular a later
  // save must not overwrite it with a new baseline after a failed decode.
  return expandedTree(record);
}

function writeFallbackTree(record: GuestTreeRecord) {
  if (typeof localStorage === "undefined") throw new Error("Browser storage is unavailable");
  localStorage.setItem(FALLBACK_STORAGE_KEY, JSON.stringify(storedTree(record)));
  localStorage.setItem(ACTIVITY_STORAGE_KEY, JSON.stringify(activityOf(record)));
}

function removeFallbackTree() {
  clearPrivatePlaceCache();
  try { localStorage.removeItem(FALLBACK_STORAGE_KEY); localStorage.removeItem(ACTIVITY_STORAGE_KEY); } catch { /* best effort */ }
}

async function validateTreeRecord<T extends GuestTreeRecord>(record: T | null, now: number): Promise<T | null> {
  if (!record) return null;
  if (!record.sessionId || record.sessionId !== getGuestSessionId() || isGuestTreeExpired(record, now)) {
    await deleteGuestTree();
    return null;
  }
  return record;
}

export async function loadGuestTree(now = Date.now()): Promise<GuestTreeRecord | null> {
  let record: StoredGuestTree | undefined;
  let activity: GuestActivity | undefined;
  try {
    record = await withStore<StoredGuestTree | undefined>("readonly", (store) => {
      const request = store.get(ACTIVITY_ID);
      request.onsuccess = () => { activity = request.result; };
      return store.get(RECORD_ID);
    });
  } catch {
    // Fall through to the localStorage fallback.
  }
  if (record) {
    const validated = await validateTreeRecord(applyActivity(record, activity), now);
    return validated ? expandedTree(validated) : null;
  }
  return validateTreeRecord(readFallbackTree(), now);
}

export async function saveGuestTree(data: Data, mainId?: string, timeoutMs = DEFAULT_GUEST_TIMEOUT_MS, operation = "update_tree", title?: string, relationshipTypes?: RelationshipTypeDefinition[], research?: ResearchData) {
  const now = Date.now();
  const previous = await loadGuestTree(now);
  const history = previous?.history || [];
  const definitions = relationshipTypeDefinitionsSchema.parse(relationshipTypes ?? previous?.relationshipTypes ?? []);
  const savedResearch = pruneResearchPeople(researchDataSchema.parse(research ?? previous?.research ?? emptyResearchData()), data.map(person => person.id));
  const changed = !previous || JSON.stringify(previous.data) !== JSON.stringify(data)
    || JSON.stringify(previous.relationshipTypes ?? []) !== JSON.stringify(definitions)
    || JSON.stringify(previous.research ?? emptyResearchData()) !== JSON.stringify(savedResearch);
  const nextHistory = changed ? [...history, {
    revision: (history.at(-1)?.revision || 0) + 1,
    operation: previous ? operation : "create_tree",
    createdAt: new Date(now).toISOString(),
    before: previous?.data || [],
    after: data,
    beforeRelationshipTypes: previous?.relationshipTypes ?? [],
    afterRelationshipTypes: definitions,
    beforeResearch: previous?.research ?? emptyResearchData(),
    afterResearch: savedResearch,
  }] : history;
  const record = {
    id: RECORD_ID,
    data,
    mainId,
    lastActivity: now,
    expiresAt: now + timeoutMs,
    sessionId: getGuestSessionId(),
    title: title || previous?.title,
    relationshipTypes: definitions,
    research: savedResearch,
    history: nextHistory,
  } satisfies GuestTreeRecord;
  try {
    await withStore<IDBValidKey>("readwrite", (store) => putTree(store, record));
  } catch {
    writeFallbackTree(record);
  }
}

/** Background enrichment patches the latest guest data in one IndexedDB transaction. */
export async function updateGuestTreeData(transform: (data: Data) => Data): Promise<GuestTreeRecord> {
  let next: GuestTreeRecord | undefined;
  let transformError: unknown;
  const patch = (record: GuestTreeRecord | null | undefined) => {
    if (!record || record.sessionId !== getGuestSessionId() || isGuestTreeExpired(record)) throw new Error('Die Gastdaten sind abgelaufen. Öffne den Editor erneut.');
    const data = transform(record.data);
    if (data.length === record.data.length && data.every((person, index) => person === record.data[index])) return record;
    const now = Date.now();
    return { ...record, data, lastActivity: now, expiresAt: now + DEFAULT_GUEST_TIMEOUT_MS, history: [...(record.history || []), {
      revision: (record.history?.at(-1)?.revision || 0) + 1, operation: 'update_tree', createdAt: new Date(now).toISOString(),
      before: record.data, after: data, beforeRelationshipTypes: record.relationshipTypes, afterRelationshipTypes: record.relationshipTypes,
      beforeResearch: record.research, afterResearch: record.research,
    }] } satisfies GuestTreeRecord;
  };
  try {
    await withStore<GuestTreeRecord | undefined>('readwrite', store => {
      let activity: GuestActivity | undefined;
      const activityRequest = store.get(ACTIVITY_ID);
      activityRequest.onsuccess = () => { activity = activityRequest.result; };
      const request = store.get(RECORD_ID);
      request.onsuccess = () => {
        try { next = patch(request.result ? expandedTree(applyActivity(request.result, activity)) : null); putTree(store, next); }
        catch (cause) { transformError = cause; store.transaction.abort(); }
      };
      return request;
    });
  } catch (cause) {
    if (transformError) throw transformError;
    next = patch(readFallbackTree()); writeFallbackTree(next);
  }
  return next!;
}

export async function appendGuestHistory(entries: Omit<GuestHistoryRecord, "revision">[]) {
  if (!entries.length) return;
  const record = await loadGuestTree();
  if (!record) throw new Error("The imported guest tree is no longer available.");
  let revision = record.history?.at(-1)?.revision || 0;
  const history = [...(record.history || []), ...entries.map(entry => ({ ...entry, revision: ++revision }))];
  const updated = { ...record, history, lastActivity: Date.now(), expiresAt: Date.now() + DEFAULT_GUEST_TIMEOUT_MS };
  try {
    await withStore<IDBValidKey>("readwrite", (store) => putTree(store, updated));
  } catch {
    writeFallbackTree(updated);
  }
}

async function accessGuestActivity(now: number, timeoutMs?: number): Promise<boolean> {
  const sessionId = getGuestSessionId();
  try {
    let active = false;
    await withStore<GuestActivity | undefined>("readwrite", (store) => {
      // Only a tiny metadata record is cloned on pointer/key events. Legacy
      // trees acquire it once; their data and history are left untouched.
      const request = store.get(ACTIVITY_ID);
      const visit = (current?: GuestActivity) => {
        if (!current) return;
        if (current.sessionId !== sessionId || isGuestTreeExpired(current, now)) {
          store.delete(RECORD_ID); store.delete(ACTIVITY_ID); removeFallbackTree();
          return;
        }
        active = true;
        const lastActivity = Math.max(now, current.lastActivity);
        store.put(timeoutMs === undefined ? current : { ...current, lastActivity, expiresAt: lastActivity + timeoutMs });
      };
      request.onsuccess = () => {
        if (request.result) visit(request.result);
        else {
          const legacy = store.get(RECORD_ID);
          legacy.onsuccess = () => { if (legacy.result) visit(activityOf(legacy.result)); };
        }
      };
      return request;
    });
    if (active) return true;
  } catch {
    // The localStorage fallback uses the same small activity record.
  }
  let record = readFallbackActivity();
  if (!record) { const legacy = readFallbackTree(); if (legacy) record = activityOf(legacy); }
  if (!record) return false;
  if (record.sessionId !== sessionId || isGuestTreeExpired(record, now)) {
    removeFallbackTree();
    return false;
  }
  const lastActivity = Math.max(now, record.lastActivity);
  localStorage.setItem(ACTIVITY_STORAGE_KEY, JSON.stringify(timeoutMs === undefined ? record : { ...record, lastActivity, expiresAt: lastActivity + timeoutMs }));
  return true;
}

export async function touchGuestTree(timeoutMs = DEFAULT_GUEST_TIMEOUT_MS) {
  await accessGuestActivity(Date.now(), timeoutMs);
}

export async function isGuestTreeActive(now = Date.now()): Promise<boolean> {
  return accessGuestActivity(now);
}

export async function deleteGuestTree() {
  clearPrivatePlaceCache();
  try {
    await withStore<undefined>("readwrite", (store) => { store.delete(ACTIVITY_ID); return store.delete(RECORD_ID); });
  } catch {
    // Storage may already be unavailable or deleted; deletion is best effort.
  }
  removeFallbackTree();
}
