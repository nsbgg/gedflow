import type { Data } from "../types/data";
import { createGedflowJson } from "../utils/gedflow-json";
import { readRelationshipTypeDefinitions, type RelationshipTypeDefinition } from '../utils/relationship-type-definitions';
import { applyGuestHistory, exportGuestHistory, getGuestHistory, listGuestHistory, previewGuestHistory } from "../storage/guest-history";
import { emptyResearchData, readResearchData, researchDataSchema, pruneResearchPeople, type ResearchData } from '@gedflow/api/domain/research';
import { compactHistoryArchive, expandHistoryArchive, type HistoryArchive } from '@gedflow/api/domain/history-archive';
const serverUrl = (import.meta.env.VITE_SERVER_URL as string | undefined) || "http://localhost:3000";
type TrpcResponse<T> = {
    result?: {
        data?: {
            json?: T;
        };
    };
    error?: {
        message?: string;
        json?: {
            message?: string;
        };
        data?: {
            message?: string;
            code?: string;
        };
    };
};
async function callTreeApi<T>(procedure: "create" | "get" | "update" | "delete" | "list" | "history" | "historyDetail" | "historyExport" | "historyImport" | "historyPreview" | "historyApply", input?: unknown): Promise<T> {
    const isQuery = ["list", "get", "history", "historyDetail", "historyExport", "historyPreview"].includes(procedure);
    const endpoint = isQuery && input !== undefined
        ? `${serverUrl}/trpc/tree.${procedure}?input=${encodeURIComponent(JSON.stringify(input))}`
        : `${serverUrl}/trpc/tree.${procedure}`;
    const response = await fetch(endpoint, {
        method: isQuery ? "GET" : "POST",
        credentials: "include",
        ...(isQuery ? {} : {
            headers: { "content-type": "application/json" },
            body: input === undefined ? undefined : JSON.stringify(input),
        }),
    });
    const responseText = await response.text();
    let payload: TrpcResponse<T>;
    try {
        payload = JSON.parse(responseText) as TrpcResponse<T>;
    }
    catch (parseError) {
        const contentType = response.headers.get("content-type") || "unknown";
        throw new Error(`Tree ${procedure} returned an invalid server response (HTTP ${response.status}, ${contentType})`, { cause: parseError });
    }
    if (!response.ok || payload.error) {
        const message = payload.error?.json?.message || payload.error?.message || payload.error?.data?.message;
        if (response.status === 413)
            throw new Error("This family tree is too large to save. Please remove some images or import it as a guest tree.");
        throw new Error(message || `Tree ${procedure} failed`);
    }
    const result = payload.result?.data?.json ?? (payload.result?.data as unknown as T | undefined);
    if (result === undefined)
        throw new Error(`Tree ${procedure} returned no result`);
    return result;
}
const treeRevisions = new Map<string, number>();
const treeRelationshipTypes = new Map<string, RelationshipTypeDefinition[]>();
const treeResearch = new Map<string, ResearchData>();
export const knownTreeRevision = (id: string) => treeRevisions.get(id);
export async function createAccountTree(title: string, data: Data, relationshipTypes: RelationshipTypeDefinition[] = [], research: ResearchData = emptyResearchData()) {
    const savedResearch = pruneResearchPeople(researchDataSchema.parse(research), data.map(person => person.id));
    const created = await callTreeApi<{
        id: string;
        revision: number;
    }>("create", { title, sourceFormat: "native", data: createGedflowJson(data, { relationshipTypes, research: savedResearch }) });
    treeRevisions.set(created.id, created.revision);
    treeRelationshipTypes.set(created.id, structuredClone(relationshipTypes));
    treeResearch.set(created.id, structuredClone(savedResearch));
    return created;
}
export type AccountTree = {
    role?: 'owner' | 'editor' | 'viewer';
    id: string;
    title: string;
    sourceFormat: "gedcom" | "json" | "native" | null;
    updatedAt: string | Date;
};
export function listAccountTrees() {
    return callTreeApi<AccountTree[]>("list");
}
export type AccountTreeDocument = {
    role?: 'owner' | 'editor' | 'viewer';
    id: string;
    title: string;
    sourceFormat: AccountTree["sourceFormat"];
    data: unknown;
    revision: number;
};
export async function getAccountTree(id: string, isCurrent = () => true) {
    if (!isCurrent()) return undefined;
    const tree = await callTreeApi<AccountTreeDocument | null>("get", { id });
    if (!isCurrent()) return undefined;
    if (tree) {
        treeRevisions.set(tree.id, tree.revision);
        treeRelationshipTypes.set(tree.id, readRelationshipTypeDefinitions(tree.data));
        treeResearch.set(tree.id, readResearchData(tree.data));
    }
    return tree;
}
export async function updateAccountTree(id: string, data: Data, title?: string, operation: "update_tree" | "update_person" | "create_person" | "delete_person" = "update_tree", relationshipTypes = treeRelationshipTypes.get(id), research = treeResearch.get(id)) {
    const expectedRevision = treeRevisions.get(id);
    if (expectedRevision === undefined)
        throw new Error("Reload this tree before saving changes");
    const savedResearch = research === undefined ? undefined : pruneResearchPeople(researchDataSchema.parse(research), data.map(person => person.id));
    const result = await callTreeApi<{
        updated: boolean;
        revision: number;
    }>("update", { id, expectedRevision, ...(title ? { title } : {}), operation, data: createGedflowJson(data, { relationshipTypes, research: savedResearch }) });
    treeRevisions.set(id, result.revision);
    if (relationshipTypes !== undefined) treeRelationshipTypes.set(id, structuredClone(relationshipTypes));
    if (savedResearch !== undefined) treeResearch.set(id, structuredClone(savedResearch));
    return result;
}
export function deleteAccountTree(id: string) {
    return callTreeApi<{
        deleted: boolean;
    }>("delete", { id });
}

