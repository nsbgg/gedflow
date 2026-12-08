import type { Data, GenealogyRelation } from '../types/data';

/** Shared geometry must never carry a previous consumer's private record fields. */
export function collaborationLayoutData(data: Data): Data {
  return data.map(person => ({
    id: person.id,
    data: {
      gender: person.data.gender,
      label: String(person.data.label || person.data.name || person.id),
      birthday: String(person.data.birthday || ''),
      relations: (Array.isArray(person.data.relations) ? person.data.relations : []).map((relation: GenealogyRelation) => ({
        type: relation.type, personIds: relation.personIds, familyId: relation.familyId,
        ...(relation.subtype ? { subtype: relation.subtype } : {}),
        ...(relation.parentIds ? { parentIds: relation.parentIds } : {}),
        ...(relation.childIds ? { childIds: relation.childIds } : {}),
        events: (relation.events || []).filter((event): event is { type: string } => Boolean(event && typeof event === 'object' && 'type' in event && ['MARR', 'DIV', 'ANUL'].includes(String(event.type))))
          .map(event => ({ type: event.type })),
      })),
    },
    rels: { parents: [...person.rels.parents], spouses: [...person.rels.spouses], children: [...person.rels.children] },
  }));
}
