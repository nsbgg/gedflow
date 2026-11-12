import { readFileSync, writeFileSync } from 'node:fs';
import { parseGedcom } from '../src/utils/gedcom';
import { toObservableFamilyModel } from '../src/layout/observable-family';
import { planarFamily } from '../src/layout/family-graph-engine/planar.mjs';
import { findUnexpectedFamilyPathJunctions } from '../src/layout/family-graph-engine/route-optimization.mjs';

// Private GEDCOM files stay outside the repository. Optional output is a
// runtime diagnostic artifact, not a committed fixture.
const [file, output, searchOptionsJson] = process.argv.slice(2);
if (!file) throw new Error('Usage: bun run apps/web/layout-tests/benchmark-layout.ts <file.ged> [output.json]');
const searchOptions = searchOptionsJson ? JSON.parse(searchOptionsJson) : undefined;
const people = parseGedcom(readFileSync(file, 'utf8'));
// Match the import page: choose the first person who is not listed as a
// parent, falling back to the first GEDCOM person for closed/cyclic trees.
const peopleWithParents = new Set(people.flatMap(person => person.rels.parents || []));
const rootId = people.find(person => !peopleWithParents.has(person.id))?.id || people[0]?.id;
const model = toObservableFamilyModel(people);
const start = performance.now();
let mode = 'detailed';
let layout = planarFamily(model, 48, mode, rootId, searchOptions);
if (!layout) { mode = 'relaxed'; layout = planarFamily(model, 48, mode, rootId, searchOptions); }
if (!layout) throw new Error('No detailed or relaxed layout');
const length = layout.paths.reduce((sum, path) => sum + path.points.slice(1).reduce((n, point, i) =>
  n + Math.abs(point[0] - path.points[i][0]) + Math.abs(point[1] - path.points[i][1]), 0), 0);
const overlaps = layout.nodes.flatMap((a, i) => layout.nodes.slice(i + 1).filter(b =>
  Math.abs(a.x - b.x) < layout.boxW - 0.001 && Math.abs(a.y - b.y) < layout.boxH - 0.001));
const missingChildren = model.families.flatMap(f => f.spouses.length ? f.children.filter(id =>
  !layout.paths.some(p => p.family === f.id && p.kind === 'child' && p.child === id)) : []);
const nodesById = new Map(layout.nodes.map(node => [node.id, node]));
const familyById = new Map(model.families.map(family => [family.id, family]));
const parentFamiliesByChild = new Map<string, typeof model.families>();
for (const family of model.families) for (const childId of family.children) {
  const childFamilies = parentFamiliesByChild.get(childId) || [];
  childFamilies.push(family);
  parentFamiliesByChild.set(childId, childFamilies);
}
const ancestorsByPerson = new Map<string, Set<string>>();
const ancestorFamilies = (personId: string, trail = new Set<string>()): Set<string> => {
  const cached = ancestorsByPerson.get(personId);
  if (cached) return cached;
  if (trail.has(personId)) return new Set();
  const nextTrail = new Set(trail).add(personId);
  const result = new Set<string>();
  for (const family of parentFamiliesByChild.get(personId) || []) {
    result.add(family.id);
    for (const parentId of family.spouses) for (const id of ancestorFamilies(parentId, nextTrail)) result.add(id);
  }
  ancestorsByPerson.set(personId, result);
  return result;
};
const partnerships = new Map<string, [string, string]>();
for (const family of model.families) for (let first = 0; first < family.spouses.length; first++)
  for (let second = first + 1; second < family.spouses.length; second++) {
    const pair = [family.spouses[first], family.spouses[second]].sort() as [string, string];
    partnerships.set(pair.join("\0"), pair);
  }
