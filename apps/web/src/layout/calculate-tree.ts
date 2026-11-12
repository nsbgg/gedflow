import * as d3 from "d3";
import { sortChildrenWithSpouses, sortAddNewChildren, setupSiblings, handlePrivateCards } from "./handlers";
import { createNewPerson } from "../store/new-person";
import { isAllRelativeDisplayed } from "../handlers/general";
import { handleDuplicateSpouseToggle, handleDuplicateHierarchyProgeny } from "../features/duplicates-toggle/duplicates-progeny";
import { handleDuplicateHierarchyAncestry } from "../features/duplicates-toggle/duplicates-ancestry";
import type { Datum, Data } from "../types/data";
import type { TreeDatum, TreeData } from "../types/treeData";
import type { Link } from "./create-links";
import { solveConstrainedOrder, toObservableFamilyModel } from "./observable-family";
import {calculateAncestorFirst,validAncestorLayout,preferAncestorLayout,ancestorCore} from './ancestor-first';
// This is the tested offline family-graph bundle. It contains the original
// Observable Logic.Solver/MinISAT implementation, not a reimplementation.
// @ts-ignore -- the vendored family-graph engine is plain ESM JavaScript.
import { planarFamily as originalPlanarFamily } from "./family-graph-engine/planar.mjs";

interface HN extends d3.HierarchyNode<Datum> {}

export interface CalculateTreeOptions {
  layout_mode?: 'detailed' | 'fast';
  /** Cooperative backend-worker cancellation; never changes scoring. */
  should_cancel?: () => boolean;
  /** Backend-only optional exact scorer. The browser has no native GPU dependency. */
  crossing_scorer?: (edges: any[], focus?: Set<any> | null) => number;
  /** Backend-only exact native contact counter with JavaScript fallback. */
  route_counter?: (paths: any[], focus?: any[] | null) => number;
  /** Backend staged search; absent in the standalone browser library. */
  ancestor_first?: boolean;
  /** Upper bound from the same graph/settings currently displayed. */
  max_crossings?: number;
  main_id?: string | null;
  node_separation?: number;
  level_separation?: number;
  single_parent_empty_card?: boolean;
  is_horizontal?: boolean;
  one_level_rels?: boolean;
  sortChildrenFunction?: ((a: Datum, b: Datum) => number) | undefined;
  sortSpousesFunction?: ((d: Datum, data: Data) => void) | undefined;
  ancestry_depth?: number | undefined;
  progeny_depth?: number | undefined;
  show_siblings_of_main?: boolean;
  show_all_people?: boolean;
  modifyTreeHierarchy?: (tree: HN, is_ancestry: boolean) => void;
  private_cards_config?: any;
  duplicate_branch_toggle?: boolean;
  fallback_to_fast?: boolean;
  on_toggle_one_close_others?: boolean;
}

export interface Tree {
  data: TreeData;
  data_stash: Data;
  dim: { width: number; height: number; x_off: number; y_off: number };
  main_id: string;
  is_horizontal: boolean;
  show_all_people?: boolean;
  graph_links?: Link[];
  /** Original Observable planarFamily result, when the exact renderer path is available. */
  observable_layout?: any;
  /** Orthogonal path intersections, shown as red debug points. */
  debug_crossings?: Array<[number, number]>;
  /** Intentional contacts between path segments in the same family relation, shown in blue. */
  debug_family_junctions?: Array<[number, number]>;
}


