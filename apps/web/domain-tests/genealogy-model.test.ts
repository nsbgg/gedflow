import { describe, expect, test } from "bun:test";
import type { Data } from "../src/types/data";
import { fromCanonicalGenealogyTree, toCanonicalGenealogyTree } from "../src/domain/genealogy-model";
import { createGedflowJson, parseGedflowJson } from "../src/utils/gedflow-json";
import { parseGedcom } from "../src/utils/gedcom";

const sample: Data = [
  {
    id: "parent",
    data: { gender: "M", name: "Parent", events: [{ type: "BIRT", date: "1950" }], notes: ["source note"] },
    rels: { parents: [], spouses: ["other-parent"], children: ["child"] },
  },
  {
    id: "other-parent",
    data: { gender: "F", name: "Other Parent" },
    rels: { parents: [], spouses: ["parent"], children: ["child"] },
  },
  {
    id: "child",
    data: { gender: "U", name: "Child", images: [{ id: "image-1", src: "data:image/png;base64,abc", name: "Portrait" }] },
    rels: { parents: ["parent", "other-parent"], spouses: [], children: [] },
  },
];

describe("canonical genealogy model", () => {
  test("repairs one-sided GEDCOM family links in both directions", () => {
    const imported = parseGedcom([
      "0 @I1@ INDI",
      "1 NAME Parent /One/",
      "1 SEX M",
      "1 FAMS @F1@",
      "0 @I2@ INDI",
      "1 NAME Child /One/",
      "1 SEX F",
      "1 FAMC @F1@",
      "2 PEDI BIRTH",
      "0 @F1@ FAM",
      "1 HUSB @I1@",
      "1 CHIL @I2@",
      "1 MARR",
      "2 DATE 1 JAN 2000",
      "0 TRLR",
    ].join("\n"));

    expect(imported.find(person => person.id === "I1")?.rels.children).toEqual(["I2"]);
    expect(imported.find(person => person.id === "I2")?.rels.parents).toEqual(["I1"]);
    const relation = imported.find(person => person.id === "I1")?.data.relations?.find((value: { familyId?: string }) => value.familyId === "@F1@");
    expect(relation?.type).toBe("birth");
    expect(relation?.personIds).toEqual(["I1", "I2"]);
  });

  test("represents relationships separately from chart rels", () => {
    const model = toCanonicalGenealogyTree(sample);
    expect(model.people).toHaveLength(3);
    expect(model.relationships.some(relation => relation.type === "partner")).toBe(true);
    expect(model.relationships.some(relation => relation.type === "parent_child" && relation.childIds.includes("child"))).toBe(true);
    expect(model.images).toHaveLength(1);

    const chartData = fromCanonicalGenealogyTree(model);
    expect(chartData.find(person => person.id === "child")?.rels.parents).toEqual(["parent", "other-parent"]);
  });

  test("writes and reads the canonical GedFlow JSON envelope", () => {
    const document = createGedflowJson(sample);
    expect(document.version).toBe(2);
    expect("relationships" in document).toBe(true);
    const imported = parseGedflowJson(document);
    expect(imported).toHaveLength(3);
    expect(imported.find(person => person.id === "child")?.data.images).toHaveLength(1);
    expect(imported.find(person => person.id === "child")?.rels.parents).toEqual(["parent", "other-parent"]);
  });

  test("keeps relationship IDs unique when one GEDCOM family yields multiple facts", () => {
    const imported = parseGedcom([
      "0 @I1@ INDI",
      "1 NAME Parent /One/",
      "1 FAMS @F1@",
      "0 @I2@ INDI",
      "1 NAME Child /One/",
      "1 FAMC @F1@",
      "0 @F1@ FAM",
      "1 HUSB @I1@",
      "1 CHIL @I2@",
      "1 MARR",
      "2 DATE 1 JAN 2000",
      "1 DIV",
      "2 DATE 1 JAN 2005",
      "0 TRLR",
    ].join("\n"));
    const document = createGedflowJson(imported);
    expect(new Set(document.relationships.map(relation => relation.id)).size).toBe(document.relationships.length);
  });
});
