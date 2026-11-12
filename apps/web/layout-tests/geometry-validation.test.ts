import { describe, expect, test } from "bun:test"
import { validateLayoutGeometry } from "../src/layout/geometry-validation"
// @ts-ignore - the production solver is vendored plain ESM JavaScript.
import { planarFamily } from "../src/layout/family-graph-engine/planar.mjs"
import { toObservableFamilyModel } from "../src/layout/observable-family"
import importedPeople from "../bigTree/btest.json"

const node = (id: string, x: number, y: number) => ({ id, x, y, width: 100, height: 50 })
type SolverLayout = {
  crossings: number
  boxW: number
  boxH: number
  nodes: Array<{ id: string; x: number; y: number }>
  paths: Array<{ family: string; kind: string; child?: string; d: string }>
}

describe("all-people layout geometry", () => {
  test("accepts partner blocks and a shared sibling channel", () => {
    expect(validateLayoutGeometry({
      nodes: [node("parent-a", 100, 0), node("parent-b", 200, 0), node("child-a", 100, 150), node("child-b", 200, 150)],
      paths: [
        { id: "partner", points: [[150, 0], [150, 75]], sourceId: "parent-a", targetId: "parent-b" },
        { id: "shared-sibling-channel", points: [[150, 75], [150, 150]], sourceId: "parent-a", targetId: "child-a" },
        { id: "child-b-branch", points: [[150, 75], [200, 75], [200, 150]], sourceId: "parent-b", targetId: "child-b" },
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
      })),
    })
    expect(errors).toEqual([])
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
      })),
    })
    expect(errors).toEqual([])
  })
})