export type HistoryDifference = { entity: string; id: string; label: string; field: string; before: unknown; after: unknown; relatedPeople?: string[] };
export type TreeHistoryEntry = { revision: number; actorName: string; source: "web" | "mcp" | "baseline" | "import"; operation: string; targetRevision: number | null; createdAt: string | Date };
export type TreeHistoryList = { currentRevision: number; entries: TreeHistoryEntry[]; nextCursor: number | null };
export type TreeHistoryDetail = TreeHistoryEntry & { currentRevision: number; differences: HistoryDifference[]; canUndo: boolean };
export type TreeHistoryPreview = { currentRevision: number; targetRevision: number; mode: "undo" | "restore"; differences: HistoryDifference[] };
export type TreeHistoryArchive = { version: 1; entries: Array<TreeHistoryEntry & { before: unknown; after: unknown }> };
export const listTreeHistory = (treeId: string, beforeRevision?: number) => treeId === "guest:current" ? listGuestHistory(beforeRevision) : callTreeApi<TreeHistoryList>("history", { treeId, beforeRevision });
export const getTreeHistory = (treeId: string, revision: number) => treeId === "guest:current" ? getGuestHistory(revision) : callTreeApi<TreeHistoryDetail>("historyDetail", { treeId, revision });
export async function exportTreeHistoryArchive(treeId: string): Promise<HistoryArchive> {
    const archive = treeId === "guest:current" ? await exportGuestHistory() : await callTreeApi<HistoryArchive>("historyExport", { treeId, compact: true });
    return archive.version === 2 ? archive : compactHistoryArchive(expandHistoryArchive(archive));
}
export async function importTreeHistoryArchive(treeId: string, archive: TreeHistoryArchive | HistoryArchive) {
    const compact = compactHistoryArchive(expandHistoryArchive(archive));
    const result = await callTreeApi<{ revision: number }>("historyImport", { treeId, archive: compact });
    treeRevisions.set(treeId, result.revision);
    return result;
}
export const previewTreeHistory = (treeId: string, revision: number, mode: "undo" | "restore") => treeId === "guest:current" ? previewGuestHistory(revision, mode) : callTreeApi<TreeHistoryPreview>("historyPreview", { treeId, revision, mode });
export async function applyTreeHistory(treeId: string, preview: TreeHistoryPreview, requestId: string) {
    if (treeId === "guest:current") return applyGuestHistory(preview);
    const result = await callTreeApi<{ treeId: string; revision: number }>("historyApply", { treeId, revision: preview.targetRevision, mode: preview.mode, expectedRevision: preview.currentRevision, requestId });
    treeRevisions.set(treeId, result.revision);
    return result;
}
