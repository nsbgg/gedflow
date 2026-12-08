import { createHash } from "node:crypto";
import { db } from "@gedflow/db";
import { genealogyTree } from "@gedflow/db/schema/genealogy";
import { treeChange } from "@gedflow/db/schema/mcp";
import { and, desc, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { genderSchema } from "../domain/gender";
import { canonicalDocument, validateDocumentReferences, type CanonicalDocument } from "./tree-document";
import { syncNormalizedTree } from "./tree-storage";
import { recordTreeHistory, type HistoryActor } from "./tree-history";
import { assertUnlockedChanges, collaborativeWrite } from './collaboration';
export const editBase = {
    treeId: z.string().min(1).max(200),
    expectedRevision: z.number().int().nonnegative(),
    requestId: z.string().min(1).max(128).describe("Unique operation ID; reuse the same ID only when retrying the identical operation"),
};
const personFields = {
    name: z.string().trim().min(1).max(300),
    gender: genderSchema,
    isLiving: z.boolean(),
    notes: z.array(z.string().max(20000)).max(100),
};
export const createPersonInput = z.object({ ...editBase, name: personFields.name,
    gender: personFields.gender.default("U"), isLiving: personFields.isLiving.optional(),
    notes: personFields.notes.default([]), birthDate: z.string().max(120).optional(), birthPlace: z.string().max(500).optional(),
}).strict();
export const updatePersonInput = z.object({ ...editBase, personId: z.string().min(1).max(200),
    name: personFields.name.optional(), gender: personFields.gender.optional(),
    isLiving: personFields.isLiving.optional(), notes: personFields.notes.optional(),
}).strict();
const relationshipFields = {
    type: z.enum(["partner", "parent_child", "guardian", "other"]),
    personIds: z.array(z.string().min(1).max(200)).min(1).max(2),
    childIds: z.array(z.string().min(1).max(200)).max(100).default([]),
    subtype: z.string().max(100).optional(), startDate: z.string().max(120).optional(), endDate: z.string().max(120).optional(),
};
export const createRelationshipInput = z.object({ ...editBase, ...relationshipFields }).strict();
export const updateRelationshipInput = z.object({ ...editBase, relationshipId: z.string().min(1).max(200), ...relationshipFields }).strict();
export async function getOwnedTree(userId: string, id: string) {
    const [tree] = await db.select().from(genealogyTree).where(and(eq(genealogyTree.id, id), eq(genealogyTree.ownerUserId, userId))).limit(1);
    if (!tree)
        throw new TRPCError({ code: "NOT_FOUND", message: "Family tree not found" });
    return tree;
}
export function listOwnedTrees(userId: string) {
    return db.select({ id: genealogyTree.id, title: genealogyTree.title, revision: genealogyTree.revision, updatedAt: genealogyTree.updatedAt })
        .from(genealogyTree).where(eq(genealogyTree.ownerUserId, userId)).orderBy(desc(genealogyTree.updatedAt));
}
function validateNewRelationship(document: CanonicalDocument, relation: CanonicalDocument["relationships"][number]) {
    if (relation.type === "partner" && (relation.personIds.length !== 2 || relation.childIds.length !== 0)) {
        throw new Error("A partnership needs exactly two people and no childIds; add parent-child relations separately");
    }
    if (relation.type === "parent_child" && !relation.childIds.length)
        throw new Error("A parent-child relation needs at least one child");
    validateDocumentReferences(document);
    const children = new Map<string, string[]>();
    for (const item of document.relationships)
        if (item.type === "parent_child") {
            for (const parent of item.personIds)
                children.set(parent, [...(children.get(parent) || []), ...item.childIds]);
        }
    // Detect actual ancestry cycles; cousin marriages remain valid.
    const visiting = new Set<string>(), visited = new Set<string>();
    const visit = (id: string) => {
        if (visiting.has(id))
            throw new Error("This relationship would create an ancestry cycle");
        if (visited.has(id))
            return;
        visiting.add(id);
        for (const child of children.get(id) || [])
            visit(child);
        visiting.delete(id);
        visited.add(id);
    };
    for (const id of children.keys())
        visit(id);
}
async function editTree<T extends Record<string, unknown>>(userId: string, operation: string, input: z.infer<typeof createPersonInput> | z.infer<typeof updatePersonInput> | z.infer<typeof createRelationshipInput> | z.infer<typeof updateRelationshipInput>, edit: (document: CanonicalDocument) => T, actor?: HistoryActor): Promise<T & { treeId: string; revision: number }> {
    const { expectedRevision, requestId, treeId, ...payload } = input;
    const requestHash = createHash("sha256").update(JSON.stringify({ operation, payload })).digest("hex");
    return collaborativeWrite(treeId, userId, () => db.transaction(async (tx) => {
        const { tree } = await treeAccess(userId, treeId, 'write', tx);
        if (!tree)
            throw new TRPCError({ code: "NOT_FOUND", message: "Family tree not found" });
        const [receipt] = await tx.select().from(treeChange).where(and(eq(treeChange.treeId, treeId), eq(treeChange.requestId, requestId))).limit(1);
        if (receipt) {
            if (receipt.requestHash !== requestHash)
                throw new TRPCError({ code: "CONFLICT", message: "This requestId was already used for a different operation" });
            return receipt.result as T & { treeId: string; revision: number };
        }
        if (tree.revision !== expectedRevision)
            throw new TRPCError({ code: "CONFLICT", message: "The tree changed. Reload it and retry with its current revision" });
        const previous = canonicalDocument.parse(tree.data);
        const document = structuredClone(previous);
        let details: T;
        try {
            details = edit(document);
            validateDocumentReferences(document);
            canonicalDocument.parse(document);
        }
        catch (error) {
            throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "Invalid tree edit" });
        }
        const revision = tree.revision + 1;
        assertUnlockedChanges(treeId, userId, previous, document);
        const changed = await tx.update(genealogyTree).set({ data: document, revision })
            .where(and(eq(genealogyTree.id, treeId), eq(genealogyTree.revision, expectedRevision))).returning({ id: genealogyTree.id });
        if (!changed.length)
            throw new TRPCError({ code: "CONFLICT", message: "The tree changed. Reload it before editing" });
        await syncNormalizedTree(tx, treeId, document, previous);
        await recordTreeHistory(tx, { treeId, revision, userId, operation, before: { title: tree.title, document: previous }, after: { title: tree.title, document }, actor });
        const result = { treeId, revision, ...details };
        await tx.insert(treeChange).values({ treeId, requestId, userId, requestHash, revision, operation, result });
        return result;
    }));
}
export function createPerson(userId: string, raw: z.input<typeof createPersonInput>, actor?: HistoryActor) {
    const input = createPersonInput.parse(raw);
    return editTree(userId, "create_person", input, document => {
        const lifeStatus = input.isLiving === undefined ? undefined : input.isLiving ? 'living' as const : 'deceased' as const;
        const person = { id: crypto.randomUUID(), gender: input.gender, isLiving: input.isLiving, lifeStatus,
            names: [{ value: input.name, type: "birth" }], notes: input.notes,
            events: input.birthDate || input.birthPlace ? [{ type: "BIRT", date: input.birthDate || "", place: input.birthPlace || "" }] : [],
            residences: [], media: [], rawData: input.isLiving === undefined ? {} : { lifeStatus, living: input.isLiving },
        };
        document.people.push(person);
        return { person, layoutChanged: true };
    }, actor);
}
export function updatePerson(userId: string, raw: z.input<typeof updatePersonInput>, actor?: HistoryActor) {
    const input = updatePersonInput.parse(raw);
    return editTree(userId, "update_person", input, document => {
        const person = document.people.find(person => person.id === input.personId);
        if (!person)
            throw new Error("Person not found in this tree");
        if (input.name !== undefined)
            person.names = [{ ...person.names[0], value: input.name, type: person.names[0]?.type || "birth" }, ...person.names.slice(1)];
        if (input.gender !== undefined)
            person.gender = input.gender;
        if (input.isLiving !== undefined) {
            person.isLiving = input.isLiving;
            person.lifeStatus = input.isLiving ? 'living' : 'deceased';
            person.rawData = { ...person.rawData, lifeStatus: person.lifeStatus, living: input.isLiving };
        }
        if (input.notes !== undefined)
            person.notes = input.notes;
        return { person, layoutChanged: input.gender !== undefined };
    }, actor);
}
export function createRelationship(userId: string, raw: z.input<typeof createRelationshipInput>, actor?: HistoryActor) {
    const input = createRelationshipInput.parse(raw);
    return editTree(userId, "create_relationship", input, document => {
        const relation = { id: crypto.randomUUID(), type: input.type, personIds: input.personIds, childIds: input.childIds,
            subtype: input.subtype, startDate: input.startDate, endDate: input.endDate, events: [], source: "user" as const };
        document.relationships.push(relation);
        validateNewRelationship(document, relation);
        return { relationship: relation, layoutChanged: true };
    }, actor);
}
export function updateRelationship(userId: string, raw: z.input<typeof updateRelationshipInput>, actor?: HistoryActor) {
    const input = updateRelationshipInput.parse(raw);
    return editTree(userId, "update_relationship", input, document => {
        const relation = document.relationships.find(relation => relation.id === input.relationshipId);
        if (!relation)
            throw new Error("Relationship not found in this tree");
        Object.assign(relation, { type: input.type, personIds: input.personIds, childIds: input.childIds,
            subtype: input.subtype, startDate: input.startDate, endDate: input.endDate });
        validateNewRelationship(document, relation);
        return { relationship: relation, layoutChanged: true };
    }, actor);
}
import { treeAccess } from './tree-access';
