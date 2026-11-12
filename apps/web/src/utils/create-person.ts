import { genderSchema, type Gender } from "@gedflow/api/domain/gender";
import type { Data, Datum } from "../types/data";
import { applyPersonDraft, type PersonDraft } from "./person-draft";

export type NewPersonConnection = { personId: string; type: "spouse" | "parent" | "child"; startDate?: string; endDate?: string };

export function createManualPerson(name: string, gender: Gender): Datum {
  if (typeof name !== "string") throw new Error("Enter a name with 1 to 300 characters.");
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 300) throw new Error("Enter a name with 1 to 300 characters.");
  return {
    id: crypto.randomUUID(),
    data: { name: trimmed, gender: genderSchema.parse(gender), living: true, notes: [], events: [] },
    rels: { parents: [], spouses: [], children: [] },
  };
}

/** The connection describes what the NEW person is to the selected person. */
export function addManualPerson(data: Data, draft: PersonDraft, connection?: NewPersonConnection) {
  if (!draft || typeof draft !== "object" || typeof draft.name !== "string") {
    throw new Error("This add-person form is out of date. Close it and reload the page before trying again.");
  }
  const person = applyPersonDraft(createManualPerson(draft.name, draft.gender), { ...draft, name: draft.name.trim() });
  if (!connection) return { person, data: [...data, person] };
  const selected = data.find(item => item.id === connection.personId);
  if (!selected) throw new Error("The selected person is no longer available. Close this dialog and try again.");
  const type = connection.type;
  const newKind = type === "parent" ? "children" : type === "child" ? "parents" : "spouses";
  const selectedKind = type === "parent" ? "parents" : type === "child" ? "children" : "spouses";
  const reciprocal = type === "parent" ? "child" : type === "child" ? "parent" : "spouse";
  const dates = { startDate: connection.startDate || undefined, endDate: connection.endDate || undefined };
  person.rels[newKind] = [selected.id];
  person.data.relationships = [{ personId: selected.id, type: reciprocal, ...dates }];
  const linked: Datum = { ...selected, rels: { ...selected.rels, [selectedKind]: [...selected.rels[selectedKind], person.id] },
    data: { ...selected.data, relationships: [...(Array.isArray(selected.data.relationships) ? selected.data.relationships : []), { personId: person.id, type, ...dates }] } };
  // Canonical metadata keeps the chosen relationship dates in JSON and GEDCOM exports.
  const relation = { type: type === "spouse" ? "partner" : "parent-child", personIds: [selected.id, person.id],
    source: "user", events: [], ...dates };
  person.data.relations = [relation];
  linked.data.relations = [...(Array.isArray(selected.data.relations) ? selected.data.relations : []), relation];
  return { person, data: [...data.map(item => item.id === selected.id ? linked : item), person] };
}
