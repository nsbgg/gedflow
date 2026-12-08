import { formatGenealogyDate } from "./date-format";

export type PersonLifeStatus = 'living' | 'unknown' | 'deceased';
export function isPersonLifeStatus(value: unknown): value is PersonLifeStatus {
  return value === 'living' || value === 'unknown' || value === 'deceased';
}

/** Use date bounds so partial birth dates never imply death too early. */
function birthRange(value: unknown): { first: number; last: number } | null {
  const date = formatGenealogyDate(String(value || "").trim());
  const full = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(date);
  const yearOnly = /^(\d{4})$/.exec(date);
  const isoMonth = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(date);
  const gedcomMonth = /^01\.(\d{2})\.(\d{4})$/.exec(formatGenealogyDate(`1 ${date}`));
  if (!full && !yearOnly && !isoMonth && !gedcomMonth) return null;
  const year = Number(full?.[3] || yearOnly?.[1] || isoMonth?.[1] || gedcomMonth?.[2]);
  const month = full ? Number(full[2]) : isoMonth ? Number(isoMonth[2]) : gedcomMonth ? Number(gedcomMonth[1]) : 1;
  const day = full ? Number(full[1]) : 1;
  const birth = new Date(0);
  birth.setFullYear(year, month - 1, day);
  if (year < 1 || birth.getFullYear() !== year || birth.getMonth() !== month - 1 || birth.getDate() !== day) return null;
  const last = new Date(0);
  last.setFullYear(year, yearOnly ? 12 : month, 0);
  const first = year * 10000 + month * 100 + day;
  return { first, last: full ? first : year * 10000 + (yearOnly ? 12 : month) * 100 + last.getDate() };
}

/** A deliberate manual choice wins; otherwise keep legacy flags and infer from records. */
export function getPersonLifeStatus(person: { data: Record<string, unknown> }, today = new Date()): PersonLifeStatus {
  if (isPersonLifeStatus(person.data.lifeStatus)) return person.data.lifeStatus;
  const birthEvent = Array.isArray(person.data.events)
    ? person.data.events.find((event: unknown): event is { type: string; date?: unknown } => Boolean(event && typeof event === "object" && "type" in event && typeof event.type === "string" && ["BIRT", "BIRTH"].includes(event.type.toUpperCase())))
    : undefined;
  const range = birthRange(person.data.birthday || birthEvent?.date);
  const current = today.getFullYear() * 10000 + (today.getMonth() + 1) * 100 + today.getDate();
  const cutoff = (today.getFullYear() - 130) * 10000 + (today.getMonth() + 1) * 100 + today.getDate();
  if (range && range.last < cutoff) return 'deceased';
  if (typeof person.data.living === "boolean") return person.data.living ? 'living' : 'deceased';
  if (String(person.data.deathDate || "").trim() || String(person.data.deathPlace || "").trim()) return 'deceased';
  const deathEvent = Array.isArray(person.data.events) && person.data.events.some((event: unknown) => {
    if (!event || typeof event !== "object" || !("type" in event)) return false;
    return typeof event.type === "string" && ["DEAT", "DEATH", "BURI", "BURIAL"].includes(event.type.toUpperCase());
  });
  if (deathEvent) return 'deceased';
  return range && range.first <= current ? 'living' : 'unknown';
}

export function isPersonDeceased(person: { data: Record<string, unknown> }, today = new Date()): boolean {
  return getPersonLifeStatus(person, today) === 'deceased';
}
