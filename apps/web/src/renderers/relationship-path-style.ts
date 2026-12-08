import type { Data } from '../types/data';
import type { RelationshipTypeDefinition } from '../utils/relationship-type-definitions';
import { toCanonicalGenealogyTree } from '../domain/genealogy-model';
import { toObservableFamilyModel } from '../layout/observable-family';
import type { Tree } from '../layout/calculate-tree';
import type { Link } from '../layout/create-links';

/** Fixed spacing keeps individual dots distinct even at the maximum width. */
export function getRelationshipPathDash(style: RelationshipTypeDefinition['pathStyle']) {
  switch (style?.lineStyle) {
    case 'dashed': return '8 8';
    case 'dotted': return '0 10';
    case 'long-dashed': return '24 10';
    case 'dash-dot': return '16 10 0 10';
    case 'dash-dot-dot': return '16 10 0 10 0 10';
    default: return null;
  }
}

type Node = { data: { id: string } };
type RelationshipPath = {
  id?: string; family_id?: string; child_id?: string; kind?: string; person_ids?: string[];
  source?: Node | Node[]; target?: Node | Node[]; spouse?: boolean; is_ancestry?: boolean;
};
const ids = (nodes?: Node | Node[]) => [...new Set((Array.isArray(nodes) ? nodes : nodes ? [nodes] : []).map(node => node.data.id))];

/** Resolve only the actual edges represented by a segment, never all its highlight participants. */
export function createRelationshipPathStyleResolver(data: Data, definitions: RelationshipTypeDefinition[]) {
  const styles = new Map(definitions.filter(definition => definition.pathStyle).map(definition => [definition.id, { color: '#696969', width: 2, lineStyle: 'solid' as const, ...definition.pathStyle! }]));
  if (!styles.size) return (_path: RelationshipPath): RelationshipTypeDefinition['pathStyle'] => undefined;
  const relationships = toCanonicalGenealogyTree(data).relationships;
  const families = new Map(toObservableFamilyModel(data).families.map(family => [family.id, family]));
  const familyIds = [...families.keys()].sort((a, b) => b.length - a.length);
  const edgeStyles = new Map<string, RelationshipTypeDefinition['pathStyle']>();
  const key = (kind: string, from: string, to: string, familyId?: string) => JSON.stringify([kind, from, to, familyId]);
  // Several facts can share one physical segment. Stable custom-ID order gives
  // those facts a deterministic design without depending on import order.
  for (const relation of relationships.filter(relation => relation.subtype && styles.has(relation.subtype)).sort((a, b) => a.subtype!.localeCompare(b.subtype!))) {
    const style = styles.get(relation.subtype!)!;
    const familyId = typeof relation.customData?.familyId === 'string' ? relation.customData.familyId : undefined;
    const store = (kind: string, from: string, to: string) => {
      const matchingFamilies = familyId ? [familyId] : [...families.values()].filter(family =>
        kind === 'pair' ? family.spouses.includes(from) && family.spouses.includes(to)
          : family.spouses.includes(from) && family.children.includes(to)).map(family => family.id);
      for (const family of [undefined, ...matchingFamilies]) {
        const edge = key(kind, from, to, family);
        if (!edgeStyles.has(edge)) edgeStyles.set(edge, style);
      }
    };
    if (relation.type === 'partner' || relation.type === 'other') {
      for (const from of relation.personIds) for (const to of relation.personIds) if (from !== to) store('pair', from, to);
    } else for (const from of relation.personIds) for (const to of relation.childIds) store('child', from, to);
  }
  return (path: RelationshipPath): RelationshipTypeDefinition['pathStyle'] => {
    // Older saved layouts encode the family in the path ID only.
    const familyId = path.family_id || (path.kind && familyIds.find(id => path.id?.startsWith(`${id}:${path.kind}:`)));
    const family = familyId ? families.get(familyId) : undefined;
    let pairs: string[][];
    if (family) {
      const childId = path.child_id || (path.kind === 'child' ? family.children.find(id => path.id === `${family.id}:child:${id}`) : undefined);
      if (path.kind === 'child' && !childId) return undefined;
      pairs = path.kind === 'partner'
        ? family.spouses.slice(1).map((id, index) => ['pair', family.spouses[index]!, id])
        : family.spouses.flatMap(parent => (childId ? [childId] : family.children).map(child => ['child', parent, child]));
    } else if (path.family_id) return undefined;
    else {
      const source = ids(path.source), target = ids(path.target);
      pairs = path.spouse || path.kind === 'partner' ? source.flatMap(from => target.map(to => ['pair', from, to]))
        : path.is_ancestry ? target.flatMap(parent => source.map(child => ['child', parent, child]))
        : source.flatMap(parent => target.map(child => ['child', parent, child]));
    }
    const values = pairs.map(([kind, from, to]) => edgeStyles.get(key(kind!, from!, to!, familyId || undefined)));
    const first = values[0];
    // Shared trunks and branches involving different designs remain neutral.
    // Their individual child branches can still show their own design.
    return first && values.every(value => JSON.stringify(value) === JSON.stringify(first)) ? first : undefined;
  };
}

/** Other connections do not participate in the focused ancestry hierarchy. */
export function createFocusedOtherLinks(tree: Tree, existing: Link[], definitions: RelationshipTypeDefinition[]): Link[] {
  if (tree.show_all_people || !definitions.some(definition => definition.type === 'other' && definition.pathStyle)) return [];
  const customTypes = new Set(definitions.filter(definition => definition.type === 'other' && definition.pathStyle).map(definition => definition.id));
  const nodes = new Map(tree.data.map(node => [node.data.id, node]));
  const pairKey = (from: string, to: string) => JSON.stringify([from, to].sort());
  const existingPairs = new Set(existing.filter(link => link.spouse).flatMap(link => ids(link.source).flatMap(from => ids(link.target).map(to => pairKey(from, to)))));
  const links: Link[] = [];
  for (const relation of toCanonicalGenealogyTree(tree.data_stash).relationships) {
    if (relation.type !== 'other' || !relation.subtype || !customTypes.has(relation.subtype)) continue;
    for (let index = 1; index < relation.personIds.length; index++) {
      const source = nodes.get(relation.personIds[index - 1]!), target = nodes.get(relation.personIds[index]!);
      if (!source || !target || existingPairs.has(pairKey(source.data.id, target.data.id))) continue;
      existingPairs.add(pairKey(source.data.id, target.data.id));
      const d: [number, number][] = [[source.x, source.y], [target.x, target.y]];
      links.push({ id: `other:${pairKey(source.data.id, target.data.id)}`, source, target, d, _d: () => d,
        curve: false, depth: source.depth, is_ancestry: false, spouse: true, kind: 'other', person_ids: [source.data.id, target.data.id] });
    }
  }
  return links;
}
