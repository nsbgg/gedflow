import type { Data, Datum } from "../types/data";

function cleanName(value: unknown) {
  return String(value || "")
    .replace(/\//g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function getDisplayName(person: Datum) {
  const nameParts = [
    [person.data["first name"], person.data["last name"]],
    [person.data.firstName, person.data.lastName],
  ].map((parts) => cleanName(parts.filter(Boolean).join(" ")));
  const candidates = [person.data.label, person.data.name, ...nameParts, person.data.displayName]
    .map(cleanName)
    .filter((value) => value && value !== person.id);

  return candidates[0] || "Unnamed person";
}

export function normalizeChartData(input: unknown): Data {
  if (!Array.isArray(input)) throw new Error("The tree data must be an array of people");

  const knownIds = new Set(input.map((value, index) => {
    const raw = value && typeof value === "object" ? value as Record<string, unknown> : {};
    const rawData = raw.data && typeof raw.data === "object" ? raw.data as Record<string, unknown> : {};
    return String(raw.id || rawData.id || `person-${index + 1}`);
  }));
  const uniqueKnownIds = (value: unknown, limit?: number) => {
    const ids = Array.isArray(value) ? value.map(String).filter((id) => knownIds.has(id)) : [];
    const uniqueIds = [...new Set(ids)];
    return limit === undefined ? uniqueIds : uniqueIds.slice(0, limit);
  };
  const normalizedPeople = input.map((value, index): Datum => {
    const raw = value && typeof value === "object" ? value as Record<string, unknown> : {};
    const rawData = raw.data && typeof raw.data === "object" ? raw.data as Record<string, unknown> : {};
    const rawRels = raw.rels && typeof raw.rels === "object" ? raw.rels as Record<string, unknown> : {};
    const id = String(raw.id || rawData.id || `person-${index + 1}`);
    const person = {
      ...raw,
      id,
      data: {
        ...rawData,
        gender: rawData.gender === "M" || rawData.gender === "F" ? rawData.gender : "U",
      },
      rels: {
        // Keep every imported parent candidate. The focused tree renderer may
        // choose a display subset, but normalization must not destroy GEDCOM
        // relationships before the graph view can use them.
        parents: uniqueKnownIds(rawRels.parents),
        spouses: uniqueKnownIds(rawRels.spouses),
        children: uniqueKnownIds(rawRels.children),
      },
    } as Datum;
    const birthEvent = Array.isArray(person.data.events)
      ? person.data.events.find((event: unknown) => Boolean(event && typeof event === "object" && "type" in event && event.type === "BIRT")) as { date?: string } | undefined
      : undefined;

    return {
      ...person,
      data: { ...person.data, label: getDisplayName(person), birthday: person.data.birthday || birthEvent?.date || "" },
    };
  });

  // Reconcile one-sided links in both directions. This is deliberately
  // lossless: GEDCOM can describe adoption, foster, guardian, donor, and
  // other family structures that should not be discarded by a two-parent
  // display limitation.
  const peopleById = new Map(normalizedPeople.map((person) => [person.id, person]));
  for (const person of normalizedPeople) {
    for (const parentId of person.rels.parents) {
      const parent = peopleById.get(parentId);
      if (parent && !parent.rels.children.includes(person.id)) parent.rels.children.push(person.id);
    }
    for (const childId of person.rels.children) {
      const child = peopleById.get(childId);
      if (child && !child.rels.parents.includes(person.id)) child.rels.parents.push(person.id);
    }
    for (const spouseId of person.rels.spouses) {
      const spouse = peopleById.get(spouseId);
      if (spouse && !spouse.rels.spouses.includes(person.id)) spouse.rels.spouses.push(person.id);
    }
  }

  return normalizedPeople;
}
