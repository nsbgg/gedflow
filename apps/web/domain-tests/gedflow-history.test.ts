import { describe, expect, test } from "bun:test";
import type { Data } from "../src/types/data";
import { createGedflowJson, parseGedflowHistorySnapshot } from "../src/utils/gedflow-json";

const person: Data = [{ id: "p1", data: { name: "Harry Potter", gender: "U", notes: [] }, rels: { parents: [], spouses: [], children: [] } }];

describe("GedFlow history snapshots", () => {
  test("restores the empty tree snapshot before a guest tree was first saved", () => {
    const snapshot = { title: "Harry Potter", document: createGedflowJson([], { title: "Harry Potter" }) };
    expect(parseGedflowHistorySnapshot(snapshot)).toEqual([]);
  });

  test("parses populated tree snapshots with the regular GedFlow parser", () => {
    const snapshot = { title: "Harry Potter", document: createGedflowJson(person, { title: "Harry Potter" }) };
    expect(parseGedflowHistorySnapshot(snapshot).map(item => item.id)).toEqual(["p1"]);
  });
});
