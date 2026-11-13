type Relationships = { id: string; rels: { parents: string[]; spouses: string[]; children: string[] } };

/** A deletion may split a family block; fixed-card rerouting can then fail. */
export function hasOnlyRemovedRelationships(before: Relationships[], after: Relationships[]): boolean {
  if (before.length !== after.length) return false;
  const original = new Map(before.map(person => [person.id, person]));
  if (original.size !== before.length || new Set(after.map(person => person.id)).size !== after.length) return false;
  let removed = false;
  for (const person of after) {
    const old = original.get(person.id);
    if (!old) return false;
    for (const kind of ['parents', 'spouses', 'children'] as const) {
      const previous = new Set(old.rels[kind]);
      const current = new Set(person.rels[kind]);
      if ([...current].some(id => !previous.has(id))) return false;
      if (current.size < previous.size) removed = true;
    }
  }
  return removed;
}

/** Partner changes do not add parent/child generation constraints. */
export function hasOnlyChangedPartners(before: Relationships[], after: Relationships[]): boolean {
  if (before.length !== after.length) return false;
  const original = new Map(before.map(person => [person.id, person]));
  if (original.size !== before.length || new Set(after.map(person => person.id)).size !== after.length) return false;
  const equal = (left: string[], right: string[]) => {
    const a = new Set(left), b = new Set(right);
    return a.size === b.size && [...a].every(id => b.has(id));
  };
  let changed = false;
  for (const person of after) {
    const old = original.get(person.id);
    if (!old || !equal(old.rels.parents, person.rels.parents) || !equal(old.rels.children, person.rels.children)) return false;
    if (!equal(old.rels.spouses, person.rels.spouses)) changed = true;
  }
  return changed;
}
