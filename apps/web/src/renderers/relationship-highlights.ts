import type { Link } from "../layout/create-links"
import type { Tree } from "../layout/calculate-tree"

type RelationshipHighlightTree = Pick<Tree, "data" | "data_stash" | "graph_links">
type RelationshipPath = Pick<Link, "kind" | "person_ids" | "highlight_paths">

export type RelationshipHighlightTier = "direct" | "secondary" | "none"

export type RelationshipPathAppearance = { width: number; dash: string | null; cap: string };

export function findRelationshipBusBranch<T extends Pick<Link, 'id' | 'kind' | 'family_id' | 'child_id'>>(bus: T, links: T[], childId: string): T | undefined {
  const family = (link: T) => {
    if (link.family_id) return link.family_id;
    const marker = link.kind && link.id.lastIndexOf(`:${link.kind}:`);
    return typeof marker === 'number' && marker >= 0 ? link.id.slice(0, marker) : undefined;
  };
  const familyId = family(bus);
  return familyId ? links.find(link => link.kind === 'child' && (link.family_id
    ? link.family_id === familyId && (link.child_id === childId || link.id === `${familyId}:child:${childId}`)
    : link.id === `${familyId}:child:${childId}`)) : undefined;
}

/** Scale the whole pattern with the stroke, keeping round dots and gaps distinct. */
export function getRelationshipHighlightAppearance(base: RelationshipPathAppearance, tier: RelationshipHighlightTier): RelationshipPathAppearance {
  if (tier === 'none') return base;
  const width = tier === 'direct' ? Math.max(4, base.width + 2) : Math.max(2.5, base.width + 1.5);
  const ratio = width / base.width;
  const dash = base.dash ? base.dash.split(/[\s,]+/).map(value => Number((Number(value) * ratio).toFixed(3))).join(' ') : null;
  return { width, dash, cap: base.cap };
}

/**
 * The secondary ring contains a selected person's immediate relatives and
 * their siblings, so paths belonging to those people can receive the lighter
 * highlight without spreading through the entire family graph.
 */
export function getSecondaryRelatedPersonIds(tree: RelationshipHighlightTree, selectedPersonId: string) {
  const people = tree.data_stash.length > 0 ? tree.data_stash : tree.data.map(node => node.data)
  const selected = people.find(person => person.id === selectedPersonId)
  const rels = selected?.rels
  const directIds = [
    ...(Array.isArray(rels?.parents) ? rels.parents : []),
    ...(Array.isArray(rels?.spouses) ? rels.spouses : []),
    ...(Array.isArray(rels?.children) ? rels.children : []),
  ].filter(id => id !== selectedPersonId)
  const secondaryIds = new Set(directIds)
  const parentIds = new Set(Array.isArray(rels?.parents) ? rels.parents : [])

  if (parentIds.size > 0) {
    for (const person of people) {
      if (person.id === selectedPersonId) continue
      if (Array.isArray(person.rels?.parents) && person.rels.parents.some(id => parentIds.has(id))) {
        secondaryIds.add(person.id)
      }
    }
  }

  return secondaryIds
}

export function getRelationshipHighlightTier(
  path: RelationshipPath,
  selectedPersonId: string | null,
  secondaryPersonIds: ReadonlySet<string>,
): RelationshipHighlightTier {
  if (!selectedPersonId) return "none"
  const personIds = path.person_ids ?? []
  if (personIds.includes(selectedPersonId)) return "direct"
  return personIds.some(id => secondaryPersonIds.has(id)) ? "secondary" : "none"
}

/**
 * A bus represents several child relationships. Highlight it as a whole only
 * when the secondary relative is a parent; when the relative is a child, only
 * that child's branch segment should be tinted.
 */
export function shouldHighlightWholeSecondaryBus(
  path: RelationshipPath,
  selectedPersonId: string | null,
  secondaryPersonIds: ReadonlySet<string>,
) {
  if (path.kind !== "bus" || !path.highlight_paths || getRelationshipHighlightTier(path, selectedPersonId, secondaryPersonIds) !== "secondary") {
    return false
  }

  const childIds = new Set(Object.keys(path.highlight_paths))
  return (path.person_ids ?? []).some(id => secondaryPersonIds.has(id) && !childIds.has(id))
}

export function getSecondaryBusChildIds(
  path: RelationshipPath,
  selectedPersonId: string | null,
  secondaryPersonIds: ReadonlySet<string>,
) {
  if (path.kind !== "bus" || !path.highlight_paths || !selectedPersonId) return []

  const childIds = Object.keys(path.highlight_paths)
  if (childIds.includes(selectedPersonId)) {
    return childIds.filter(id => id !== selectedPersonId && secondaryPersonIds.has(id))
  }
  if (getRelationshipHighlightTier(path, selectedPersonId, secondaryPersonIds) !== "secondary" ||
    shouldHighlightWholeSecondaryBus(path, selectedPersonId, secondaryPersonIds)) return []

  return childIds.filter(id => secondaryPersonIds.has(id))
}
