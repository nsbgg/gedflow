import type { Datum } from "../types/data";
import { formatGenealogyDate } from "./date-format";

/** Use the latest possible birthday for year-only values to avoid guessing too early. */
function bornOver130YearsAgo(value: unknown, today: Date): boolean {
  const date = formatGenealogyDate(String(value || "").trim());
  const full = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(date);
  const yearOnly = /^(\d{4})$/.exec(date);
  if (!full && !yearOnly) return false;
  const year = Number(full?.[3] || yearOnly?.[1]);
  const month = full ? Number(full[2]) : 12;
  const day = full ? Number(full[1]) : 31;
  const birth = new Date(0);
  birth.setFullYear(year, month - 1, day);
  if (year < 1 || birth.getFullYear() !== year || birth.getMonth() !== month - 1 || birth.getDate() !== day) return false;
  const cutoff = (today.getFullYear() - 130) * 10000 + (today.getMonth() + 1) * 100 + today.getDate();
  return year * 10000 + month * 100 + day < cutoff;
}

/** The age rule takes precedence; otherwise explicit status overrides event metadata. */
export function isPersonDeceased(person: Datum, today = new Date()): boolean {
  const birthEvent = Array.isArray(person.data.events)
    ? person.data.events.find((event: unknown): event is { type: string; date?: unknown } => Boolean(event && typeof event === "object" && "type" in event && typeof event.type === "string" && ["BIRT", "BIRTH"].includes(event.type.toUpperCase())))
    : undefined;
  if (bornOver130YearsAgo(person.data.birthday || birthEvent?.date, today)) return true;
  if (typeof person.data.living === "boolean") return !person.data.living;
  if (String(person.data.deathDate || "").trim() || String(person.data.deathPlace || "").trim()) return true;
  return Array.isArray(person.data.events) && person.data.events.some((event: unknown) => {
    if (!event || typeof event !== "object" || !("type" in event)) return false;
    return typeof event.type === "string" && ["DEAT", "DEATH", "BURI", "BURIAL"].includes(event.type.toUpperCase());
  });
}