let partnerSideViolations = 0;
let directPartnerSideViolations = 0;
for (const [firstId, secondId] of partnerships.values()) {
  const [left, right] = [nodesById.get(firstId), nodesById.get(secondId)]
    .filter((person): person is NonNullable<typeof person> => Boolean(person)).sort((a, b) => a.x - b.x);
  if (!left || !right) continue;
  const leftAncestors = ancestorFamilies(left.id);
  const rightAncestors = ancestorFamilies(right.id);
  for (const id of leftAncestors) if (!rightAncestors.has(id)) {
    const family = familyById.get(id);
    const xs = family?.spouses.map(spouseId => nodesById.get(spouseId)?.x).filter((x): x is number => x !== undefined) || [];
    if (xs.length && Math.max(...xs) + layout.boxW / 2 > left.x - layout.boxW / 2 + 0.001) partnerSideViolations++;
  }
  for (const id of rightAncestors) if (!leftAncestors.has(id)) {
    const family = familyById.get(id);
    const xs = family?.spouses.map(spouseId => nodesById.get(spouseId)?.x).filter((x): x is number => x !== undefined) || [];
    if (xs.length && Math.min(...xs) - layout.boxW / 2 < right.x + layout.boxW / 2 - 0.001) partnerSideViolations++;
  }
  for (const family of parentFamiliesByChild.get(left.id) || []) {
    if (!rightAncestors.has(family.id) && family.spouses.length &&
      Math.max(...family.spouses.map(spouseId => nodesById.get(spouseId)!.x)) + layout.boxW / 2 > left.x - layout.boxW / 2 + 0.001)
      directPartnerSideViolations++;
  }
  for (const family of parentFamiliesByChild.get(right.id) || []) {
    if (!leftAncestors.has(family.id) && family.spouses.length &&
      Math.min(...family.spouses.map(spouseId => nodesById.get(spouseId)!.x)) - layout.boxW / 2 < right.x + layout.boxW / 2 - 0.001)
      directPartnerSideViolations++;
  }
}
const pathsByFamily = new Map<string, typeof layout.paths>();
for (const path of layout.paths) {
  if (!pathsByFamily.has(path.family)) pathsByFamily.set(path.family, []);
  pathsByFamily.get(path.family)!.push(path);
}
const verticalCenterOffsets = [...pathsByFamily.values()].flatMap(paths => {
  const bus = paths.find(path => path.kind === 'bus');
  const descent = paths.find(path => path.kind === 'descent');
  const children = paths.filter(path => path.kind === 'child');
  if (!bus || !descent || !children.length) return [];
  const childIds = new Set(children.map(path => path.child));
  const childNodes = children.map(path => nodesById.get(path.child));
  const parents = (descent.person_ids || []).filter(id => !childIds.has(id)).map(id => nodesById.get(id));
  if (childNodes.some(node => !node) || parents.some(node => !node) || !parents.length ||
    childNodes.some(node => node!.rank !== childNodes[0]!.rank) ||
    parents.some(node => node!.rank !== childNodes[0]!.rank - 1)) return [];
  const min = Math.max(...parents.map(node => node!.y)) + layout.boxH / 2 + 20;
  const max = Math.min(...childNodes.map(node => node!.y)) - layout.boxH / 2 - 20;
  return [{ offset: Math.abs(bus.points[0][1] - (min + max) / 2), min, max,
    busY: bus.points[0][1] }];
});
const metrics = { mode, people: layout.nodes.length, families: model.families.length, crossings: layout.crossings,
  rootId,
  partnerSideViolations,
  directPartnerSideViolations,
  familyJunctions: layout.debugFamilyJunctions.length,
  avoidableFamilyJunctions: findUnexpectedFamilyPathJunctions(layout.paths).length,
  length, overlaps: overlaps.length, missingChildren: missingChildren.length,
  verticallyCenteredFamilies: verticalCenterOffsets.length,
  averageVerticalCenterOffset: verticalCenterOffsets.length ?
    verticalCenterOffsets.reduce((sum, family) => sum + family.offset, 0) / verticalCenterOffsets.length : 0,
  seconds: Math.round((performance.now() - start) / 100) / 10 };
console.log(JSON.stringify(metrics));
if (output) writeFileSync(output, JSON.stringify({ metrics, layout }));
if (overlaps.length || missingChildren.length || layout.nodes.length !== model.individuals.length) process.exitCode = 1;
