import { describe, expect, test } from "bun:test"
import { validateLayoutGeometry } from "../src/layout/geometry-validation"
// @ts-ignore - the production router is vendored plain ESM JavaScript.
import { avoidCardsOnPaths, countPathCrossings, findCardPathCollisions, optimizePartnerPaths } from "../src/layout/family-graph-engine/route-optimization.mjs"
// @ts-ignore - the production solver is vendored plain ESM JavaScript.
import { planarFamily } from "../src/layout/family-graph-engine/planar.mjs"
import { toObservableFamilyModel } from "../src/layout/observable-family"
import importedPeople from "../bigTree/btest.json"

const node = (id: string, x: number, y: number) => ({ id, x, y, width: 100, height: 50 })
type SolverLayout = {
  crossings: number
  boxW: number
  boxH: number
  nodes: Array<{ id: string; x: number; y: number; rank: number }>
  paths: Array<{ family: string; kind: string; child?: string; d: string }>
}

describe("all-people layout geometry", () => {
  test("accepts partner blocks and a shared sibling channel", () => {
    expect(validateLayoutGeometry({
      nodes: [node("parent-a", 100, 0), node("parent-b", 200, 0), node("child-a", 100, 150), node("child-b", 200, 150)],
      paths: [
        { id: "partner", familyId: "family", points: [[150, 0], [150, 75]], sourceId: "parent-a", targetId: "parent-b" },
        { id: "shared-sibling-channel", familyId: "family", points: [[150, 75], [150, 150]], sourceId: "parent-a", targetId: "child-a" },
        { id: "child-b-branch", familyId: "family", points: [[150, 75], [200, 75], [200, 125]], sourceId: "parent-b", targetId: "child-b" },
      ],
    })).toEqual([])
  })

  test("rejects duplicate cards, diagonal paths, and dangling endpoints", () => {
    const errors = validateLayoutGeometry({
      nodes: [node("same", 0, 0), node("same", 0, 0), node("other", 200, 100)],
      paths: [{ id: "bad", points: [[0, 0], [100, 100]], sourceId: "same", targetId: "missing" }],
    })
    expect(errors).toEqual(expect.arrayContaining(["duplicate node: same", "overlapping nodes: same/same", "diagonal segment: bad", "dangling target: bad"]))
  })

  test("rejects a real orthogonal crossing", () => {
    const errors = validateLayoutGeometry({
      nodes: [node("a", 0, 0), node("b", 200, 0), node("c", 0, 200), node("d", 200, 200)],
      paths: [
        { id: "horizontal", points: [[0, 100], [200, 100]], sourceId: "a", targetId: "b" },
        { id: "vertical", points: [[100, 0], [100, 200]], sourceId: "c", targetId: "d" },
      ],
    })
    expect(errors).toContain("crossing paths: horizontal/vertical")
  })

  test("counts paths that meet at a corner, including shared endpoints", () => {
    const errors = validateLayoutGeometry({
      nodes: [node("a", 0, 0), node("b", 200, 0)],
      paths: [
        { id: "horizontal", points: [[0, 100], [100, 100]] },
        { id: "vertical", points: [[100, 100], [100, 200]] },
      ],
    })
    expect(errors).toContain("crossing paths: horizontal/vertical")
  })

  test("routes an updated relationship around a third person's card", () => {
    const nodes = [
      { id: "parent-a", x: 100, y: 100 },
      { id: "unrelated", x: 328, y: 100 },
      { id: "parent-b", x: 556, y: 100 },
    ]
    const paths = [
      { family: "updated", kind: "partner", points: [[182, 100], [474, 100]] },
    ]
    const beforeCrossings = countPathCrossings(paths)
    expect(findCardPathCollisions(paths, nodes, 164, 54)).toHaveLength(1)
    expect(avoidCardsOnPaths(paths, nodes, 164, 54).remaining).toBe(0)
    expect(findCardPathCollisions(paths, nodes, 164, 54)).toEqual([])
    expect(paths[0].points[0]).toEqual([182, 100])
    expect(paths[0].points.at(-1)).toEqual([474, 100])
    expect(countPathCrossings(paths)).toBeLessThanOrEqual(beforeCrossings)
    expect(validateLayoutGeometry({
      nodes: nodes.map(person => ({ ...person, width: 164, height: 54 })),
      paths: paths.map((path, index) => ({ id: String(index), familyId: path.family,
        points: path.points as [number, number][] })),
    })).toEqual([])
  })

  test("moves a partner's middle channel to avoid a crossing without moving its side anchors", () => {
    const nodes = [{ id: "a", x: 0, y: 100 }, { id: "b", x: 300, y: 100 }]
    const paths = [
      { family: "partners", kind: "partner", points: [[82, 86.5], [94, 86.5], [94, 20], [206, 20], [206, 86.5], [218, 86.5]] },
      { family: "other", kind: "child", points: [[150, 0], [150, 50]] },
    ]
    const before = countPathCrossings(paths)
    expect(before).toBeGreaterThan(0)
    expect(optimizePartnerPaths(paths, nodes, 164, 54).improved).toBe(1)
    expect(countPathCrossings(paths)).toBeLessThan(before)
    expect(paths[0].points[0]).toEqual([82, 86.5])
    expect(paths[0].points.at(-1)).toEqual([218, 86.5])
    expect(findCardPathCollisions(paths, nodes, 164, 54)).toEqual([])
  })

  test("routes an ancestor-descendant partnership outside the family without crossings", () => {
    const nodes = [
      { id: "bart", x: 652, y: 472 }, { id: "clancy", x: 710, y: 90 },
      { id: "homer", x: 758, y: 290 }, { id: "abraham", x: 1134, y: 90 },
    ]
    const paths = [
      { family: "homer-marge", kind: "partner", points: [[628, 290], [676, 290]] },
      { family: "homer-parents", kind: "child", points: [[758, 190], [758, 263]] },
      { family: "bart-clancy", kind: "partner", points: [[734, 458.5], [746, 458.5],
        [746, 325], [668, 325], [668, 255], [746, 255], [746, 125],
        [800, 125], [800, 55], [746, 55], [746, 39],
        [616, 39], [616, 76.5], [628, 76.5]] },
    ]
    expect(countPathCrossings(paths)).toBeGreaterThan(0)
    expect(optimizePartnerPaths(paths, nodes, 164, 54).improved).toBe(1)
    expect(countPathCrossings(paths)).toBe(0)
    expect(findCardPathCollisions(paths, nodes, 164, 54)).toEqual([])
    expect(paths[2].points[0]).toEqual([734, 458.5])
    expect(paths[2].points.at(-1)).toEqual([628, 76.5])
  })

  test("keeps a child-bearing couple together when a third partner shares the row", () => {
    const layout = planarFamily({
      individuals: ["shared-parent", "child-parent", "other-partner", "child"]
        .map(id => ({ id, name: id, rank: null })),
      families: [
        { id: "parents", spouses: ["shared-parent", "child-parent"], children: ["child"], status: "married" },
        { id: "second-partnership", spouses: ["shared-parent", "other-partner"], children: [], status: "partnership" },
      ],
    }, 48, "relaxed") as SolverLayout | null
    if (!layout) throw new Error("solver did not produce a layout")
    const people = new Map(layout.nodes.map(person => [person.id, person]))
    const first = people.get("shared-parent")!
    const second = people.get("child-parent")!
    const third = people.get("other-partner")!
    const child = people.get("child")!
    expect(Math.abs(first.x - second.x)).toBe(228)
    expect(third.x < Math.min(first.x, second.x) || third.x > Math.max(first.x, second.x)).toBe(true)
    expect(first.rank).toBe(second.rank)
    expect(first.rank).toBe(third.rank)
    expect(first.y).toBe(second.y)
    expect(first.y).toBe(third.y)
    expect(child.rank).toBe(first.rank + 1)
    expect(child.y).toBeGreaterThan(first.y)
    expect(findCardPathCollisions(layout.paths.map(path => ({ ...path,
      points: [...path.d.matchAll(/[ML](-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)]
        .map(match => [Number(match[1]), Number(match[2])]) })), layout.nodes, layout.boxW, layout.boxH)).toEqual([])
  })

  test("keeps an ancestor in the older generation when a descendant becomes their partner", () => {
    const model = {
      individuals: ["clancy", "jacqueline", "marge", "homer", "bart"]
        .map(id => ({ id, name: id, rank: null })),
      families: [
        { id: "bouvier-parents", spouses: ["clancy", "jacqueline"], children: ["marge"], status: "married" },
        { id: "simpson-parents", spouses: ["homer", "marge"], children: ["bart"], status: "married" },
        { id: "new-partnership", spouses: ["bart", "clancy"], children: [], status: "partnership" },
      ],
    }
    for (const mode of ["fast", "relaxed"] as const) {
      const layout = planarFamily(model, 48, mode) as SolverLayout | null
      if (!layout) throw new Error(`${mode} solver did not produce a layout`)
      const people = new Map(layout.nodes.map(person => [person.id, person]))
      const clancy = people.get("clancy")!
      const bart = people.get("bart")!
      const marge = people.get("marge")!
      expect(clancy.rank + 1).toBe(marge.rank)
      expect(marge.rank + 1).toBe(bart.rank)
      expect(clancy.y).toBeLessThan(marge.y)
      expect(marge.y).toBeLessThan(bart.y)
      const partnerPath = layout.paths.find(path => path.family === "new-partnership" && path.kind === "partner")
      expect(partnerPath).toBeDefined()
      const endpoints = [...partnerPath!.d.matchAll(/[ML](-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)]
        .map(match => [Number(match[1]), Number(match[2])])
      const left = clancy.x < bart.x ? clancy : bart
      const right = clancy.x < bart.x ? bart : clancy
      expect(endpoints[0][0]).toBe(left.x + layout.boxW / 2)
      expect(endpoints.at(-1)![0]).toBe(right.x - layout.boxW / 2)
      expect(Math.abs(endpoints[0][1] - left.y)).toBeLessThan(layout.boxH / 2)
      expect(Math.abs(endpoints.at(-1)![1] - right.y)).toBeLessThan(layout.boxH / 2)
    }
  })

  test("keeps the solver output collision-free for a partner family", () => {
    const layout = planarFamily({
      individuals: ["a", "b", "c", "d"].map(id => ({ id, name: id, rank: null })),
      families: [{ id: "family-1", spouses: ["a", "b"], children: ["c", "d"], status: "married" }],
    }, 48) as SolverLayout | null
    if (!layout) throw new Error("solver did not produce a layout")
    expect(layout.crossings).toBe(0)

    const errors = validateLayoutGeometry({
      nodes: layout.nodes.map(({ id, x, y }) => ({ id, x, y, width: layout.boxW, height: layout.boxH })),
      paths: layout.paths.map((path, index) => ({
        id: `${path.family}:${path.kind}:${path.child || index}`,
        points: [...path.d.matchAll(/[ML](-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)].map(match => [Number(match[1]), Number(match[2])] as [number, number]),
        targetId: path.child,
        familyId: path.family,
      })),
    })
    expect(errors).toEqual([])
  })

  test("keeps partnered siblings together as one family block", () => {
    const siblingIds = ["sibling-a", "sibling-b", "sibling-c"]
    const partnerIds = siblingIds.map(id => `${id}-partner`)
    const individuals = ["parents-a", "parents-b", "outsider-parents-a", "outsider-parents-b",
      "outsider", ...siblingIds, ...partnerIds].map(id => ({ id, name: id, rank: null }))
    const families = [
      { id: "siblings", spouses: ["parents-a", "parents-b"], children: siblingIds, status: "married" },
      { id: "outsider-family", spouses: ["outsider-parents-a", "outsider-parents-b"],
        children: ["outsider"], status: "married" },
      ...siblingIds.map((id, index) => ({ id: `partner-family-${index}`,
        spouses: [id, partnerIds[index]], children: [], status: "married" })),
    ]
    const layout = planarFamily({ individuals, families }, 48, "relaxed") as SolverLayout | null
    if (!layout) throw new Error("solver did not produce a layout")
    const byId = new Map(layout.nodes.map(person => [person.id, person]))
    const siblingXs = siblingIds.map(id => byId.get(id)!.x)
    const minX = Math.min(...siblingXs), maxX = Math.max(...siblingXs)
    const siblingRow = layout.nodes.filter(person => Math.abs(person.y - byId.get(siblingIds[0])!.y) < 0.001)
    const unrelatedBetweenSiblings = siblingRow.filter(person => person.x > minX && person.x < maxX &&
      !siblingIds.includes(person.id) && !partnerIds.includes(person.id))

    expect(new Set(siblingIds.map(id => byId.get(id)!.y)).size).toBe(1)
    expect(unrelatedBetweenSiblings).toEqual([])
    expect(layout.crossings).toBe(0)
  })

  test("moves the parent block to center over its children when row constraints allow", () => {
    const layout = planarFamily({
      individuals: ["parent-a", "parent-b", "child-a", "child-b", "child-c"]
        .map(id => ({ id, name: id, rank: null })),
      families: [{ id: "family", spouses: ["parent-a", "parent-b"],
        children: ["child-a", "child-b", "child-c"], status: "married" }],
    }, 48, "relaxed") as SolverLayout | null
    if (!layout) throw new Error("solver did not produce a layout")
    const byId = new Map(layout.nodes.map(person => [person.id, person]))
    const parents = [byId.get("parent-a")!, byId.get("parent-b")!]
    const children = ["child-a", "child-b", "child-c"].map(id => byId.get(id)!).sort((a, b) => a.x - b.x)
    const parentCenter = (parents[0].x + parents[1].x) / 2
    const childCenter = (children[0].x + children.at(-1)!.x) / 2
    expect(children.map(child => child.x)).toEqual([122, 350, 578])
    expect(Math.abs(childCenter - parentCenter)).toBeLessThan(1)
  })

  test("keeps each partner's ancestor-family blocks on their respective outer sides", () => {
    const layout = planarFamily({
      individuals: ["left-grandparent-a", "left-grandparent-b", "left-partner",
        "right-grandparent-a", "right-grandparent-b", "right-partner", "child"]
        .map(id => ({ id, name: id, rank: null })),
      families: [
        { id: "left-ancestry", spouses: ["left-grandparent-a", "left-grandparent-b"],
          children: ["left-partner"], status: "married" },
        { id: "right-ancestry", spouses: ["right-grandparent-a", "right-grandparent-b"],
          children: ["right-partner"], status: "married" },
        { id: "partners", spouses: ["left-partner", "right-partner"], children: ["child"], status: "married" },
      ],
    }, 48, "relaxed") as SolverLayout | null
    if (!layout) throw new Error("solver did not produce a layout")
    const byId = new Map(layout.nodes.map(person => [person.id, person]))
    const partnerOrder = [
      { person: byId.get("left-partner")!, ancestorXs:
        [byId.get("left-grandparent-a")!.x, byId.get("left-grandparent-b")!.x] },
      { person: byId.get("right-partner")!, ancestorXs:
        [byId.get("right-grandparent-a")!.x, byId.get("right-grandparent-b")!.x] },
    ].sort((a, b) => a.person.x - b.person.x)
    expect(layout.crossings).toBe(0)
    expect(Math.max(...partnerOrder[0].ancestorXs) + layout.boxW / 2).toBeLessThanOrEqual(partnerOrder[0].person.x - layout.boxW / 2 + 0.001)
    expect(Math.min(...partnerOrder[1].ancestorXs) - layout.boxW / 2).toBeGreaterThanOrEqual(partnerOrder[1].person.x + layout.boxW / 2 - 0.001)
  })

  test("propagates partner-side placement from younger couples to older ancestors", () => {
    const individuals: { id: string; name: string; rank: null }[] = []
    const families: { id: string; spouses: string[]; children: string[]; status: string }[] = []
    for (const side of ["left", "right"]) {
      for (const branch of ["a", "b"]) {
        const parent = `${side}-parent-${branch}`
        const grandparents = ["one", "two"].map(member => `${side}-grandparent-${branch}-${member}`)
        for (const grandparent of grandparents) {
          const rootA = `${grandparent}-root-a`
          const rootB = `${grandparent}-root-b`
          individuals.push(...[grandparent, rootA, rootB].map(id => ({ id, name: id, rank: null })))
          families.push({ id: `${grandparent}-ancestry`, spouses: [rootA, rootB], children: [grandparent], status: "married" })
        }
        individuals.push({ id: parent, name: parent, rank: null })
        families.push({ id: `${side}-parent-family-${branch}`, spouses: grandparents, children: [parent], status: "married" })
      }
      const person = `${side}-person`
      individuals.push({ id: person, name: person, rank: null })
      families.push({ id: `${side}-partnership`, spouses: [`${side}-parent-a`, `${side}-parent-b`], children: [person], status: "married" })
    }
    individuals.push({ id: "child", name: "child", rank: null })
    families.push({ id: "selected-partners", spouses: ["left-person", "right-person"], children: ["child"], status: "married" })
    const layout = planarFamily({ individuals, families }, 48, "relaxed") as SolverLayout | null
    if (!layout) throw new Error("solver did not produce a layout")
    const byId = new Map(layout.nodes.map(person => [person.id, person]))
    const ancestorXs = (familyId: string) => {
      const family = families.find(candidate => candidate.id === familyId)!
      return family.spouses.map(id => byId.get(id)!.x)
    }
    const assertPartnerSides = (leftId: string, leftFamilyId: string, rightId: string, rightFamilyId: string) => {
      const ordered = [
        { person: byId.get(leftId)!, xs: ancestorXs(leftFamilyId) },
        { person: byId.get(rightId)!, xs: ancestorXs(rightFamilyId) },
      ].sort((left, right) => left.person.x - right.person.x)
      expect(Math.max(...ordered[0].xs) + layout.boxW / 2).toBeLessThanOrEqual(ordered[0].person.x - layout.boxW / 2 + 0.001)
      expect(Math.min(...ordered[1].xs) - layout.boxW / 2).toBeGreaterThanOrEqual(ordered[1].person.x + layout.boxW / 2 - 0.001)
    }
    assertPartnerSides("left-person", "left-partnership", "right-person", "right-partnership")
    for (const side of ["left", "right"]) {
      assertPartnerSides(`${side}-parent-a`, `${side}-parent-family-a`,
        `${side}-parent-b`, `${side}-parent-family-b`)
    }
  })

  test("anchors both ancestral branches at the selected root and carries sibling blocks", () => {
    const individuals = [
      ["root", "F"], ["father", "M"], ["mother", "F"], ["root-sibling", "M"],
      ["p-grandpa", "M"], ["p-grandma", "F"], ["p-great-grandpa", "M"], ["p-great-grandma", "F"],
      ["m-grandpa", "M"], ["m-grandma", "F"], ["m-great-grandpa", "M"], ["m-great-grandma", "F"],
    ].map(([id, gender]) => ({ id, gender, name: id, rank: null }))
    const families = [
      { id: "root-family", spouses: ["father", "mother"], children: ["root", "root-sibling"], status: "married" },
      { id: "p-grandparents", spouses: ["p-grandpa", "p-grandma"], children: ["father"], status: "married" },
      { id: "p-great-grandparents", spouses: ["p-great-grandpa", "p-great-grandma"], children: ["p-grandpa"], status: "married" },
      { id: "m-grandparents", spouses: ["m-grandpa", "m-grandma"], children: ["mother"], status: "married" },
      { id: "m-great-grandparents", spouses: ["m-great-grandpa", "m-great-grandma"], children: ["m-grandpa"], status: "married" },
    ]
    const layout = planarFamily({ individuals, families }, 48, "relaxed", "root") as SolverLayout | null
    if (!layout) throw new Error("solver did not produce a layout")
    const byId = new Map(layout.nodes.map(person => [person.id, person]))
    const father = byId.get("father")!
    const mother = byId.get("mother")!
    const root = byId.get("root")!
    expect(Math.abs((father.x + mother.x) / 2 - root.x)).toBeLessThan(0.001)
    const familyExtent = (familyId: string) => {
      const family = families.find(candidate => candidate.id === familyId)!
      const xs = family.spouses.map(id => byId.get(id)!.x)
      return { left: Math.min(...xs) - layout.boxW / 2, right: Math.max(...xs) + layout.boxW / 2 }
    }
    const paternalSide = father.x < mother.x ? -1 : 1
    for (const familyId of ["p-grandparents", "p-great-grandparents"]) {
      const extent = familyExtent(familyId)
      expect(paternalSide < 0 ? extent.right <= father.x - layout.boxW / 2 + 0.001
        : extent.left >= father.x + layout.boxW / 2 - 0.001).toBe(true)
    }
    for (const familyId of ["m-grandparents", "m-great-grandparents"]) {
      const extent = familyExtent(familyId)
      expect(paternalSide < 0 ? extent.left >= mother.x + layout.boxW / 2 - 0.001
        : extent.right <= mother.x - layout.boxW / 2 + 0.001).toBe(true)
    }
    expect(byId.get("root-sibling")).toBeDefined()
  })

  test("continues root traversal through sibling partners and their descendants", () => {
    const individuals = ["root", "parent-a", "parent-b", "sibling", "sibling-partner",
      "partner-parent-a", "partner-parent-b", "niece"]
      .map(id => ({ id, name: id, rank: null }))
    const families = [
      { id: "root-family", spouses: ["parent-a", "parent-b"], children: ["root", "sibling"], status: "married" },
      { id: "sibling-family", spouses: ["sibling", "sibling-partner"], children: ["niece"], status: "married" },
      { id: "partner-parents", spouses: ["partner-parent-a", "partner-parent-b"], children: ["sibling-partner"], status: "married" },
    ]
    const layout = planarFamily({ individuals, families }, 48, "relaxed", "root") as SolverLayout | null
    if (!layout) throw new Error("solver did not produce a layout")
    const byId = new Map(layout.nodes.map(person => [person.id, person]))
    const sibling = byId.get("sibling")!, partner = byId.get("sibling-partner")!
    const ancestors = [byId.get("partner-parent-a")!.x, byId.get("partner-parent-b")!.x]
    expect(byId.get("niece")).toBeDefined()
    const parentA = byId.get("partner-parent-a")!, parentB = byId.get("partner-parent-b")!
    expect(Math.abs(parentA.x - parentB.x)).toBeGreaterThanOrEqual(layout.boxW)
    expect(ancestors).toHaveLength(2)
  })

  test("gives distinct parent-family relations separate top-edge child anchors", () => {
    const layout = planarFamily({
      individuals: ["a", "b", "c", "d", "e"].map(id => ({ id, name: id, rank: null })),
      families: [
        { id: "birth-family", spouses: ["a", "b"], children: ["c"], status: "married" },
        { id: "other-family", spouses: ["d", "e"], children: ["c"], status: "married" },
      ],
    }, 48, "relaxed") as SolverLayout | null
    if (!layout) throw new Error("solver did not produce a layout")
    const child = layout.nodes.find(person => person.id === "c")!
    const childAnchors = layout.paths.filter(path => path.kind === "child" && path.child === "c")
      .map(path => [...path.d.matchAll(/[ML](-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)].map(match => [Number(match[1]), Number(match[2])] as [number, number]).at(-1)!)
    expect(childAnchors).toHaveLength(2)
    expect(new Set(childAnchors.map(([x]) => x)).size).toBe(2)
    expect(childAnchors.every(([x, y]) => x >= child.x - layout.boxW / 2 && x <= child.x + layout.boxW / 2 && y === child.y - layout.boxH / 2)).toBe(true)
  })

  test("keeps the imported 351-person fixture geometrically valid", () => {
    const model = toObservableFamilyModel(importedPeople)
    expect(model.individuals).toHaveLength(351)
    const layout = planarFamily(model, 48) as SolverLayout | null
    if (!layout) throw new Error("solver could not lay out the imported fixture")
    expect(layout.nodes).toHaveLength(model.individuals.length)
    expect(layout.crossings).toBe(0)

    const errors = validateLayoutGeometry({
      nodes: layout.nodes.map(({ id, x, y }) => ({ id, x, y, width: layout.boxW, height: layout.boxH })),
      paths: layout.paths.map((path, index) => ({
        id: `${path.family}:${path.kind}:${path.child || index}`,
        points: [...path.d.matchAll(/[ML](-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)].map(match => [Number(match[1]), Number(match[2])] as [number, number]),
        targetId: path.child,
        familyId: path.family,
      })),
    })
    expect(errors).toEqual([])
  })
})
