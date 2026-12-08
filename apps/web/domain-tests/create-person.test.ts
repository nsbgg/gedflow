import { describe, expect, test } from "bun:test";
import { addManualPerson, createManualPerson } from "../src/utils/create-person";
import { applyPersonDraft, emptyPersonDraft } from "../src/utils/person-draft";
import { createGedflowJson, parseGedflowJson } from "../src/utils/gedflow-json";

describe("manual person creation", () => {
  test("rejects an outdated dialog payload with an actionable error instead of crashing on trim", () => {
    expect(() => addManualPerson([], "Example name" as unknown as ReturnType<typeof emptyPersonDraft>)).toThrow("out of date");
  });
  test("creates distinct unconnected living people, even with the same name", () => {
    const first = createManualPerson("  Example person  ", "NB");
    const second = createManualPerson("Example person", "O");
    expect(first.id).not.toBe(second.id);
    expect(first.data.name).toBe("Example person");
    expect(first.data.living).toBe(true);
    expect(first.rels).toEqual({ parents: [], spouses: [], children: [] });
    const restored = parseGedflowJson(createGedflowJson([first, second]));
    expect(restored.map(person => person.id)).toEqual([first.id, second.id]);
    expect(restored.map(person => person.data.gender)).toEqual(["NB", "O"]);
  });
  test("rejects empty and oversized names without creating a placeholder", () => {
    expect(() => createManualPerson("   ", "U")).toThrow("Enter a name");
    expect(() => createManualPerson("x".repeat(301), "U")).toThrow("Enter a name");
  });
  test("preserves complete creation details, dates, locations, notes and card image through JSON", () => {
    const draft = { ...emptyPersonDraft(), name: "Complete example", gender: "O" as const,
      birthday: "01.02.1900", birthPlace: "Berlin", birthLocation: { latitude: 52.52, longitude: 13.4 },
      deceased: true, lifeStatus: 'deceased' as const, deathDate: "03.04.1980", deathPlace: "Hamburg", notes: "Example note",
      images: [{ id: "image-1", name: "Portrait", src: "data:image/png;base64,example" }], primaryImageId: "image-1" };
    const { data } = addManualPerson([], draft);
    const restored = parseGedflowJson(createGedflowJson(data))[0]!;
    expect(restored.data).toMatchObject({ gender: "O", birthday: draft.birthday, living: false,
      birthPlace: "Berlin", birthLocation: draft.birthLocation, deathPlace: "Hamburg", deathDate: draft.deathDate,
      notes: ["Example note"], avatar: draft.images[0]!.src });
    expect(restored.data.events).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "BIRT", date: draft.birthday, place: "Berlin" }),
      expect.objectContaining({ type: "DEAT", date: draft.deathDate, place: "Hamburg" }),
    ]));
  });
  for (const type of ["spouse", "parent", "child"] as const) {
    test(`creates the new person as ${type} of the selected person, preserving reciprocal links and dates`, () => {
      const selected = createManualPerson("Selected example", "U");
      const before = structuredClone(selected);
      const { person, data } = addManualPerson([selected], { ...emptyPersonDraft(), name: "New example" }, {
        personId: selected.id, type, startDate: "01.02.2000", endDate: "03.04.2010",
      });
      const newKind = type === "parent" ? "children" : type === "child" ? "parents" : "spouses";
      const selectedKind = type === "parent" ? "parents" : type === "child" ? "children" : "spouses";
      expect(person.rels[newKind]).toEqual([selected.id]);
      expect(data[0]!.rels[selectedKind]).toEqual([person.id]);
      expect(selected).toEqual(before);
      const exported = createGedflowJson(data);
      expect(exported.relationships).toHaveLength(1);
      expect(exported.relationships[0]).toMatchObject({ type: type === "spouse" ? "partner" : "parent_child",
        startDate: "01.02.2000", endDate: "03.04.2010", source: "user" });
      const restored = parseGedflowJson(exported);
      expect(restored.find(item => item.id === person.id)!.rels[newKind]).toEqual([selected.id]);
    });
  }
  test("keeps unconnected creation possible and rejects a missing selected person without mutation", () => {
    const selected = createManualPerson("Example", "U");
    const draft = { ...emptyPersonDraft(), name: "New" };
    expect(addManualPerson([selected], draft).person.rels).toEqual({ parents: [], spouses: [], children: [] });
    expect(() => addManualPerson([selected], draft, { personId: "missing", type: "parent" })).toThrow("no longer available");
    expect(selected.rels).toEqual({ parents: [], spouses: [], children: [] });
  });
  test("editing shared fields preserves imported event annotations and hidden death fields", () => {
    const person = createManualPerson("Example", "U");
    person.data.events = [{ type: "BIRT", date: "1900", sources: ["source-1"] }, { type: "OCCU", value: "Teacher" }];
    const updated = applyPersonDraft(person, { ...emptyPersonDraft(), name: "Example", birthday: "01.01.1901", deathDate: "1980", deceased: false, lifeStatus: 'living' });
    expect(updated.data.living).toBe(true);
    expect(updated.data.deathDate).toBe("1980");
    expect(updated.data.events).toContainEqual(expect.objectContaining({ type: "BIRT", date: "01.01.1901", sources: ["source-1"] }));
    expect(updated.data.events).toContainEqual({ type: "OCCU", value: "Teacher" });
    expect(person.data.events[0].date).toBe("1900");
  });
});