export default function calculateTree(data: Data, {
  main_id = null,
  node_separation = 250,
  level_separation = 150,
  single_parent_empty_card = true,
  is_horizontal = false,
  one_level_rels = false,
  sortChildrenFunction = undefined,
  sortSpousesFunction = undefined,
  ancestry_depth = undefined,
  progeny_depth = undefined,
  show_siblings_of_main = false,
  show_all_people = false,
  modifyTreeHierarchy=undefined,
  private_cards_config = undefined,
  duplicate_branch_toggle = false,
  should_cancel = undefined,
  crossing_scorer = undefined,
  route_counter = undefined,
  ancestor_first = false,
  max_crossings = undefined,
  layout_mode = 'detailed',
  fallback_to_fast = true,
  on_toggle_one_close_others = true,
}: CalculateTreeOptions): Tree {
  if (should_cancel?.()) throw new Error("Layout request cancelled");
  if (!data || !data.length) throw new Error('No data')

  if (is_horizontal) [node_separation, level_separation] = [level_separation, node_separation]
  // Temporary empty spouse cards belong only to the focused editing view. The
  // Observable-style all-person view must contain imported people exactly once.
  const sourceData: Data = show_all_people ? data.filter(person => !person.to_add && !person._new_rel_data) : data
  const data_stash:Data = show_all_people ? sourceData : (single_parent_empty_card ? createRelsToAdd(data) : data)

  if (!main_id || !data_stash.find(d => d.id === main_id)) main_id = data_stash[0].id
  const main = data_stash.find(d => d.id === main_id)
  if (!main) throw new Error('Main not found')
  if (show_all_people) return calculateAllPeopleTree(data_stash, main, ancestry_depth, progeny_depth)
  const tree_children = calculateTreePositions(main, 'children', false) as TreeDatum[]
  const tree_parents = calculateTreePositions(main, 'parents', true) as TreeDatum[]

  data_stash.forEach(d => d.main = d === main)
  levelOutEachSide(tree_parents, tree_children)
  const tree = mergeSides(tree_parents, tree_children)
  setupChildrenAndParents(tree)
  setupSpouses(tree, node_separation)
  if (show_siblings_of_main && !one_level_rels) setupSiblings({tree, data_stash, node_separation, sortChildrenFunction})
  setupProgenyParentsPos(tree)
  nodePositioning(tree)
  tree.forEach(d => d.all_rels_displayed = isAllRelativeDisplayed(d, tree))
  if (private_cards_config) handlePrivateCards({tree, data_stash, private_cards_config})
  setupTid(tree)
  // setupFromTo(tree)
  if (duplicate_branch_toggle) handleDuplicateSpouseToggle(tree)
  const dim = calculateTreeDim(tree, node_separation, level_separation)

  return {data: tree, data_stash, dim, main_id: main.id, is_horizontal}

    function calculateAllPeopleTree(allData: Data, rootPerson: Datum, ancestorDepth?: number, descendantDepth?: number): Tree {
      const visibleData = selectVisibleAllPeople(allData, rootPerson.id, ancestorDepth, descendantDepth)
      const byId = new Map(allData.map(person => [person.id, person]))
      const observableModel = toObservableFamilyModel(visibleData)
      const layoutGap = Math.max(20, node_separation - 164)
      const searchOptions={shouldCancel:should_cancel,crossingScorer:crossing_scorer,routeCounter:route_counter};
      let ancestorLayout:any=null;
      if(ancestor_first&&layout_mode==='detailed'&&observableModel.individuals.length>=300){
        const coreSize=ancestorCore(observableModel,rootPerson.id).individuals.length;
        if(coreSize>0&&coreSize<observableModel.individuals.length&&coreSize<=250){
          const staged=calculateAncestorFirst(observableModel,layoutGap,rootPerson.id,{...searchOptions,annealAttempts:0});
          if(staged&&validAncestorLayout(observableModel,staged.layout))ancestorLayout=staged.layout;
        }
        // Zero is always a safe crossing bound. Otherwise the caller needs a
        // reference for the identical graph/settings to skip the legacy run.
        if(ancestorLayout&&ancestorLayout.crossings<=(max_crossings??0))
          return treeFromOriginalFamilyGraph(ancestorLayout,visibleData,rootPerson);
      }
      let exactLayout = originalPlanarFamily(observableModel, layoutGap, layout_mode, rootPerson.id, {shouldCancel:should_cancel,crossingScorer:crossing_scorer,routeCounter:route_counter})
      if (!exactLayout && layout_mode === 'detailed') {
        // The exact Observable ordering can be unsatisfiable for valid GEDCOM
        // graphs with crossing parent/child order requirements. Keep the
        // structural layout and relax only those order-equivalence clauses
        // before falling back to the heuristic fast layout.
        console.warn('Observable detailed layout was unsatisfiable; retrying with relaxed detailed ordering', {
          people: observableModel.individuals.length,
          families: observableModel.families.length,
        })
        exactLayout = originalPlanarFamily(observableModel, layoutGap, 'relaxed', rootPerson.id, {shouldCancel:should_cancel,crossingScorer:crossing_scorer,routeCounter:route_counter})
      }
      if (!exactLayout && layout_mode === 'detailed' && fallback_to_fast) {
        // Some valid Ancestry.com exports contain relationship cycles or
        // ordering constraints for which the detailed Logic.Solver has no
        // solution. Retry with the same planar renderer's performance layout
        // before rejecting the import; this keeps every person and relation.
        console.warn('Observable detailed layout could not solve this family model; retrying with fast ordering', {
          people: observableModel.individuals.length,
          families: observableModel.families.length,
        })
        exactLayout = originalPlanarFamily(observableModel, layoutGap, 'fast', rootPerson.id, {shouldCancel:should_cancel,crossingScorer:crossing_scorer,routeCounter:route_counter})
      }
      if (!exactLayout) {
        const maxSpouses = Math.max(0, ...observableModel.families.map(family => family.spouses.length))
        const layoutName = layout_mode === 'detailed' ? 'detailed layout' : 'planarFamily'
        throw new Error(`Observable ${layoutName} could not solve this family model (people=${observableModel.individuals.length}, families=${observableModel.families.length}, max spouses=${maxSpouses}).`)
    }
    const selectedLayout=ancestorLayout&&preferAncestorLayout(ancestorLayout,exactLayout)?ancestorLayout:exactLayout;
    if(max_crossings!==undefined&&selectedLayout.crossings>max_crossings)
      throw new Error('The new layout exceeds the current crossing limit; keep the existing graph.');
    return treeFromOriginalFamilyGraph(selectedLayout, visibleData, rootPerson)

    function treeFromOriginalFamilyGraph(layout: any, sourceData: Data, root: Datum): Tree {
      const sourceById = new Map(sourceData.map(person => [person.id, person]))
      const nodes = new Map<string, TreeDatum>()
      const tree: TreeDatum[] = []
      for (const item of layout.nodes as Array<{ id: string; x: number; y: number; rank: number }>) {
        const person = sourceById.get(item.id)
        if (!person) continue
        person.main = person.id === root.id
        // planarFamily and F3 both position a card by its center. The F3 card
        // renderer applies translate(-50%, -50%) to the card itself, so keep
        // the original center coordinates here. Subtracting half the box
        // dimensions would offset cards away from the graph paths.
        const node: TreeDatum = { data: person, x: item.x, y: item.y, depth: item.rank, tid: item.id, is_ancestry: false }
        nodes.set(item.id, node)
        tree.push(node)
      }
      const parsePath = (value: string): [number, number][] => [...value.matchAll(/[ML](-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)].map(match => [Number(match[1]), Number(match[2])])
      const graph_links: Link[] = (layout.paths as Array<{ family: string; kind: string; status?: string; d: string; child?: string; person_ids?: string[]; highlight_paths?: Record<string, string> }>).map((path, index) => {
        const d = parsePath(path.d)
        const target = path.child ? nodes.get(path.child) : tree[0]
        const source = tree[0]
        return { d, _d: () => d, curve: false, id: `${path.family}:${path.kind}:${path.child || index}`, depth: target?.depth ?? 0, is_ancestry: false, source, target: target || source, spouse: path.kind === 'partner', status: path.status as Link['status'], person_ids: path.person_ids, kind: path.kind, highlight_paths: path.highlight_paths }
      })
      const x = tree.map(node => node.x), y = tree.map(node => node.y)
      return { data: tree, data_stash: sourceData, dim: { width: layout.width, height: layout.height, x_off: 0, y_off: 0 }, main_id: root.id, is_horizontal, show_all_people: true, graph_links, observable_layout: layout, debug_crossings: layout.debugCrossings ?? [], debug_family_junctions: layout.debugFamilyJunctions ?? [] }
    }
    function selectVisibleAllPeople(source: Data, rootId: string, ancestorLimit?: number, descendantLimit?: number): Data {
      // The UI represents "All available" as 30. In this mode the all-people
      // view must remain a complete family forest, including disconnected
      // imported components that cannot be reached from the selected root.
      if ((ancestorLimit ?? 0) >= 30 && (descendantLimit ?? 0) >= 30) return source

      const byId = new Map(source.map(person => [person.id, person]))
      const visible = new Set<string>([rootId])

      collectGeneration(rootId, "parents", ancestorLimit)
      collectGeneration(rootId, "children", descendantLimit)

      // Keep partners attached to every visible person. They occupy the same
      // generation in the planar family layout and must not leave dangling
      // relationship paths when a depth filter is active.
      for (const personId of [...visible]) {
        const person = byId.get(personId)
        person?.rels.spouses.forEach(spouseId => {
          if (byId.has(spouseId)) visible.add(spouseId)
        })
      }

      return source.filter(person => visible.has(person.id))

      function collectGeneration(startId: string, direction: "parents" | "children", limit?: number) {
        if (limit === 0) return
        const queue: Array<{ id: string; depth: number }> = [{ id: startId, depth: 0 }]
        const visited = new Set<string>([startId])
        while (queue.length) {
          const current = queue.shift()!
          if (current.depth >= (limit ?? Number.POSITIVE_INFINITY)) continue
          const person = byId.get(current.id)
          if (!person) continue
          const nextIds = person.rels[direction]
          for (const nextId of nextIds) {
            if (!byId.has(nextId) || visited.has(nextId)) continue
            visited.add(nextId)
            visible.add(nextId)
            queue.push({ id: nextId, depth: current.depth + 1 })
          }
        }
      }
    }

    const unionParent = new Map(allData.map(person => [person.id, person.id]))
    const find = (id: string): string => {
      let current = id
      while (unionParent.get(current) !== current) current = unionParent.get(current) as string
      while (id !== current) {
        const next = unionParent.get(id) as string
        unionParent.set(id, current)
        id = next
      }
      return current
    }
    const join = (a: string, b: string) => {
      const left = find(a), right = find(b)
      if (left !== right) unionParent.set(right, left)
    }

    // Observable's layout treats a partner block as one generation unit while
    // retaining every individual card. This keeps partners adjacent without
    // duplicating them in the rendered graph.
    observableModel.families.forEach(family => {
      family.spouses.slice(1).forEach(spouseId => join(family.spouses[0], spouseId))
    })

    type Group = { id: string; members: string[]; rank: number; order: number; x: number; y: number }
    const groups = new Map<string, Group>()
    allData.forEach((person, order) => {
      const id = find(person.id)
      const group = groups.get(id) || { id, members: [], rank: 0, order, x: 0, y: 0 }
      group.members.push(person.id)
      group.order = Math.min(group.order, order)
      groups.set(id, group)
    })
    const parentGroups = new Map<string, Set<string>>()
    const childGroups = new Map<string, Set<string>>()
    const parentIdsFor = (child: Datum) => {
      const familyParents = observableModel.families
        .filter(family => family.children.includes(child.id))
        .flatMap(family => family.spouses)
      return [...new Set([...familyParents, ...(child.rels.parents || [])])].filter(id => byId.has(id))
    }

    // Rank the partner blocks with the same topological generation pass used
    // by the Observable notebook. Disconnected components start at generation 0.
    observableModel.families.forEach(family => {
      for (const childId of family.children) {
        const childGroup = groups.get(find(childId))
        if (!childGroup) continue
        for (const parentId of family.spouses) {
          const parentGroup = groups.get(find(parentId))
          if (!parentGroup || parentGroup.id === childGroup.id) continue
          if (!childGroups.has(parentGroup.id)) childGroups.set(parentGroup.id, new Set())
          if (!parentGroups.has(childGroup.id)) parentGroups.set(childGroup.id, new Set())
          childGroups.get(parentGroup.id)!.add(childGroup.id)
          parentGroups.get(childGroup.id)!.add(parentGroup.id)
        }
      }
    })
    const observablePlanarFamily = () => {
      if (!allData.length || allData.length > 600 || allData.some(person => (person.rels.spouses || []).length > 2)) return false
      const adjacency = new Map([...groups.values()].map(group => [group.id, [] as Array<[Group, number]>]))
      for (const parent of groups.values()) {
        for (const childId of childGroups.get(parent.id) || []) {
          const child = groups.get(childId)!
          adjacency.get(parent.id)!.push([child, 1])
          adjacency.get(child.id)!.push([parent, -1])
        }
      }
      for (const start of groups.values()) {
        if (start.rank !== 0 && [...adjacency.get(start.id) || []].length) continue
        start.rank = 0
        const queue = [start]
        for (let index = 0; index < queue.length; index++) {
          const current = queue[index]
          for (const [next, delta] of adjacency.get(current.id) || []) {
            const expected = current.rank + delta
            if (next === current) continue
            if (queue.includes(next) || next.rank !== 0) {
              if (next.rank !== expected && next.rank !== 0) return false
            } else {
              next.rank = expected
              queue.push(next)
            }
          }
        }
        const minimum = Math.min(...queue.map(group => group.rank))
        queue.forEach(group => { group.rank -= minimum })
      }
      for (const group of groups.values()) {
        const links = new Map(group.members.map(id => [id, new Set<string>()]))
        for (const family of observableModel.families) {
          if (!family.spouses.every(id => group.members.includes(id))) continue
          for (const a of family.spouses) for (const b of family.spouses) if (a !== b) links.get(a)?.add(b)
        }
        if (group.members.length < 2) continue
        if ([...links.values()].every(set => set.size <= 2)) {
          const start = group.members.find(id => links.get(id)!.size === 1)
          if (!start) return false
          const chain: string[] = [], seen = new Set<string>()
          let current: string | undefined = start
          while (current) {
            seen.add(current); chain.push(current)
            current = [...links.get(current)!].find(id => !seen.has(id))
          }
          if (chain.length !== group.members.length) return false
          group.members = chain
        } else {
          const center = group.members.find(id => links.get(id)!.size === group.members.length - 1)
          if (!center) return false
          const partnerships = observableModel.families
            .filter(family => family.spouses.includes(center))
            .sort((a, b) => b.children.length - a.children.length)
          if (partnerships.length !== group.members.length - 1 || partnerships.slice(2).some(family => family.children.length > 0)) return false
          const others = partnerships.flatMap(family => family.spouses).filter(id => id !== center && group.members.includes(id))
          group.members = [others[0], center, ...others.slice(1)]
        }
      }
      return true
    }
    observablePlanarFamily()
    const indegree = new Map([...groups.values()].map(group => [group.id, parentGroups.get(group.id)?.size || 0]))
    const queue = [...groups.values()].filter(group => indegree.get(group.id) === 0)
    for (let index = 0; index < queue.length; index++) {
      const group = queue[index]
      for (const childId of childGroups.get(group.id) || []) {
        const child = groups.get(childId)!
        child.rank = Math.max(child.rank, group.rank + 1)
        const remaining = (indegree.get(childId) || 0) - 1
        indegree.set(childId, remaining)
        if (remaining === 0) queue.push(child)
      }
    }

    const rows = new Map<number, Group[]>()
    groups.forEach(group => {
      const row = rows.get(group.rank) || []
      row.push(group)
      rows.set(group.rank, row)
    })
    const neighbours = (group: Group) => [...new Set([
      ...(parentGroups.get(group.id) || []),
      ...(childGroups.get(group.id) || []),
    ])].map(id => groups.get(id)).filter(Boolean) as Group[]
    // Observable's planarFamily uses repeated Sugiyama-style median sweeps.
    // Keep sibling order as a stable constraint while moving each block toward
    // the median of its connected blocks in the neighbouring generation rows.
    const planarFamily = (generationRows: Group[][]) => {
      const position = () => new Map(generationRows.flatMap(row => row.map((group, index) => [group.id, index] as const)))
      const siblingEdges = (row: Group[]) => {
        const edges = new Map(row.map(group => [group.id, new Set<string>()]))
        const degree = new Map(row.map(group => [group.id, 0]))
        for (const parent of groups.values()) {
          const kids = [...(childGroups.get(parent.id) || [])]
            .map(id => groups.get(id))
            .filter((group): group is Group => Boolean(group && row.includes(group)))
          for (let index = 1; index < kids.length; index++) {
            const left = kids[index - 1], right = kids[index]
            if (!edges.has(left.id) || !edges.has(right.id) || edges.get(left.id)!.has(right.id)) continue
            edges.get(left.id)!.add(right.id)
            degree.set(right.id, (degree.get(right.id) || 0) + 1)
          }
        }
        return { edges, degree }
      }
      for (let pass = 0; pass < 10; pass++) {
        let changed = false
        for (const direction of [-1, 1]) {
          const before = generationRows.map(row => row.map(group => group.id).join(','))
          const pos = position()
          for (const row of generationRows) {
            const priority = new Map(row.map((group, index) => {
              const adjacent = neighbours(group).filter(other => direction < 0 ? other.rank < group.rank : other.rank > group.rank)
              const score = adjacent.length ? adjacent.reduce((sum, other) => sum + (pos.get(other.id) || 0), 0) / adjacent.length : index
              return [group.id, score] as const
            }))
            const { edges, degree } = siblingEdges(row)
            const before = new Map(row.map(group => [group, new Set<Group>()]))
            for (const group of row) for (const nextId of edges.get(group.id) || []) {
              const next = row.find(candidate => candidate.id === nextId)
              if (next) before.get(next)?.add(group)
            }
            const sorted = solveConstrainedOrder(row, new Map(row.map(group => [group, priority.get(group.id)!])), before)
            row.splice(0, row.length, ...sorted)
          }
          changed ||= before.some((value, index) => value !== generationRows[index].map(group => group.id).join(','))
        }
        if (!changed) break
      }
    }
    planarFamily([...rows.values()])
    rows.forEach(row => {
      let cursor = 0
      row.forEach(group => {
        group.x = cursor + Math.max(0, group.members.length - 1) * node_separation / 2
        cursor += Math.max(1, group.members.length) * node_separation + node_separation
        group.y = group.rank * level_separation
      })
    })

    const tree: TreeDatum[] = []
    const nodes = new Map<string, TreeDatum>()
    groups.forEach(group => group.members.forEach((id, index) => {
      const person = byId.get(id)!
      const node: TreeDatum = {
        data: person,
        x: group.x + (index - (group.members.length - 1) / 2) * node_separation,
        y: group.y,
        depth: group.rank,
        tid: id,
        is_ancestry: false,
      }
      person.main = person.id === rootPerson.id
      nodes.set(id, node)
      tree.push(node)
    }))

    const graph_links: Link[] = []
    const orthogonal = (from: [number, number], to: [number, number]): [number, number][] => {
      const middle = from[1] + (to[1] - from[1]) / 2
      return [from, [from[0], middle], [to[0], middle], to]
    }
    const linkIds = new Set<string>()
    observableModel.families.forEach(family => {
      for (let index = 1; index < family.spouses.length; index++) {
        const personId = family.spouses[index - 1], spouseId = family.spouses[index]
        if (!nodes.has(personId) || !nodes.has(spouseId)) continue
        const id = [personId, spouseId].sort().join(',partner')
        if (linkIds.has(id)) continue
        linkIds.add(id)
        const source = nodes.get(personId)!, target = nodes.get(spouseId)!
        const d = orthogonal([source.x, source.y], [target.x, target.y])
        graph_links.push({ d, _d: () => d, curve: false, id, depth: source.depth, is_ancestry: false, source, target, spouse: true, status: family.status })
      }
    })
    allData.forEach(child => {
      const parents = parentIdsFor(child).map(id => nodes.get(id)).filter(Boolean) as TreeDatum[]
      if (!parents.length) return
      const target = nodes.get(child.id)!
      const unionX = parents.reduce((sum, parent) => sum + parent.x, 0) / parents.length
      const parentY = Math.max(...parents.map(parent => parent.y))
      const d = orthogonal([unionX, parentY], [target.x, target.y])
      const id = `${parents.map(parent => parent.data.id).sort().join(',')}=>${child.id}`
      if (linkIds.has(id)) return
      linkIds.add(id)
      graph_links.push({ d, _d: () => d, curve: false, id, depth: target.depth, is_ancestry: false, source: parents, target })
    })
    const xValues = tree.map(node => node.x), yValues = tree.map(node => node.y)
    const minX = Math.min(...xValues), maxX = Math.max(...xValues), minY = Math.min(...yValues), maxY = Math.max(...yValues)
    const fallbackLayout = {
      nodes: tree.map(node => ({
        id: node.data.id,
        name: String(node.data.data.label || node.data.data.name || node.data.id).replace(/\\/g, '').trim() || node.data.id,
        birth: String(node.data.data.birthday || ''),
        rank: node.depth,
        x: node.x,
        y: node.y,
      })),
      paths: graph_links.map(link => ({
        family: link.id,
        kind: link.spouse ? 'partner' : 'child',
        status: link.status,
        d: link.d.map((point: [number, number], index: number) => `${index ? 'L' : 'M'}${point[0]},${point[1]}`).join(''),
        child: link.spouse ? undefined : (link.target as TreeDatum).data.id,
      })),
      unions: [],
      width: maxX - minX + node_separation,
      height: maxY - minY + level_separation,
    }
    return {
      data: tree,
      data_stash: allData,
      dim: { width: maxX - minX + node_separation, height: maxY - minY + level_separation, x_off: -minX + node_separation / 2, y_off: -minY + level_separation / 2 },
      main_id: rootPerson.id,
      is_horizontal,
      show_all_people: true,
      graph_links,
      observable_layout: fallbackLayout,
    }
  }

  function calculateTreePositions(datum:Datum, rt:'children' | 'parents', is_ancestry:boolean) {
    const hierarchyGetter = rt === "children" ? hierarchyGetterChildren : hierarchyGetterParents
    const d3_tree = d3.tree<Datum>().nodeSize([node_separation, level_separation]).separation(separation)
    const root = d3.hierarchy<Datum>(datum, hierarchyGetter)

    trimTree(root, is_ancestry)
    if (duplicate_branch_toggle) handleDuplicateHierarchy(root, data_stash, is_ancestry)
    if (modifyTreeHierarchy) modifyTreeHierarchy(root, is_ancestry)
    d3_tree(root);
    const tree = root.descendants()
    tree.forEach(d => {
      if (d.x === undefined) d.x = 0
      if (d.y === undefined) d.y = 0
    })
    return tree

    function separation(a:HN, b:HN) {
      let offset = 1;
      if (!is_ancestry) {
        if (!sameParent(a, b)) offset+=.25
        if (!one_level_rels) {
          if (someSpouses(a,b)) offset+=offsetOnPartners(a,b)
        }
        if (sameParent(a, b) && !sameBothParents(a,b)) offset+=.125
      }
      return offset
    }

    function hasCh(d:HN) {return !!d.children}
    function sameParent(a:HN, b:HN) {return a.parent == b.parent}
    function sameBothParents(a: HN, b: HN) {
      const parentsA = [...a.data.rels.parents].sort();
      const parentsB = [...b.data.rels.parents].sort();
      return parentsA.length === parentsB.length && parentsA.every((p, i) => p === parentsB[i]);
    }
    function hasSpouses(d:HN) {return d.data.rels.spouses && d.data.rels.spouses.length > 0}
    function someSpouses(a:HN, b:HN) {return hasSpouses(a) || hasSpouses(b)}

    function hierarchyGetterChildren(d:Datum) {
      const children = [...(d.rels.children || [])].map(id => data_stash.find(d => d.id === id)).filter(d => d !== undefined)
      if (sortChildrenFunction) children.sort(sortChildrenFunction)  // first sort by custom function if provided
      sortAddNewChildren(children)  // then put new children at the end
      if (sortSpousesFunction) sortSpousesFunction(d, data_stash)
      sortChildrenWithSpouses(children, d, data_stash)  // then sort by order of spouses
      return children
    }

    function hierarchyGetterParents(d:Datum) {
      let parents = [...d.rels.parents]
      const p1 = data_stash.find(d => d.id === parents[0])
      if (p1 && p1.data.gender === "F") parents.reverse()

      return parents
        // The legacy focused tree has two visual parent slots. The source
        // graph remains lossless; the complete-person mode does not use this
        // hierarchy as its relationship source.
        .filter(d => d).slice(0, 2).map(id => data_stash.find(d => d.id === id)).filter(d => d !== undefined)
    }

    function offsetOnPartners(a:HN, b:HN) {
      return ((a.data.rels.spouses || []).length + (b.data.rels.spouses || []).length)*.5
    }
  }

  function levelOutEachSide(parents:TreeDatum[], children:TreeDatum[]) {
    const mid_diff = (parents[0].x - children[0].x) / 2
    parents.forEach(d => d.x-=mid_diff)
    children.forEach(d => d.x+=mid_diff)
  }

  function mergeSides(parents:TreeDatum[], children:TreeDatum[]) {
    parents.forEach(d => {d.is_ancestry = true})
    parents.forEach(d => d.depth === 1 ? d.parent = children[0] : null)

    return [...children, ...parents.slice(1)];
  }
  function nodePositioning(tree:TreeDatum[]) {
    tree.forEach(d => {
      d.y *= (d.is_ancestry ? -1 : 1)
      if (is_horizontal) {
        const d_x = d.x; d.x = d.y; d.y = d_x
      }
    })
  }

  function setupSpouses(tree:TreeDatum[], node_separation:number) {
    for (let i = tree.length; i--;) {
      const d = tree[i]
      if (!d.is_ancestry) {
        let spouses = d.data.rels.spouses || []
        if (d._ignore_spouses) spouses = spouses.filter(sp_id => !d._ignore_spouses!.includes(sp_id))
        if (spouses.length > 0) {
          if (one_level_rels && d.depth > 0) continue
          const side = d.data.data.gender === "M" ? -1 : 1;  // female on right
          d.x += spouses.length/2*node_separation*side;
          spouses.forEach((sp_id, i) => {
            const spouse:TreeDatum = {
              data: data_stash.find(d0 => d0.id === sp_id) as Datum,
              added: true,
              depth: d.depth,
              spouse: d,
              x: d.x-(node_separation*(i+1))*side,
              y: d.y,
              tid: `${d.data.id}-spouse-${i}`,
            }
            spouse.sx = i > 0 ? spouse.x : spouse.x + (node_separation/2)*side
            spouse.sy = i > 0 ? spouse.y : spouse.y + (node_separation/2)*side
            if (!d.spouses) d.spouses = []
            d.spouses.push(spouse)
            tree.push(spouse)
          })
        }
      }
      if (d.parents && d.parents.length === 2) {
        const p1 = d.parents[0]
        const p2 = d.parents[1]
        const midd = p1.x - (p1.x - p2.x)/2
        const x = (d:TreeDatum, sp:TreeDatum) => midd + (node_separation/2)*(d.x < sp.x ? 1 : -1)

        p2.x = x(p1, p2); p1.x = x(p2, p1)
      }
    }
  }

  function setupProgenyParentsPos(tree:TreeDatum[]) {
    tree.forEach(d => {
      if (d.is_ancestry) return
      if (d.depth === 0) return
      if (d.added) return
      if (d.sibling) return
      const p1 = d.parent
      const p2 = (p1?.spouses || []).find((d0:TreeDatum) => d.data.rels.parents.includes(d0.data.id))
      if (p1 && p2) {
        const added_spouse = p1.added ? p1 : p2
        setupParentPos(d, added_spouse)
      } else if (p1 || p2) {
        const parent = p1 || p2
        if (!parent) throw new Error('no progeny parent')
        parent.sx = parent.x
        parent.sy = parent.y
        setupParentPos(d, parent)
      }

      function setupParentPos(d:TreeDatum, p:TreeDatum) {
        d.psx = !is_horizontal ? p.sx : p.y
        d.psy = !is_horizontal ? p.y : p.sx
      }
    })
  }

  function setupChildrenAndParents(tree:TreeDatum[]) {
    tree.forEach(d0 => {
      delete d0.children
      tree.forEach(d1 => {
        if (d1.parent === d0) {
          if (d1.is_ancestry) {
            if (!d0.parents) d0.parents = []
            d0.parents.push(d1)
          } else {
            if (!d0.children) d0.children = []
            d0.children.push(d1)
          }
        }
      })
      if (d0.parents && d0.parents.length === 2) {
        const p1 = d0.parents[0]
        const p2 = d0.parents[1]
        p1.coparent = p2
        p2.coparent = p1
      }
    })

  }

  function calculateTreeDim(tree:TreeDatum[], node_separation:number, level_separation:number) {
    if (is_horizontal) [node_separation, level_separation] = [level_separation, node_separation]
    const w_extent = d3.extent(tree, (d:TreeDatum) => d.x)
    const h_extent = d3.extent(tree, (d:TreeDatum) => d.y)
    if (w_extent[0] === undefined || w_extent[1] === undefined || h_extent[0] === undefined || h_extent[1] === undefined) throw new Error('No extent')
    return {
      width: w_extent[1] - w_extent[0]+node_separation, height: h_extent[1] - h_extent[0]+level_separation, x_off: -w_extent[0]+node_separation/2, y_off: -h_extent[0]+level_separation/2
    }
  }

  function createRelsToAdd(data:Data) {
    const to_add_spouses:Datum[] = [];
    for (let i = 0; i < data.length; i++) {
      const d = data[i];
      if (d.rels.children && d.rels.children.length > 0) {
        if (!d.rels.spouses) d.rels.spouses = []
        let to_add_spouse:Datum | undefined

        d.rels.children.forEach(d0 => {
          const child = data.find(d1 => d1.id === d0) as Datum
          if (child.rels.parents.length >= 2) return
          if (!to_add_spouse) {
            to_add_spouse = findOrCreateToAddSpouse(d)
          }
          if (!to_add_spouse.rels.children) to_add_spouse.rels.children = []
          to_add_spouse.rels.children.push(child.id)
          if (!child.rels.parents.includes(to_add_spouse.id)) child.rels.parents.push(to_add_spouse.id)
        })
      }
    }
    to_add_spouses.forEach(d => data.push(d))
    return data

    function findOrCreateToAddSpouse(d:Datum) {
      const spouses = (d.rels.spouses || []).map(sp_id => data.find(d0 => d0.id === sp_id)).filter(d => d !== undefined)
      return spouses.find(sp => sp.to_add) || createToAddSpouse(d)
    }

    function createToAddSpouse(d:Datum) {
      const spouse = createNewPerson({
        data: {gender: d.data.gender === "M" ? "F" : "M"},
        rels: {spouses: [d.id]}
      }) as Datum
      spouse.to_add = true;
      to_add_spouses.push(spouse);
      if (!d.rels.spouses) d.rels.spouses = []
      d.rels.spouses.push(spouse.id)
      return spouse
    }
  }

  function trimTree(root:HN, is_ancestry:boolean) {
    let max_depth = is_ancestry ? ancestry_depth : progeny_depth
    if (one_level_rels) max_depth = 1
    if (!max_depth && max_depth !== 0) return root

    trimNode(root, 0)

    return root

    function trimNode(node:HN, depth:number) {
      if (depth === max_depth) {
        if (node.children) delete node.children
      } else if (node.children) {
        node.children.forEach(child => {
          trimNode(child, depth+1)
        })
      }
    }
  }
  
  function handleDuplicateHierarchy(root:HN, data_stash:Data, is_ancestry:boolean) {
    if (is_ancestry) handleDuplicateHierarchyAncestry(root, on_toggle_one_close_others)
    else handleDuplicateHierarchyProgeny(root, data_stash, on_toggle_one_close_others)
  }

}

function setupTid(tree:TreeDatum[]) {
  const ids:string[] = []
  tree.forEach(d => {
    if (ids.includes(d.data.id)) {
      const duplicates = tree.filter(d0 => d0.data.id === d.data.id)
      duplicates.forEach((d0, i) => {
        d0.tid = `${d.data.id}--x${i+1}`
        d0.duplicate = duplicates.length
        ids.push(d.data.id)
      })
    } else {
      d.tid = d.data.id
      ids.push(d.data.id)
    }
  })
}


/** 
 * Calculate the tree
 * @param options - The options for the tree
 * @param options.data - The data for the tree
 * @returns The tree
 * @deprecated Use f3.calculateTree instead
 */
export function CalculateTree(options: CalculateTreeOptions & {data: Data}) {
  return calculateTreeWithV1Data(options.data, options)
}

import { formatData } from "../store/format-data";
import { LegacyDatum } from "../store/format-data";

/**
 * Calculate the tree with v1 data
 * @param data - The data for the tree
 * @param options - The options for the tree
 * @returns The tree
 */

export function calculateTreeWithV1Data(data: LegacyDatum[], options: CalculateTreeOptions) {
  const formatted_data = formatData(data);
  return calculateTree(formatted_data, options)
}
