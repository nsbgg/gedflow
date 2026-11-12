import { describe, expect, test } from "bun:test";
import { getTopologySignature } from "../src/layout/topology-signature";
import type { Data } from "../src/types/data";

const sample: Data = [
  { id: "a", data: { gender: "F", label: "A" }, rels: { parents: [], spouses: ["b"], children: [] } },
  { id: "b", data: { gender: "M", label: "B" }, rels: { parents: [], spouses: ["a"], children: [] } },
];

describe("layout topology signature", () => {
  test("ignores person display/detail edits and relation order", () => {
    const edited = structuredClone(sample);
    edited[0]!.data.label = "Updated name";
    edited.reverse();
    edited[0]!.rels.spouses.reverse();
    expect(getTopologySignature(edited)).toBe(getTopologySignature(sample));
  });

  test("changes when people or relationships are added or removed", () => {
    const changed = structuredClone(sample);
    changed[0]!.rels.children.push("c");
    expect(getTopologySignature(changed)).not.toBe(getTopologySignature(sample));
    expect(getTopologySignature(sample.slice(0, 1))).not.toBe(getTopologySignature(sample));
  });
});
