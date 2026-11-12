import { describe, expect, test } from "bun:test";
import { genderValues, genderSchema, normalizeGender, type Gender } from "@gedflow/api/domain/gender";
import { canonicalDocument } from "@gedflow/api/services/tree-document";
import type { Data } from "../src/types/data";
import { normalizeChartData } from "../src/utils/chart-data";
import { createGedflowJson, parseGedflowJson } from "../src/utils/gedflow-json";
import { createGedcom } from "../src/utils/gedcom-export";
import { parseGedcom } from "../src/utils/gedcom";
import { describeHistoryDifferences } from "../src/utils/history-summary";

const sample = (gender: Gender): Data => [{
  id: "p1", data: { name: "Example person", gender },
  rels: { parents: [], spouses: [], children: [] },
}];

describe("gender options", () => {
  test("preserves every supported gender through normalization, API validation, and JSON round-trip", () => {
    for (const gender of genderValues) {
      const data = normalizeChartData(sample(gender));
      const document = canonicalDocument.parse(createGedflowJson(data));
      expect(document.people[0]!.gender).toBe(gender);
      expect(parseGedflowJson(document)[0]!.data.gender).toBe(gender);
    }
    expect(genderSchema.safeParse("invalid").success).toBe(false);
    expect(normalizeGender(" nb ")).toBe("NB");
    expect(normalizeGender("invalid")).toBe("U");
  });
  test("keeps legacy chart JSON and v2 gender values readable", () => {
    for (const gender of genderValues) {
      expect(parseGedflowJson(sample(gender))[0]!.data.gender).toBe(gender);
      expect(parseGedflowJson({ ...createGedflowJson(sample(gender)), version: 2 })[0]!.data.gender).toBe(gender);
    }
  });
  test("round-trips every gender through GEDCOM with explicit extensions for additional identities", () => {
    for (const gender of genderValues) {
      const exported = createGedcom(sample(gender));
      expect(parseGedcom(exported)[0]!.data.gender).toBe(gender);
      if (gender === "NB" || gender === "O") {
        expect(exported).toContain("1 SEX U");
        expect(exported).toContain(`1 _GEDFLOW_GENDER ${gender}`);
        expect(exported).not.toContain(`1 SEX ${gender}`);
      }
    }
  });
  test("restores extensions independently of tag order and ignores unsupported extension values", () => {
    for (const lines of ["1 SEX U\n1 _GEDFLOW_GENDER NB", "1 _GEDFLOW_GENDER NB\n1 SEX U"]) {
      expect(parseGedcom(`0 @I1@ INDI\n1 NAME Example\n${lines}\n0 TRLR`)[0]!.data.gender).toBe("NB");
    }
    expect(parseGedcom("0 @I1@ INDI\n1 NAME Example\n1 SEX F\n1 _GEDFLOW_GENDER invalid\n0 TRLR")[0]!.data.gender).toBe("F");
  });
  test("describes additional identities by name in revision history", () => {
    expect(describeHistoryDifferences([{
      entity: "people", id: "p1", label: "Example person", field: "gender", before: "NB", after: "O",
    }])).toEqual(["Gender for Example person changed from non-binary to other"]);
  });
});
