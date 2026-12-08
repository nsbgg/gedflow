import type { Data } from "../types/data";
import { relationshipTypeDefinitionsSchema, type RelationshipTypeDefinition } from '@gedflow/api/domain/relationship-types';

const DATABASE_NAME = "gedflow-guest";
const DATABASE_VERSION = 1;
const STORE_NAME = "trees";
const RECORD_ID = "current";
const SESSION_STORAGE_KEY = "gedflow-guest-session";
const FALLBACK_STORAGE_KEY = "gedflow-guest-tree";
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
};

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
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(FALLBACK_STORAGE_KEY);
    return raw ? JSON.parse(raw) as GuestTreeRecord : null;
  } catch {
    return null;
  }
}

function writeFallbackTree(record: GuestTreeRecord) {
  if (typeof localStorage === "undefined") throw new Error("Browser storage is unavailable");
  localStorage.setItem(FALLBACK_STORAGE_KEY, JSON.stringify(record));
}

function removeFallbackTree() {
  try { localStorage.removeItem(FALLBACK_STORAGE_KEY); } catch { /* best effort */ }
}

async function validateTreeRecord(record: GuestTreeRecord | null, now: number) {
  if (!record) return null;
  if (!record.sessionId || record.sessionId !== getGuestSessionId() || isGuestTreeExpired(record, now)) {
    await deleteGuestTree();
    return null;
  }
  return record;
}

export async function loadGuestTree(now = Date.now()): Promise<GuestTreeRecord | null> {
  try {
    const record = await withStore<GuestTreeRecord | undefined>("readonly", (store) => store.get(RECORD_ID));
    const validated = await validateTreeRecord(record || null, now);
    if (validated) return validated;
  } catch {
    // Fall through to the localStorage fallback.
  }
  return validateTreeRecord(readFallbackTree(), now);
}

export async function saveGuestTree(data: Data, mainId?: string, timeoutMs = DEFAULT_GUEST_TIMEOUT_MS, operation = "update_tree", title?: string, relationshipTypes?: RelationshipTypeDefinition[]) {
  const now = Date.now();
  const previous = await loadGuestTree(now);
  const history = previous?.history || [];
  const definitions = relationshipTypeDefinitionsSchema.parse(relationshipTypes ?? previous?.relationshipTypes ?? []);
  const changed = !previous || JSON.stringify(previous.data) !== JSON.stringify(data)
    || JSON.stringify(previous.relationshipTypes ?? []) !== JSON.stringify(definitions);
  const nextHistory = changed ? [...history, {
    revision: (history.at(-1)?.revision || 0) + 1,
    operation: previous ? operation : "create_tree",
    createdAt: new Date(now).toISOString(),
    before: previous?.data || [],
    after: data,
    beforeRelationshipTypes: previous?.relationshipTypes ?? [],
    afterRelationshipTypes: definitions,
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
    history: nextHistory,
  } satisfies GuestTreeRecord;
  try {
    await withStore<IDBValidKey>("readwrite", (store) => store.put(record));
  } catch {
    writeFallbackTree(record);
  }
}

export async function appendGuestHistory(entries: Omit<GuestHistoryRecord, "revision">[]) {
  if (!entries.length) return;
  const record = await loadGuestTree();
  if (!record) throw new Error("The imported guest tree is no longer available.");
  let revision = record.history?.at(-1)?.revision || 0;
  const history = [...(record.history || []), ...entries.map(entry => ({ ...entry, revision: ++revision }))];
  const updated = { ...record, history, lastActivity: Date.now(), expiresAt: Date.now() + DEFAULT_GUEST_TIMEOUT_MS };
  try {
    await withStore<IDBValidKey>("readwrite", (store) => store.put(updated));
  } catch {
    writeFallbackTree(updated);
  }
}

export async function touchGuestTree(timeoutMs = DEFAULT_GUEST_TIMEOUT_MS) {
  const now = Date.now();
  const sessionId = getGuestSessionId();
  try {
    // Read and refresh in one transaction so activity cannot overwrite a newer edit.
    const record = await withStore<GuestTreeRecord | undefined>("readwrite", (store) => {
      const request = store.get(RECORD_ID);
      request.onsuccess = () => {
        const current = request.result as GuestTreeRecord | undefined;
        if (!current) return;
        if (current.sessionId !== sessionId || isGuestTreeExpired(current, now)) {
          store.delete(RECORD_ID);
          removeFallbackTree();
          return;
        }
        const lastActivity = Math.max(now, current.lastActivity);
        store.put({ ...current, lastActivity, expiresAt: lastActivity + timeoutMs });
      };
      return request;
    });
    if (record) return;
  } catch {
    // Fall through to the latest localStorage record, without an asynchronous read/write gap.
  }
  const record = readFallbackTree();
  if (!record) return;
  if (record.sessionId !== sessionId || isGuestTreeExpired(record, now)) {
    removeFallbackTree();
    return;
  }
  const lastActivity = Math.max(now, record.lastActivity);
  writeFallbackTree({ ...record, lastActivity, expiresAt: lastActivity + timeoutMs });
}

export async function deleteGuestTree() {
  try {
    await withStore<undefined>("readwrite", (store) => store.delete(RECORD_ID));
  } catch {
    // Storage may already be unavailable or deleted; deletion is best effort.
  }
  removeFallbackTree();
}
