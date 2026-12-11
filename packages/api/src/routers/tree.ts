import { db } from "@gedflow/db";
import { genealogyTree, treeMember } from "@gedflow/db/schema/genealogy";
import { and, desc, eq, or, sql } from "drizzle-orm";
import { treeAccess, viewerDocument } from '../services/tree-access';
import { assertUnlockedChanges, collaborationPresence, collaborativeWrite } from '../services/collaboration';
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure, router } from "../index";
import { canonicalDocument, validateDocumentReferences } from "../services/tree-document";
import { syncNormalizedTree } from "../services/tree-storage";
import { collectTreeDateIds, removeUnreferencedDates } from '../services/date-cleanup';
import { recordTreeHistory, listTreeHistory, getTreeHistory, exportTreeHistory, importTreeHistory, previewTreeHistory, applyTreeHistory, historyListInput, historyDetailInput, historyPreviewInput, historyApplyInput } from "../services/tree-history";
import { createPerson, createPersonInput, updatePerson, updatePersonInput, createRelationship, createRelationshipInput, updateRelationship, updateRelationshipInput } from "../services/tree-editing";
export const treeRouter = router({
    list: protectedProcedure.query(async ({ ctx }) => {
        return db
            .select({
            id: genealogyTree.id,
            title: genealogyTree.title,
            sourceFormat: genealogyTree.sourceFormat,
            updatedAt: genealogyTree.updatedAt,
            role: sql<'owner' | 'editor' | 'viewer'>`CASE WHEN ${genealogyTree.ownerUserId} = ${ctx.session.user.id} THEN 'owner' ELSE ${treeMember.role} END`,
        })
            .from(genealogyTree)
            .leftJoin(treeMember, and(eq(treeMember.treeId, genealogyTree.id), eq(treeMember.userId, ctx.session.user.id)))
            .where(or(eq(genealogyTree.ownerUserId, ctx.session.user.id), eq(treeMember.userId, ctx.session.user.id)))
            .orderBy(desc(genealogyTree.updatedAt));
    }),
    get: protectedProcedure
        .input(z.object({ id: z.string().min(1) }))
        .query(async ({ ctx, input }) => {
        try {
          const { tree, role } = await treeAccess(ctx.session.user.id, input.id);
          return { ...tree, role, data: role === 'viewer' ? viewerDocument(tree.data) : tree.data };
        } catch (error) {
          if (error instanceof TRPCError && error.code === 'NOT_FOUND') return null;
          throw error;
        }
    }),
    create: protectedProcedure
        .input(z.object({
        title: z.string().trim().min(1).max(160),
        sourceFormat: z.enum(["gedcom", "json", "native"]).default("native"),
        data: canonicalDocument,
    }))
        .mutation(async ({ ctx, input }) => {
        try {
            validateDocumentReferences(input.data);
        }
        catch (error) {
            throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "Invalid document" });
        }
        const id = crypto.randomUUID();
        await db.transaction(async (transaction) => {
            await transaction.insert(genealogyTree).values({
                id,
                ownerUserId: ctx.session.user.id,
                title: input.title,
                sourceFormat: input.sourceFormat,
                data: input.data,
            });
            await transaction.insert(treeMember).values({
                treeId: id,
                userId: ctx.session.user.id,
                role: "owner",
            });
            await syncNormalizedTree(transaction, id, input.data);
            await recordTreeHistory(transaction, { treeId: id, revision: 0, userId: ctx.session.user.id, operation: "create_tree", before: null, after: { title: input.title, document: input.data } });
        });
        return { id, revision: 0 };
    }),
    update: protectedProcedure
        .input(z.object({
        id: z.string().min(1),
        expectedRevision: z.number().int().nonnegative(),
        title: z.string().trim().min(1).max(160).optional(),
        operation: z.enum(["update_tree", "update_person", "create_person", "delete_person"]).optional(),
        data: canonicalDocument,
    }))
        .mutation(async ({ ctx, input }) => {
        return collaborativeWrite(input.id, ctx.session.user.id, () => db.transaction(async (tx) => {
            const { tree: current } = await treeAccess(ctx.session.user.id, input.id, 'write', tx);
            if (!current)
                throw new TRPCError({ code: "NOT_FOUND", message: "Family tree not found" });
            if (current.revision !== input.expectedRevision)
                throw new TRPCError({ code: "CONFLICT", message: "The tree was changed by another connection. Reload it before saving." });
            try {
                validateDocumentReferences(input.data);
            }
            catch (error) {
                throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "Invalid document" });
            }
            const revision = current.revision + 1;
            assertUnlockedChanges(input.id, ctx.session.user.id, canonicalDocument.parse(current.data), input.data);
            const updated = await tx.update(genealogyTree).set({ ...(input.title === undefined ? {} : { title: input.title }), data: input.data, revision })
                .where(and(eq(genealogyTree.id, input.id), eq(genealogyTree.revision, input.expectedRevision))).returning({ id: genealogyTree.id });
            if (!updated.length)
                throw new TRPCError({ code: "CONFLICT", message: "The tree changed. Reload it before saving." });
            await syncNormalizedTree(tx, input.id, input.data, canonicalDocument.parse(current.data));
            await recordTreeHistory(tx, { treeId: input.id, revision, userId: ctx.session.user.id, operation: input.operation || "update_tree",
                before: { title: current.title, document: canonicalDocument.parse(current.data) }, after: { title: input.title ?? current.title, document: input.data } });
            return { updated: true, revision };
        }));
    }),
    history: protectedProcedure.input(historyListInput).query(({ ctx, input }) => listTreeHistory(ctx.session.user.id, input)),
    historyDetail: protectedProcedure.input(historyDetailInput).query(({ ctx, input }) => getTreeHistory(ctx.session.user.id, input)),
    historyExport: protectedProcedure.input(historyDetailInput.pick({ treeId: true }).extend({ compact: z.boolean().optional() })).query(({ ctx, input }) => exportTreeHistory(ctx.session.user.id, input)),
    historyImport: protectedProcedure.input(z.object({ treeId: z.string().min(1), archive: z.any() })).mutation(({ ctx, input }) => importTreeHistory(ctx.session.user.id, input)),
    historyPreview: protectedProcedure.input(historyPreviewInput).query(({ ctx, input }) => previewTreeHistory(ctx.session.user.id, input)),
    historyApply: protectedProcedure.input(historyApplyInput).mutation(({ ctx, input }) => applyTreeHistory(ctx.session.user.id, input)),
    createPerson: protectedProcedure.input(createPersonInput).mutation(({ ctx, input }) => createPerson(ctx.session.user.id, input)),
    updatePerson: protectedProcedure.input(updatePersonInput).mutation(({ ctx, input }) => updatePerson(ctx.session.user.id, input)),
    createRelationship: protectedProcedure.input(createRelationshipInput).mutation(({ ctx, input }) => createRelationship(ctx.session.user.id, input)),
    updateRelationship: protectedProcedure.input(updateRelationshipInput).mutation(({ ctx, input }) => updateRelationship(ctx.session.user.id, input)),
    delete: protectedProcedure
        .input(z.object({ id: z.string().min(1) }))
        .mutation(async ({ ctx, input }) => {
            return collaborativeWrite(input.id, ctx.session.user.id, async () => {
                if (collaborationPresence(input.id).some(item => item.userId !== ctx.session.user.id)) throw new TRPCError({ code: 'CONFLICT', message: 'Wait until collaborators finish editing before deleting this tree.' });
                return db.transaction(async tx => {
                    const [owned] = await tx.select({ id: genealogyTree.id }).from(genealogyTree)
                        .where(and(eq(genealogyTree.id, input.id), eq(genealogyTree.ownerUserId, ctx.session.user.id))).limit(1);
                    if (!owned) return { deleted: false };
                    const dates = await collectTreeDateIds(tx, owned.id);
                    const deleted = await tx.delete(genealogyTree)
                        .where(and(eq(genealogyTree.id, input.id), eq(genealogyTree.ownerUserId, ctx.session.user.id)))
                        .returning({ id: genealogyTree.id });
                    await removeUnreferencedDates(tx, dates);
                    return { deleted: deleted.length === 1 };
                });
            });
    }),
});
