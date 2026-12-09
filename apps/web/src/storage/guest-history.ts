import type { Data } from "../types/data";
import type { HistoryDifference, TreeHistoryDetail, TreeHistoryList, TreeHistoryPreview } from "../auth/tree-api";
import { loadGuestTree, saveGuestTree, type GuestHistoryRecord } from "./guest-tree";
import { getInitialMainId } from "../utils/import-layout";
import { createGedflowJson } from '../utils/gedflow-json';
import type { RelationshipTypeDefinition } from '../utils/relationship-type-definitions';
import { emptyResearchData, type ResearchData } from '@gedflow/api/domain/research';

function differences(before: Data, after: Data, beforeTypes: RelationshipTypeDefinition[] = [], afterTypes: RelationshipTypeDefinition[] = [], beforeResearch: ResearchData = emptyResearchData(), afterResearch: ResearchData = emptyResearchData()): HistoryDifference[] {
  const result: HistoryDifference[] = [];
  const oldPeople = new Map(before.map(person => [person.id, person]));
  const newPeople = new Map(after.map(person => [person.id, person]));
  for (const id of new Set([...oldPeople.keys(), ...newPeople.keys()])) {
    const oldPerson = oldPeople.get(id);
    const newPerson = newPeople.get(id);
    const label = String(newPerson?.data.name || oldPerson?.data.name || id);
    if (!oldPerson || !newPerson) {
      result.push({ entity: "people", id, label, field: "*", before: oldPerson || null, after: newPerson || null });
      continue;
    }
    for (const section of ["data", "rels"] as const) {
      const oldValues = oldPerson[section] as Record<string, unknown>;
      const newValues = newPerson[section] as Record<string, unknown>;
      for (const field of new Set([...Object.keys(oldValues), ...Object.keys(newValues)])) {
        const oldValue = oldValues[field] ?? null;
        const newValue = newValues[field] ?? null;
        if (JSON.stringify(oldValue) !== JSON.stringify(newValue)) {
          result.push({ entity: "people", id, label, field: `${section}.${field}`, before: oldValue, after: newValue });
        }
      }
    }
  }
  if (JSON.stringify(beforeTypes) !== JSON.stringify(afterTypes)) {
    result.push({ entity: 'tree', id: 'relationshipTypes', label: 'Relationship types', field: 'relationshipTypes', before: beforeTypes, after: afterTypes });
  }
  if (JSON.stringify(beforeResearch) !== JSON.stringify(afterResearch)) {
    result.push({ entity: 'tree', id: 'research', label: 'Research', field: 'research', before: beforeResearch, after: afterResearch });
  }
  return result;
}

function entrySummary(entry: GuestHistoryRecord) {
  return { revision: entry.revision, actorName: "Guest", source: "web" as const, operation: entry.operation, targetRevision: null, createdAt: entry.createdAt };
}

async function getRecord() {
  const record = await loadGuestTree();
  if (!record) throw new Error("The guest tree is no longer available.");
  return record;
}

export async function listGuestHistory(beforeRevision?: number): Promise<TreeHistoryList> {
  const record = await loadGuestTree();
  const history = record?.history || [];
  const entries = history.filter(entry => beforeRevision === undefined || entry.revision < beforeRevision).slice(-20).reverse();
  return { currentRevision: history.at(-1)?.revision || 0, entries: entries.map(entrySummary), nextCursor: entries.length === 20 && history.some(entry => entry.revision < entries.at(-1)!.revision) ? entries.at(-1)!.revision : null };
}

export async function exportGuestHistory() {
  const record = await loadGuestTree();
  return {
    version: 1 as const,
    entries: (record?.history || []).map(entry => ({
      ...entrySummary(entry),
      before: { title: record?.title || 'Family tree', document: createGedflowJson(entry.before, { title: record?.title, relationshipTypes: entry.beforeRelationshipTypes ?? [], research: entry.beforeResearch ?? emptyResearchData() }) },
      after: { title: record?.title || 'Family tree', document: createGedflowJson(entry.after, { title: record?.title, relationshipTypes: entry.afterRelationshipTypes ?? [], research: entry.afterResearch ?? emptyResearchData() }) },
    })),
  };
}

export async function getGuestHistory(revision: number): Promise<TreeHistoryDetail> {
  const record = await getRecord();
  const entry = record.history?.find(item => item.revision === revision);
  if (!entry) throw new Error("This guest revision is no longer available.");
  const currentRevision = record.history?.at(-1)?.revision || 0;
  return { ...entrySummary(entry), currentRevision, differences: differences(entry.before, entry.after, entry.beforeRelationshipTypes, entry.afterRelationshipTypes, entry.beforeResearch, entry.afterResearch), canUndo: revision === currentRevision };
}

export async function previewGuestHistory(revision: number, mode: "undo" | "restore"): Promise<TreeHistoryPreview> {
  const record = await getRecord();
  const entry = record.history?.find(item => item.revision === revision);
  if (!entry) throw new Error("This guest revision is no longer available.");
  const currentRevision = record.history?.at(-1)?.revision || 0;
  if (mode === "undo" && revision !== currentRevision) throw new Error("Only the latest guest change can be undone. Restore an earlier version instead.");
  const target = mode === "undo" ? entry.before : entry.after;
  const targetTypes = mode === 'undo' ? entry.beforeRelationshipTypes : entry.afterRelationshipTypes;
  const targetResearch = mode === 'undo' ? entry.beforeResearch : entry.afterResearch;
  return { currentRevision, targetRevision: revision, mode, differences: differences(record.data, target, record.relationshipTypes, targetTypes, record.research, targetResearch) };
}

export async function applyGuestHistory(preview: TreeHistoryPreview) {
  const record = await getRecord();
  const currentRevision = record.history?.at(-1)?.revision || 0;
  if (currentRevision !== preview.currentRevision) throw new Error("The guest tree changed. Review the revision again.");
  const entry = record.history?.find(item => item.revision === preview.targetRevision);
  if (!entry) throw new Error("This guest revision is no longer available.");
  if (preview.mode === "undo" && entry.revision !== currentRevision) throw new Error("Only the latest guest change can be undone.");
  const target = preview.mode === "undo" ? entry.before : entry.after;
  const mainId = target.some(person => person.id === record.mainId) ? record.mainId : getInitialMainId(target);
  const targetTypes = preview.mode === 'undo' ? entry.beforeRelationshipTypes : entry.afterRelationshipTypes;
  const targetResearch = preview.mode === 'undo' ? entry.beforeResearch : entry.afterResearch;
  await saveGuestTree(target, mainId, undefined, preview.mode === "undo" ? "undo_change" : "restore_revision", undefined, targetTypes ?? [], targetResearch ?? emptyResearchData());
}
