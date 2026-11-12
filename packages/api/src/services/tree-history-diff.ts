import { isDeepStrictEqual } from "node:util";
import type { CanonicalDocument } from "./tree-document";

export type TreeState = { title: string; document: CanonicalDocument };
export type HistoryDifference = { entity: string; id: string; label: string; field: string; path: string[]; before: unknown; after: unknown; relatedPeople?: string[] };
const collections = ["people", "relationships", "images"] as const;
const label = (item: any) => item?.names?.[0]?.value || item?.name || item?.type || item?.id || "Tree";

/** Entity IDs keep comparisons stable when unrelated arrays are reordered. */
export function diffTreeStates(before: TreeState, after: TreeState): HistoryDifference[] {
  const differences: HistoryDifference[] = [];
  const people = new Map([...before.document.people, ...after.document.people].map(person => [person.id, person]));
  const personName = (id: string) => {
    const person = people.get(id);
    return person?.names.find(name => name.type === "birth")?.value || person?.names[0]?.value || id;
  };
  const add = (entity: string, id: string, name: string, field: string, oldValue: unknown, newValue: unknown, path = [field], relatedPeople?: string[]) => {
    if (isDeepStrictEqual(oldValue, newValue)) return;
    if (field !== "*" && oldValue && newValue && typeof oldValue === "object" && typeof newValue === "object" && !Array.isArray(oldValue) && !Array.isArray(newValue)) {
      for (const key of new Set([...Object.keys(oldValue), ...Object.keys(newValue)])) {
        add(entity, id, name, `${field}.${key}`, (oldValue as any)[key], (newValue as any)[key], [...path, key], relatedPeople);
      }
    } else differences.push({ entity, id, label: name, field, path, before: oldValue ?? null, after: newValue ?? null, ...(relatedPeople?.length ? { relatedPeople } : {}) });
  };
  add("tree", "tree", "Tree", "title", before.title, after.title);
  // Document-level import metadata is also reversible.
  for (const key of new Set([...Object.keys(before.document), ...Object.keys(after.document)])) {
    if (!(collections as readonly string[]).includes(key)) add("document", "document", "Tree", key, before.document[key], after.document[key]);
  }
  for (const collection of collections) {
    const oldItems = new Map<string, any>(before.document[collection].map(item => [item.id, item]));
    const newItems = new Map<string, any>(after.document[collection].map(item => [item.id, item]));
    for (const id of new Set([...oldItems.keys(), ...newItems.keys()])) {
      const oldItem = oldItems.get(id), newItem = newItems.get(id);
      const item = newItem || oldItem;
      const relatedPeople = collection === "relationships"
        ? [...new Set([...(oldItem?.personIds || []), ...(oldItem?.childIds || []), ...(newItem?.personIds || []), ...(newItem?.childIds || [])])].map(personName)
        : collection === "images" && (oldItem?.personId || newItem?.personId) ? [personName(oldItem?.personId || newItem?.personId)] : undefined;
      if (!oldItem || !newItem) add(collection, id, label(item), "*", oldItem, newItem, ["*"], relatedPeople);
      else for (const field of new Set([...Object.keys(oldItem), ...Object.keys(newItem)])) add(collection, id, label(item), field, oldItem[field], newItem[field], [field], relatedPeople);
    }
  }
  return differences;
}

const readPath = (value: any, path: string[]) => path.reduce((item, key) => item && Object.hasOwn(item, key) ? item[key] : undefined, value);
function restorePath(target: any, before: any, path: string[]) {
  const key = path.at(-1)!;
  const parentPath = path.slice(0, -1);
  const oldParent = readPath(before, parentPath);
  const targetParent = readPath(target, parentPath);
  if (oldParent && Object.hasOwn(oldParent, key)) Object.defineProperty(targetParent, key, { value: structuredClone(oldParent[key]), writable: true, enumerable: true, configurable: true });
  else delete targetParent[key];
}

/** Revert only changed fields. A later edit to the same field is a conflict. */
export function undoTreeChange(before: TreeState, after: TreeState, current: TreeState): TreeState {
  const result = structuredClone(current);
  for (const difference of diffTreeStates(before, after)) {
    const { entity, id, field, path } = difference;
    if (entity === "tree") {
      if (current.title !== after.title) throw new Error("Tree title was edited later");
      result.title = before.title;
      continue;
    }
    if (entity === "document") {
      if (!isDeepStrictEqual(readPath(current.document, path), readPath(after.document, path))) throw new Error(`Tree ${field} was edited later`);
      restorePath(result.document, before.document, path);
      continue;
    }
    const collection = entity as typeof collections[number];
    const oldItem = before.document[collection].find(item => item.id === id) as any;
    const newItem = after.document[collection].find(item => item.id === id) as any;
    const liveItem = current.document[collection].find(item => item.id === id) as any;
    if (field === "*") {
      if (!isDeepStrictEqual(liveItem, newItem)) throw new Error(`${difference.label} was edited later`);
      (result.document[collection] as any[]) = result.document[collection].filter(item => item.id !== id);
      if (oldItem) (result.document[collection] as any[]).push(structuredClone(oldItem));
    } else {
      if (!liveItem || !isDeepStrictEqual(readPath(liveItem, path), readPath(newItem, path))) throw new Error(`${difference.label}: ${field} was edited later`);
      const target = result.document[collection].find(item => item.id === id) as any;
      restorePath(target, oldItem, path);
    }
  }
  return result;
}
