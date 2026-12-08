import { describe, expect, test } from "bun:test";
import type { Datum } from "../src/types/data";
import { isPersonDeceased } from "../src/utils/person-life-status";
import { createGedflowJson, parseGedflowJson } from "../src/utils/gedflow-json";
import { getPersonLifeStatus } from '@gedflow/api/domain/person-life-status';

const person = (data: Record<string, unknown> = {}): Datum => ({
  id: "p1", data: { gender: "U", name: "Example person", ...data },
  rels: { parents: [], spouses: [], children: [] },
});

describe("person life status", () => {
  test('automatically counts young people as living but keeps missing or invalid births unknown', () => {
    const today = new Date(2026, 10, 5);
    for (const birthday of ['01 JAN 2000', '2000', 'MAR 2000', '2000-03']) {
      expect(getPersonLifeStatus(person({ birthday }), today)).toBe('living');
    }
    for (const birthday of ['', 'unknown', '31 FEB 2000', '2030']) {
      expect(getPersonLifeStatus(person({ birthday }), today)).toBe('unknown');
    }
  });
  test('manual living, unknown and deceased statuses override automatic and legacy evidence', () => {
    const today = new Date(2026, 10, 5);
    for (const lifeStatus of ['living', 'unknown', 'deceased'] as const) {
      const value = person({ lifeStatus, living: false, birthday: '1800', deathDate: '1900' });
      expect(getPersonLifeStatus(value, today)).toBe(lifeStatus);
      expect(isPersonDeceased(value, today)).toBe(lifeStatus === 'deceased');
    }
  });
  test("does not infer death from missing information", () => {
    expect(isPersonDeceased(person())).toBe(false);
  });
  test("marks people older than 130, even if previously marked living", () => {
    const today = new Date(2026, 10, 5);
    for (const birthday of ["04.11.1896", "1896-11-04", "4 NOV 1896", "1800"]) {
      expect(isPersonDeceased(person({ birthday, living: true }), today)).toBe(true);
    }
    expect(isPersonDeceased(person({ events: [{ type: "BIRT", date: "4 NOV 1896" }] }), today)).toBe(true);
  });
  test("keeps the exact 130th birthday and younger people outside the age rule", () => {
    const today = new Date(2026, 10, 5);
    for (const birthday of ["05.11.1896", "06.11.1896", "2000", "1896", "31.02.1800", "unknown"]) {
      expect(isPersonDeceased(person({ birthday }), today)).toBe(false);
    }
    expect(isPersonDeceased(person({ birthday: "1895" }), today)).toBe(true);
  });
  test("uses explicit living status before event metadata", () => {
    expect(isPersonDeceased(person({ living: false }))).toBe(true);
    expect(isPersonDeceased(person({ living: true, events: [{ type: "DEAT" }] }))).toBe(false);
  });
  test("recognizes death and burial even without dates", () => {
    for (const type of ["DEAT", "death", "BURI", "burial"]) {
      expect(isPersonDeceased(person({ events: [{ type }] }))).toBe(true);
    }
    expect(isPersonDeceased(person({ deathDate: "01.01.2000" }))).toBe(true);
    expect(isPersonDeceased(person({ events: [null, {}, { type: "BIRT" }] }))).toBe(false);
  });
  test("preserves explicit life status through GedFlow export and import", () => {
    for (const living of [true, false]) {
      const restored = parseGedflowJson(createGedflowJson([person({ living })]));
      expect(restored[0]!.data.living).toBe(living);
      expect(isPersonDeceased(restored[0]!)).toBe(!living);
    }
  });
});
