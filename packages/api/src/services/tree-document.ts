import { z } from "zod";
import { genderSchema } from "../domain/gender";

export const canonicalDocument = z.object({
  format: z.literal("gedflow"),
  // The v3 interchange format adds descriptive metadata (`about`) while
  // retaining the same canonical tree payload as v2. Accept both versions
  // so newer clients can save imported trees to an account.
  version: z.union([z.literal(2), z.literal(3)]),
  tree: z.object({ title: z.string().min(1) }).passthrough(),
  people: z.array(z.object({
    id: z.string().min(1),
    externalId: z.string().optional(),
    gender: genderSchema,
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

export type CanonicalDocument = z.infer<typeof canonicalDocument>;

export function validateDocumentReferences(document: CanonicalDocument) {
  const people = new Set(document.people.map(person => person.id));
  if (people.size !== document.people.length) throw new Error("Person IDs must be unique");
  for (const items of [document.relationships, document.images]) {
    if (new Set(items.map(item => item.id)).size !== items.length) throw new Error("Entity IDs must be unique");
  }
  for (const relation of document.relationships) {
    const participants = [...relation.personIds, ...relation.childIds];
    if (participants.some(id => !people.has(id))) throw new Error("All relationship participants must belong to this tree");
    if (new Set(participants).size !== participants.length) throw new Error("Relationship participants must be distinct");
  }
  if (document.images.some(image => image.personId && !people.has(image.personId))) throw new Error("Image person does not belong to this tree");
}
