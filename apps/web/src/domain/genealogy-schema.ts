import z from "zod";
import { genderSchema } from "@gedflow/api/domain/gender";

const chartPersonSchema = z.object({
  id: z.string().min(1),
  data: z.record(z.string(), z.unknown()),
  rels: z.object({
    parents: z.array(z.string()),
    spouses: z.array(z.string()),
    children: z.array(z.string()),
  }),
}).passthrough();

export const gedflowJsonSchema = z.object({
  format: z.literal("gedflow"),
  version: z.literal(1),
  tree: z.object({
    title: z.string().min(1),
  }).passthrough(),
  people: z.array(chartPersonSchema),
  images: z.array(z.object({
    id: z.string().min(1),
    personId: z.string().min(1).optional(),
    data: z.string().optional(),
    src: z.string().optional(),
    mimeType: z.string().optional(),
    name: z.string().optional(),
  }).passthrough()).default([]),
}).passthrough();

export const gedflowJsonV2Schema = z.object({
  format: z.literal("gedflow"),
  version: z.literal(2),
  tree: z.object({ title: z.string().min(1) }).passthrough(),
  people: z.array(z.object({
    id: z.string().min(1),
    gender: genderSchema,
    lifeStatus: z.enum(['living', 'unknown', 'deceased']).optional(),
    names: z.array(z.record(z.string(), z.unknown())),
    notes: z.array(z.string()),
    events: z.array(z.record(z.string(), z.unknown())),
    residences: z.array(z.record(z.string(), z.unknown())),
    media: z.array(z.record(z.string(), z.unknown())),
    rawData: z.record(z.string(), z.unknown()),
  }).passthrough()),
  relationships: z.array(z.object({
    id: z.string().min(1),
    type: z.enum(["partner", "parent_child", "guardian", "other"]),
    personIds: z.array(z.string()),
    childIds: z.array(z.string()),
    events: z.array(z.unknown()),
    source: z.enum(["gedcom", "json", "inferred", "user"]),
  }).passthrough()),
  images: z.array(z.object({ id: z.string().min(1), personId: z.string().optional(), src: z.string(), name: z.string().optional(), mimeType: z.string().optional() }).passthrough()).default([]),
}).passthrough();

export const gedflowJsonV3Schema = z.object({
  format: z.literal("gedflow"),
  version: z.literal(3),
  about: z.object({
    application: z.literal("GedFlow"),
    format: z.literal("GedFlow JSON"),
    description: z.string().min(1),
    website: z.string().url(),
  }),
  tree: z.object({ title: z.string().min(1) }).passthrough(),
  people: gedflowJsonV2Schema.shape.people,
  relationships: gedflowJsonV2Schema.shape.relationships,
  images: gedflowJsonV2Schema.shape.images,
}).passthrough();

export type GedflowJson = z.infer<typeof gedflowJsonSchema> | z.infer<typeof gedflowJsonV2Schema> | z.infer<typeof gedflowJsonV3Schema>;
