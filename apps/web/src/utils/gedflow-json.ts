import type { Data } from "../types/data";
import { gedflowJsonSchema, gedflowJsonV2Schema, gedflowJsonV3Schema } from "../domain/genealogy-schema";
import { fromCanonicalGenealogyTree, toCanonicalGenealogyTree, type CanonicalGenealogyTree } from "../domain/genealogy-model";
import { normalizeChartData } from "./chart-data";
import type { LayoutTreeDto } from "../layout/layout-protocol";
import { gedflowAbout } from '@gedflow/api/domain/gedflow-format';
import { relationshipTypeDefinitionsSchema } from '@gedflow/api/domain/relationship-types';
import { readRelationshipTypeDefinitions, type RelationshipTypeDefinition } from './relationship-type-definitions';

export type GedflowExportOptions = { title?: string; layout?: LayoutTreeDto; history?: unknown; relationshipTypes?: RelationshipTypeDefinition[] };

export function parseGedflowJson(input: unknown): Data {
  if (Array.isArray(input)) return normalizeChartData(input);
  readRelationshipTypeDefinitions(input);

  const v3 = gedflowJsonV3Schema.safeParse(input);
  if (v3.success) return normalizeChartData(fromCanonicalGenealogyTree({ ...v3.data, title: v3.data.tree.title } as unknown as CanonicalGenealogyTree));

  const v2 = gedflowJsonV2Schema.safeParse(input);
  if (v2.success) return normalizeChartData(fromCanonicalGenealogyTree({ ...v2.data, title: v2.data.tree.title } as unknown as CanonicalGenealogyTree));

  const parsed = gedflowJsonSchema.safeParse(input);
  if (!parsed.success) {
    throw new Error("Invalid GedFlow JSON: expected a supported GedFlow document with people");
  }

  const imagesByPerson = new Map<string, Array<{ id: string; src: string; name: string }>>();
  for (const image of parsed.data.images) {
    if (!image.personId || (!image.src && !image.data)) continue;
    const personImages = imagesByPerson.get(image.personId) || [];
    personImages.push({ id: image.id, src: image.src || image.data || "", name: image.name || "Image" });
    imagesByPerson.set(image.personId, personImages);
  }

  return normalizeChartData(parsed.data.people.map((person) => {
    const existingImages = Array.isArray(person.data.images) ? person.data.images : [];
    const importedImages = imagesByPerson.get(person.id) || [];
    return importedImages.length > 0 && existingImages.length === 0
      ? { ...person, data: { ...person.data, images: importedImages } }
      : person;
  }));
}

/** History snapshots may represent the empty tree before its first guest save. */
export function parseGedflowHistorySnapshot(snapshot: unknown): Data {
  if (!snapshot || typeof snapshot !== "object" || !("document" in snapshot)) return [];
  const document = (snapshot as { document: unknown }).document;
  if (document && typeof document === "object" && "people" in document
    && Array.isArray((document as { people?: unknown }).people)
    && (document as { people: unknown[] }).people.length === 0) return [];
  return parseGedflowJson(document);
}

export function createGedflowJson(data: Data, options: GedflowExportOptions = {}) {
  const canonical = toCanonicalGenealogyTree(data, options.title);
  return {
    format: "gedflow" as const,
    version: 3 as const,
    about: gedflowAbout,
    tree: { title: canonical.title, ...(options.relationshipTypes === undefined ? {} : {
      relationshipTypes: relationshipTypeDefinitionsSchema.parse(options.relationshipTypes),
    }) },
    people: canonical.people,
    relationships: canonical.relationships,
    images: canonical.images,
    ...(options.layout ? { layout: options.layout } : {}),
    ...(options.history ? { history: options.history } : {}),
  };
}
