import type { Data } from '../types/data';
import { normalizeChartData } from './chart-data';

/** Keep imported identities separate, even when GEDCOM files reuse I1/F1 IDs. */
export function mergeImportedTree(existing: Data, imported: Data, namespace = `import-${crypto.randomUUID()}`): Data {
  if (!imported.length) throw new Error('The selected file does not contain any people');
  const ids = new Set(imported.map(person => person.id));
  if (ids.size !== imported.length) throw new Error('The imported tree contains duplicate person IDs.');
  const occupied = new Set(existing.map(person => person.id));
  while (imported.some(person => occupied.has(`${namespace}:${person.id}`))) namespace += '-copy';
  const personId = (id: string) => `${namespace}:${id}`;
  const familyId = (id: string) => `${namespace}:${id}`;
  const added = structuredClone(imported).map(person => ({ ...person, id: personId(person.id),
    rels: { parents: person.rels.parents.map(personId), spouses: person.rels.spouses.map(personId), children: person.rels.children.map(personId) },
    data: { ...person.data,
      ...(Array.isArray(person.data.relations) ? { relations: person.data.relations.map((relation: any) => ({ ...relation,
        personIds: relation.personIds?.map(personId),
        ...(Array.isArray(relation.parentIds) ? { parentIds: relation.parentIds.map(personId) } : {}),
        ...(Array.isArray(relation.childIds) ? { childIds: relation.childIds.map(personId) } : {}),
        ...(relation.customData?.familyId ? { customData: { ...relation.customData, familyId: familyId(relation.customData.familyId),
          ...(Array.isArray(relation.customData.childIds) ? { childIds: relation.customData.childIds.map(personId) } : {}),
        } } : {}),
        ...(relation.id ? { id: familyId(relation.id) } : {}),
        ...(relation.familyId ? { familyId: familyId(relation.familyId) } : {}),
      })) } : {}),
      ...(Array.isArray(person.data.relationships) ? { relationships: person.data.relationships.map((relation: any) => ({
        ...relation, personId: personId(relation.personId),
      })) } : {}),
      ...(Array.isArray(person.data.familyLinks) ? { familyLinks: person.data.familyLinks.map((link: any) => ({
        ...link, familyId: familyId(link.familyId),
      })) } : {}),
      ...(Array.isArray(person.data.images) ? { images: person.data.images.map((image: any) => ({ ...image,
        ...(image.id ? { id: `${namespace}:${image.id}` } : {}),
      })) } : {}),
    },
  }));
  return [...existing, ...normalizeChartData(added)];
}
