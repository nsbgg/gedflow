import { db } from "@gedflow/db";
import { genealogyTree, treeMember } from "@gedflow/db/schema/genealogy";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure, router } from "../index";
import { canonicalDocument, validateDocumentReferences } from "../services/tree-document";
import { syncNormalizedTree } from "../services/tree-storage";
import { createPerson, createPersonInput, updatePerson, updatePersonInput, createRelationship, createRelationshipInput, updateRelationship, updateRelationshipInput } from "../services/tree-editing";
export const treeRouter = router({
    list: protectedProcedure.query(async ({ ctx }) => {
        return db
            .select({
            id: genealogyTree.id,
            title: genealogyTree.title,
            sourceFormat: genealogyTree.sourceFormat,
            updatedAt: genealogyTree.updatedAt,
        })
            .from(genealogyTree)
            .where(eq(genealogyTree.ownerUserId, ctx.session.user.id))
            .orderBy(desc(genealogyTree.updatedAt));
    }),
    get: protectedProcedure
        .input(z.object({ id: z.string().min(1) }))
        .query(async ({ ctx, input }) => {
        const [tree] = await db
            .select()
            .from(genealogyTree)
            .where(and(eq(genealogyTree.id, input.id), eq(genealogyTree.ownerUserId, ctx.session.user.id)))
            .limit(1);
        return tree ?? null;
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
        });
        return { id, revision: 0 };
    }),
    update: protectedProcedure
        .input(z.object({
        id: z.string().min(1),
        expectedRevision: z.number().int().nonnegative(),
        title: z.string().trim().min(1).max(160).optional(),
        data: canonicalDocument,
    }))
        .mutation(async ({ ctx, input }) => {
        return db.transaction(async (tx) => {
            const [current] = await tx.select().from(genealogyTree).where(and(eq(genealogyTree.id, input.id), eq(genealogyTree.ownerUserId, ctx.session.user.id))).limit(1);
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
            const updated = await tx.update(genealogyTree).set({ ...(input.title === undefined ? {} : { title: input.title }), data: input.data, revision })
                .where(and(eq(genealogyTree.id, input.id), eq(genealogyTree.ownerUserId, ctx.session.user.id), eq(genealogyTree.revision, input.expectedRevision))).returning({ id: genealogyTree.id });
            if (!updated.length)
                throw new TRPCError({ code: "CONFLICT", message: "The tree changed. Reload it before saving." });
            await syncNormalizedTree(tx, input.id, input.data, canonicalDocument.parse(current.data));
            return { updated: true, revision };
        });
    }),
    createPerson: protectedProcedure.input(createPersonInput).mutation(({ ctx, input }) => createPerson(ctx.session.user.id, input)),
    updatePerson: protectedProcedure.input(updatePersonInput).mutation(({ ctx, input }) => updatePerson(ctx.session.user.id, input)),
    createRelationship: protectedProcedure.input(createRelationshipInput).mutation(({ ctx, input }) => createRelationship(ctx.session.user.id, input)),
    updateRelationship: protectedProcedure.input(updateRelationshipInput).mutation(({ ctx, input }) => updateRelationship(ctx.session.user.id, input)),
    delete: protectedProcedure
        .input(z.object({ id: z.string().min(1) }))
        .mutation(async ({ ctx, input }) => {
        const deleted = await db
            .delete(genealogyTree)
            .where(and(eq(genealogyTree.id, input.id), eq(genealogyTree.ownerUserId, ctx.session.user.id)))
            .returning({ id: genealogyTree.id });
        return { deleted: deleted.length === 1 };
    }),
});
