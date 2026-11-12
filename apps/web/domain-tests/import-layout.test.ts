import { describe, expect, test } from "bun:test";
import { exceedsImportLayoutLimits, getImportLayoutStats, getInitialMainId } from "../src/utils/import-layout";
import type { Data } from "../src/types/data";

const person = (id: string, rels: Partial<Data[number]["rels"]> = {}) => ({
  id,
  data: { gender: "U", label: id },
  rels: { parents: [], spouses: [], children: [], ...rels },
});

describe("GEDCOM import layout analysis", () => {
  test("uses one shared threshold calculation and initial root selection", () => {
    const data = [person("child", { parents: ["parent"], spouses: ["partner"] }), person("parent"), person("partner")];
    const stats = getImportLayoutStats(data as Data);

    expect(stats).toEqual({ people: 3, maxPartners: 1, maxConnections: 2 });
    expect(getInitialMainId(data as Data)).toBe("child");
    expect(exceedsImportLayoutLimits(stats, { people: 3, partners: 1, connections: 2 })).toBe(false);
    expect(exceedsImportLayoutLimits(stats, { people: 2, partners: 1, connections: 2 })).toBe(true);
  });
});
