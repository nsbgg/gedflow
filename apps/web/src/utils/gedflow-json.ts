import type { Data } from "../types/data";
import { gedflowJsonSchema, gedflowJsonV2Schema, type GedflowJson } from "../domain/genealogy-schema";
import { fromCanonicalGenealogyTree, toCanonicalGenealogyTree, type CanonicalGenealogyTree } from "../domain/genealogy-model";
import { normalizeChartData } from "./chart-data";

export function parseGedflowJson(input: unknown): Data {
  if (Array.isArray(input)) return normalizeChartData(input);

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

export function createGedflowJson(data: Data): GedflowJson {
  const canonical = toCanonicalGenealogyTree(data);
  return {
    format: "gedflow",
    version: 2,
    tree: { title: canonical.title },
    people: canonical.people,
    relationships: canonical.relationships,
    images: canonical.images,
  };
}
