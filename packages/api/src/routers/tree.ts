import { db } from "@gedflow/db";
import { dateValue, genealogyTree, image, person, personEvent, personImage, personName, relationship, relationshipChild, relationshipPerson, treeMember } from "@gedflow/db/schema/genealogy";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";

import { protectedProcedure, router } from "../index";

const canonicalDocument = z.object({
  format: z.literal("gedflow"),
  version: z.literal(2),
  tree: z.object({ title: z.string().min(1) }).passthrough(),
  people: z.array(z.object({
    id: z.string().min(1),
    externalId: z.string().optional(),
    gender: z.enum(["M", "F", "U"]),
    isLiving: z.boolean().optional(),
    names: z.array(z.object({ value: z.string(), type: z.string(), original: z.string().optional() }).passthrough()),
    notes: z.array(z.string()),
    events: z.array(z.record(z.string(), z.unknown())),
    residences: z.array(z.record(z.string(), z.unknown())),
    media: z.array(z.record(z.string(), z.unknown())),
    rawData: z.record(z.string(), z.unknown()),
  }).passthrough()).max(10_000),
  relationships: z.array(z.object({
    id: z.string().min(1),
    type: z.enum(["partner", "parent_child", "guardian", "other"]),
    personIds: z.array(z.string()),
    childIds: z.array(z.string()),
    subtype: z.string().optional(),
    startDate: z.string().optional(),
    endDate: z.string().optional(),
    events: z.array(z.unknown()),
    source: z.enum(["gedcom", "json", "inferred", "user"]),
    customData: z.record(z.string(), z.unknown()).optional(),
  }).passthrough()).max(20_000),
  images: z.array(z.object({ id: z.string(), personId: z.string().optional(), src: z.string(), name: z.string().optional(), mimeType: z.string().optional() }).passthrough()).max(50_000),
}).passthrough();

type CanonicalDocument = z.infer<typeof canonicalDocument>;

async function replaceNormalizedTree(transaction: Parameters<Parameters<typeof db.transaction>[0]>[0], treeId: string, document: CanonicalDocument) {
  const oldRelationships = await transaction.select({ id: relationship.id }).from(relationship).where(eq(relationship.treeId, treeId));
  const oldImages = await transaction.select({ id: image.id }).from(image).where(eq(image.treeId, treeId));
  if (oldRelationships.length) {
    const ids = oldRelationships.map(row => row.id);
    await transaction.delete(relationshipPerson).where(inArray(relationshipPerson.relationshipId, ids));
    await transaction.delete(relationshipChild).where(inArray(relationshipChild.relationshipId, ids));
    await transaction.delete(relationship).where(inArray(relationship.id, ids));
  }
  if (oldImages.length) {
    const ids = oldImages.map(row => row.id);
    await transaction.delete(personImage).where(inArray(personImage.imageId, ids));
    await transaction.delete(image).where(inArray(image.id, ids));
  }
  await transaction.delete(person).where(eq(person.treeId, treeId));

  const personIds = new Map(document.people.map(item => [item.id, `${treeId}:person:${item.id}`]));
  await transaction.insert(person).values(document.people.map(item => ({
    id: personIds.get(item.id)!, treeId, externalId: item.externalId, gender: item.gender, isLiving: item.isLiving,
    notes: item.notes.join("\n"), customData: item.rawData,
  })));
  for (const item of document.people) {
    const storedPersonId = personIds.get(item.id)!;
    if (item.names.length) await transaction.insert(personName).values(item.names.map((name, index) => ({
      id: `${storedPersonId}:name:${index}`, personId: storedPersonId, type: name.type, original: name.original || name.value, given: name.value, sortOrder: index,
    })));
    if (item.events.length) await transaction.insert(personEvent).values(item.events.map((event, index) => ({
      id: `${storedPersonId}:event:${index}`, personId: storedPersonId, type: event.type || "DATA", title: typeof event.title === "string" ? event.title : undefined, placeText: typeof event.place === "string" ? event.place : undefined, description: typeof event.notes === "string" ? event.notes : undefined, customData: event, sortOrder: index,
    })));
  }

  const imageIds = new Map(document.images.map(item => [item.id, `${treeId}:image:${item.id}`]));
  const images = document.images.map(item => ({ id: imageIds.get(item.id)!, treeId, storageKind: "inline" as const, url: item.src, mimeType: item.mimeType, title: item.name }));
  if (images.length) await transaction.insert(image).values(images);
  const imageLinks = document.images.filter(item => item.personId && personIds.has(item.personId)).map((item, index) => ({ personId: personIds.get(item.personId!)!, imageId: imageIds.get(item.id)!, isPrimary: index === 0, sortOrder: index }));
  if (imageLinks.length) await transaction.insert(personImage).values(imageLinks);

  for (const item of document.relationships) {
    const storedRelationshipId = `${treeId}:relationship:${item.id}`;
    const startDateId = item.startDate ? `${storedRelationshipId}:start` : undefined;
    const endDateId = item.endDate ? `${storedRelationshipId}:end` : undefined;
    const dateRows = [
      startDateId ? { id: startDateId, original: item.startDate! } : undefined,
      endDateId ? { id: endDateId, original: item.endDate! } : undefined,
    ].filter((value): value is { id: string; original: string } => value !== undefined);
    if (dateRows.length) await transaction.insert(dateValue).values(dateRows);
    await transaction.insert(relationship).values({ id: storedRelationshipId, treeId, type: item.type, subtype: item.subtype, startDateId, endDateId, customData: { ...item.customData, events: item.events, source: item.source } });
    const participants = item.personIds.filter(id => personIds.has(id)).map(id => ({ relationshipId: storedRelationshipId, personId: personIds.get(id)! }));
    const children = item.childIds.filter(id => personIds.has(id)).map(id => ({ relationshipId: storedRelationshipId, childId: personIds.get(id)! }));
    if (participants.length) await transaction.insert(relationshipPerson).values(participants);
    if (children.length) await transaction.insert(relationshipChild).values(children);
  }
}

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
        await replaceNormalizedTree(transaction, id, input.data);
      });
      return { id };
    }),

  update: protectedProcedure
    .input(z.object({
      id: z.string().min(1),
      title: z.string().trim().min(1).max(160).optional(),
      data: canonicalDocument,
    }))
    .mutation(async ({ ctx, input }) => {
      return db.transaction(async transaction => {
        const updated = await transaction
          .update(genealogyTree)
          .set({
            ...(input.title === undefined ? {} : { title: input.title }),
            data: input.data,
          })
          .where(and(eq(genealogyTree.id, input.id), eq(genealogyTree.ownerUserId, ctx.session.user.id)))
          .returning({ id: genealogyTree.id });
        if (updated.length === 1) await replaceNormalizedTree(transaction, input.id, input.data);
        return { updated: updated.length === 1 };
      });
    }),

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
