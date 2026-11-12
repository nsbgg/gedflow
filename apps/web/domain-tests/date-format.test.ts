import { describe, expect, test } from "bun:test";
import { formatGenealogyDate } from "../src/utils/date-format";

describe("German genealogy date display", () => {
  test("formats exact GEDCOM dates without changing qualifiers or surrounding text", () => {
    expect(formatGenealogyDate("ABT 4 NOV 1900 - 5 DEC 1901")).toBe("ABT 04.11.1900 - 05.12.1901");
  });

  test("formats ISO dates and leaves partial or already localized values intact", () => {
    expect(formatGenealogyDate("1900-11-04")).toBe("04.11.1900");
    expect(formatGenealogyDate("NOV 1900")).toBe("NOV 1900");
    expect(formatGenealogyDate("04.11.1900")).toBe("04.11.1900");
  });
});
