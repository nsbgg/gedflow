import { describe, expect, test } from "bun:test";
import calculateTree from "../src/layout/calculate-tree";
// @ts-ignore - the production solver is vendored plain ESM JavaScript.
import { planarFamily } from "../src/layout/family-graph-engine/planar.mjs";

const model = () => ({
  individuals: ["parent", "child"].map(id => ({ id, name: id, rank: null })),
  families: [{ id: "family", spouses: ["parent"], children: ["child"], status: "married" }],
});

describe("cooperative backend layout cancellation", () => {
  test("checks cancellation before doing layout work", () => {
    expect(() => calculateTree([], { should_cancel: () => true })).toThrow("cancelled");
    expect(() => planarFamily(model(), 48, "fast", undefined, { shouldCancel: () => true })).toThrow("cancelled");
  });

  test("checks again while routing and preserves output when not cancelled", () => {
    let checks = 0;
    expect(() => planarFamily(model(), 48, "fast", undefined, { shouldCancel: () => ++checks > 1 })).toThrow("cancelled");
    expect(checks).toBeGreaterThan(1);
    expect(planarFamily(model(), 48, "fast", undefined, { shouldCancel: () => false }))
      .toEqual(planarFamily(model(), 48, "fast"));
  });
});
