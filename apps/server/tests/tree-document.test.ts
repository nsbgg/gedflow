import { describe, expect, test } from "bun:test";
import { canonicalDocument } from "@gedflow/api/services/tree-document";

const baseDocument = {
  format: "gedflow" as const,
  tree: { title: "Test tree" },
  people: [],
  relationships: [],
  images: [],
};

describe("canonical tree document versions", () => {
  test("accepts existing v2 documents", () => {
    expect(canonicalDocument.parse({ ...baseDocument, version: 2 }).version).toBe(2);
  });

  test("accepts v3 documents emitted by the current web client", () => {
    expect(canonicalDocument.parse({
      ...baseDocument,
      version: 3,
      about: {
        application: "GedFlow",
        format: "GedFlow JSON",
        description: "An open family tree format.",
        website: "https://gedflow.example",
      },
    }).version).toBe(3);
  });
});
