import type { Data } from "../types/data";
import type { LayoutTreeDto } from "./layout-protocol";
import { calculateIncrementalRelationLayout } from "./incremental-relation-layout";
import { toObservableFamilyModel } from "./observable-family";

export function calculateIncrementalPersonRemoval(before: Data, after: Data, previous: LayoutTreeDto, mainId: string,
  refineFamilies = false):
  { tree: LayoutTreeDto; tier: "person-removal" } | null {
  if (!previous.show_all_people || !after.length || before.length !== after.length + 1 || previous.nodes.length !== before.length) return null;
  const ids = new Set(after.map(person => person.id));
  const beforeIds = new Set(before.map(person => person.id));
  if (!ids.has(mainId) || after.some(person => !beforeIds.has(person.id)) || previous.nodes.some(node => !beforeIds.has(node.personId))) return null;
  const removed = before.find(person => !ids.has(person.id));
  if (!removed) return null;
  const seeded = { ...previous, main_id: mainId, nodes: previous.nodes.filter(node => ids.has(node.personId)) };
  const oldFamilies = toObservableFamilyModel(before).families;
  const wasConnected = oldFamilies.some(family => [...family.spouses, ...family.children].includes(removed.id));
  if (!wasConnected) {
    if (JSON.stringify(oldFamilies) !== JSON.stringify(toObservableFamilyModel(after).families)) return null;
    return { tree: seeded, tier: "person-removal" };
  }
  const routed = calculateIncrementalRelationLayout(before, after, seeded, undefined, refineFamilies);
  if (!routed || routed.tree.links.some(link => link.person_ids?.some(id => !ids.has(id)))) return null;
  return { tree: routed.tree, tier: "person-removal" };
}
