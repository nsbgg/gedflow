import { describe, expect, test } from "bun:test";
import type { HistoryDifference } from "../src/auth/tree-api";
import { describeHistoryDifferences } from "../src/utils/history-summary";

describe("tree history summaries", () => {
  test("describes a removed partnership with both people named", () => {
    const differences: HistoryDifference[] = [{
      entity: "relationships",
      id: "partner:a,b",
      label: "partner",
      field: "*",
      before: { type: "partner", personIds: ["a", "b"], childIds: [] },
      after: null,
      relatedPeople: ["Anna Sample", "Ole Kühn"],
    }];

    expect(describeHistoryDifferences(differences)).toEqual(["Partnership between Anna Sample and Ole Kühn removed"]);
  });

  test("summarizes event date changes in German date format without exposing object data", () => {
    const differences: HistoryDifference[] = [{
      entity: "people",
      id: "c",
      label: "C",
      field: "events",
      before: [{ type: "BIRT", date: "3 MAR 1990", place: "Bonn" }],
      after: [{ type: "BIRT", date: "1990-03-04", place: "Bonn" }],
    }];

    expect(describeHistoryDifferences(differences)).toEqual(["Birth date for C changed from 03.03.1990 to 04.03.1990"]);
    expect(describeHistoryDifferences(differences).join(" ")).not.toContain("type");
  });

  test("describes person names and never serializes raw values", () => {
    const differences: HistoryDifference[] = [{
      entity: "people",
      id: "a",
      label: "Anna",
      field: "names",
      before: [{ type: "birth", value: "Anna" }],
      after: [{ type: "birth", value: "Anna Sample" }],
    }];

    expect(describeHistoryDifferences(differences)).toEqual(["Name changed from Anna to Anna Sample"]);
  });
});
