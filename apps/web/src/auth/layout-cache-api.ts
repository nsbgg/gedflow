import type { LayoutTreeDto } from "../layout/layout-protocol";
import type { Data } from "../types/data";
import { toObservableFamilyModel } from "../layout/observable-family";
import { getGuestSessionId } from "../storage/guest-tree";

const serverUrl = (import.meta.env.VITE_SERVER_URL as string | undefined) || "http://localhost:3000";
const ENGINE_VERSION = "family-layout-0b14482-v2";
const LOCAL_DB = "gedflow-layout-cache";
const LOCAL_STORE = "layouts";
const CACHE_TTL_MS = 30 * 60 * 1000;
const memoryLayouts = new Map<string, { layout: LayoutTreeDto; lastActivity: number }>();
type LocalLayoutRecord = {
  cacheKey: string;
  sessionId: string;
  treeKey: string;
  dataSignature: string;
  settingsSignature: string;
  engineVersion: string;
  layout: LayoutTreeDto;
  lastActivity: number;
};

function getLocalCacheKey(key: Awaited<ReturnType<typeof createLayoutCacheKey>>) {
  return [key.sessionId, key.treeKey, key.dataSignature, key.settingsSignature, key.engineVersion].join("|");
}

function openLocalCache(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("IndexedDB is unavailable"));
    const request = indexedDB.open(LOCAL_DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(LOCAL_STORE, { keyPath: "cacheKey" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not open layout cache"));
  });
}

async function readLocalLayout(key: Awaited<ReturnType<typeof createLayoutCacheKey>>) {
  const database = await openLocalCache();
  return new Promise<LayoutTreeDto | null>((resolve, reject) => {
    const transaction = database.transaction(LOCAL_STORE, "readwrite");
    const store = transaction.objectStore(LOCAL_STORE);
    const request = store.get(getLocalCacheKey(key));
    request.onsuccess = () => {
      const record = request.result as LocalLayoutRecord | undefined;
      if (!record || Date.now() - record.lastActivity >= CACHE_TTL_MS) {
        if (record) store.delete(record.cacheKey);
        resolve(null);
        return;
      }
      record.lastActivity = Date.now();
      store.put(record);
      resolve(record.layout);
    };
    request.onerror = () => reject(request.error || new Error("Could not read layout cache"));
    transaction.oncomplete = () => database.close();
    transaction.onerror = () => reject(transaction.error || new Error("Layout cache read failed"));
  });
}

async function writeLocalLayout(key: Awaited<ReturnType<typeof createLayoutCacheKey>>, layout: LayoutTreeDto) {
  const database = await openLocalCache();
  return new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(LOCAL_STORE, "readwrite");
    transaction.objectStore(LOCAL_STORE).put({ cacheKey: getLocalCacheKey(key), ...key, layout, lastActivity: Date.now() } satisfies LocalLayoutRecord);
    transaction.oncomplete = () => { database.close(); resolve(); };
    transaction.onerror = () => { database.close(); reject(transaction.error || new Error("Could not save layout cache")); };
  });
}
const trpcData = <T>(payload: any): T => {
  if (payload?.error) throw new Error(payload.error.json?.message || payload.error.message || "Layout cache request failed");
  const result = payload?.result?.data?.json ?? payload?.result?.data;
  if (result === undefined) throw new Error("Layout cache request returned no result");
  return result as T;
};

async function signature(value: unknown) {
  const bytes = new TextEncoder().encode(stableSerializeLayoutInput(value));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((part) => part.toString(16).padStart(2, "0")).join("");
}

export function stableSerializeLayoutInput(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableSerializeLayoutInput).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableSerializeLayoutInput(item)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export async function createLayoutCacheKey(treeKey: string, data: unknown, settings: unknown) {
  const layoutData = getLayoutCacheDataInput(data, settings);
  return {
    sessionId: getGuestSessionId(), treeKey,
    dataSignature: await signature(layoutData), settingsSignature: await signature(settings),
    engineVersion: ENGINE_VERSION,
  };
}

export function getLayoutCacheDataInput(data: unknown, settings?: unknown) {
  const showAllPeople = Boolean(settings && typeof settings === "object" && "show_all_people" in settings && settings.show_all_people);
  const solverData = showAllPeople && Array.isArray(data)
    ? data.filter((person) => person && typeof person === "object" && !person.to_add && !person._new_rel_data)
    : data;
  if (!Array.isArray(solverData) || !solverData.every((person) => person && typeof person.id === "string" && person.data && person.rels)) return solverData;
  return toObservableFamilyModel(solverData as Data);
}

export async function loadCachedLayout(key: Awaited<ReturnType<typeof createLayoutCacheKey>>): Promise<LayoutTreeDto | null> {
  const cacheKey = getLocalCacheKey(key);
  const memoryEntry = memoryLayouts.get(cacheKey);
  if (memoryEntry && Date.now() - memoryEntry.lastActivity < CACHE_TTL_MS) {
    memoryEntry.lastActivity = Date.now();
    return memoryEntry.layout;
  }
  if (memoryEntry) memoryLayouts.delete(cacheKey);
  try {
    const localLayout = await readLocalLayout(key);
    if (localLayout) {
      memoryLayouts.set(cacheKey, { layout: localLayout, lastActivity: Date.now() });
      return localLayout;
    }
  } catch (storageError) {
    console.warn("Local layout cache is unavailable", storageError);
  }
  if (!key.treeKey.startsWith("account:")) return null;
  try {
    const response = await fetch(`${serverUrl}/trpc/layoutCache.load?input=${encodeURIComponent(JSON.stringify(key))}`, { credentials: "include" });
    if (!response.ok) throw new Error(`Layout cache load failed (HTTP ${response.status})`);
    const layout = trpcData<LayoutTreeDto | null>(await response.json());
    if (layout) {
      memoryLayouts.set(cacheKey, { layout, lastActivity: Date.now() });
      try { await writeLocalLayout(key, layout); }
      catch (storageError) { console.warn("Local layout cache is unavailable", storageError); }
    }
    return layout;
  } catch (cacheError) {
    console.warn("Backend layout cache is unavailable", cacheError);
    return null;
  }
}

export async function saveCachedLayout(key: Awaited<ReturnType<typeof createLayoutCacheKey>>, layout: LayoutTreeDto, options: { backend?: boolean } = {}) {
  memoryLayouts.set(getLocalCacheKey(key), { layout, lastActivity: Date.now() });
  try { await writeLocalLayout(key, layout); }
  catch (storageError) { console.warn("Local layout cache is unavailable", storageError); }
  if (options.backend === false || !key.treeKey.startsWith("account:")) return;
  try {
    const response = await fetch(`${serverUrl}/trpc/layoutCache.save`, {
      method: "POST", credentials: "include", headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...key, layout }),
    });
    if (!response.ok) throw new Error(`Layout cache save failed (HTTP ${response.status})`);
    trpcData<{ saved: boolean }>(await response.json());
  } catch (cacheError) {
    console.warn("Backend layout cache is unavailable; keeping the local session cache", cacheError);
  }
}
