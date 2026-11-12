import type { HistoryDifference } from "../auth/tree-api";
import { formatGenealogyDate } from "./date-format";
import { genderLabels, genderSchema } from "@gedflow/api/domain/gender";

type RecordValue = Record<string, unknown>;

function record(value: unknown): RecordValue | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : null;
}

function text(value: unknown): string | null {
  if (typeof value === "string") return value.trim() || null;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    const values = value.map(item => {
      const object = record(item);
      return typeof item === "string" ? item : typeof object?.value === "string" ? object.value : null;
    }).filter((item): item is string => Boolean(item));
    return values.length ? values.join(", ") : null;
  }
  return null;
}

function shown(value: unknown, field: string) {
  const result = text(value);
  if (!result) return "empty";
  if (field.toLowerCase().includes("date") || field.toLowerCase().includes("birthday")) return formatGenealogyDate(result);
  return result;
}

function eventSummary(difference: HistoryDifference) {
  const beforeEvents = Array.isArray(difference.before) ? difference.before.map(record).filter((item): item is RecordValue => Boolean(item)) : [];
  const afterEvents = Array.isArray(difference.after) ? difference.after.map(record).filter((item): item is RecordValue => Boolean(item)) : [];
  if (!beforeEvents.length && !afterEvents.length) return null;
  const types = [...new Set([...beforeEvents, ...afterEvents].map(event => String(event.type || "EVENT").toUpperCase()))];
  const summaries: string[] = [];
  for (const type of types) {
    const before = beforeEvents.find(event => String(event.type || "").toUpperCase() === type);
    const after = afterEvents.find(event => String(event.type || "").toUpperCase() === type);
    const eventName = type === "BIRT" ? "Birth" : type === "DEAT" ? "Death" : type === "BURI" ? "Burial" : "Life event";
    for (const [key, label] of [["date", "date"], ["place", "place"]] as const) {
      const oldValue = text(before?.[key]);
      const newValue = text(after?.[key]);
      if (oldValue === newValue) continue;
      if (key === "date") {
        summaries.push(oldValue && newValue
          ? `${eventName} date for ${difference.label} changed from ${formatGenealogyDate(oldValue)} to ${formatGenealogyDate(newValue)}`
          : `${eventName} date for ${difference.label} ${newValue ? `set to ${formatGenealogyDate(newValue)}` : "removed"}`);
      } else {
        summaries.push(oldValue && newValue
          ? `${eventName} place for ${difference.label} changed from ${oldValue} to ${newValue}`
          : `${eventName} place for ${difference.label} ${newValue ? `set to ${newValue}` : "removed"}`);
      }
    }
  }
  return summaries.length ? summaries : [`Life events updated for ${difference.label}`];
}

function relationChange(difference: HistoryDifference) {
  const before = record(difference.before);
  const after = record(difference.after);
  const relation = after || before;
  if (!relation) return null;
  const type = String(relation.type || "other");
  const names = difference.relatedPeople?.filter(Boolean) || [];
  const label = type === "partner" ? "Partnership" : type === "parent_child" ? "Parent-child relationship" : type === "guardian" ? "Guardianship" : "Relationship";
  const people = names.length ? ` between ${names.join(" and ")}` : "";
  const action = !before ? "added" : !after ? "removed" : "updated";
  return `${label}${people} ${action}`;
}

function genderName(value: unknown) {
  const parsed = genderSchema.safeParse(value);
  return parsed.success ? parsed.data === "U" ? "unspecified" : genderLabels[parsed.data].toLowerCase() : text(value);
}

function describeOne(difference: HistoryDifference, hasCanonicalRelationships: boolean): string[] {
  if (difference.entity === "relationships") {
    const summary = relationChange(difference);
    return summary ? [summary] : ["A relationship was updated"];
  }
  if (difference.entity === "images") {
    const action = difference.before == null ? "added" : difference.after == null ? "removed" : "updated";
    const person = difference.relatedPeople?.[0];
    return [person ? `Image ${action} for ${person}` : `An image was ${action}`];
  }
  if (difference.entity === "tree" && difference.field === "title") {
    return [`Tree name changed from ${shown(difference.before, "title")} to ${shown(difference.after, "title")}`];
  }
  if (difference.entity === "document") return [`Tree settings updated (${difference.field.replace(/([A-Z])/g, " $1")})`];
  if (difference.entity === "people" && difference.field === "*") {
    return [difference.after == null ? `${difference.label} removed from the tree` : `${difference.label} added to the tree`];
  }

  const field = difference.field.toLowerCase();
  if (field.includes("relationship") || field.endsWith("spouses") || field.endsWith("parents") || field.endsWith("children")) {
    if (hasCanonicalRelationships) return [];
    const before = Array.isArray(difference.before) ? difference.before.length : 0;
    const after = Array.isArray(difference.after) ? difference.after.length : 0;
    const action = before < after ? "added" : before > after ? "removed" : "updated";
    return [`Relationships for ${difference.label} ${action}`];
  }
  if (field.includes("events")) {
    const summary = eventSummary(difference);
    if (summary) return summary;
  }
  if (field.includes("birthday") || field.includes("birthdate") || field.includes("birth_date")) {
    const before = text(difference.before), after = text(difference.after);
    return [before && after
      ? `Birth date for ${difference.label} changed from ${formatGenealogyDate(before)} to ${formatGenealogyDate(after)}`
      : `Birth date for ${difference.label} ${after ? `set to ${formatGenealogyDate(after)}` : "removed"}`];
  }
  if (field.includes("gender")) {
    return [`Gender for ${difference.label} changed from ${genderName(difference.before) || "empty"} to ${genderName(difference.after) || "empty"}`];
  }
  if (field.includes("names") || field === "name" || field.endsWith(".name")) {
    return [`Name changed from ${shown(difference.before, "name")} to ${shown(difference.after, "name")}`];
  }

  const fieldLabels: Record<string, string> = { notes: "Notes", residences: "Places lived", media: "Media", isliving: "Living status", src: "Image" };
  const key = field.split(".").at(-1) || field;
  const label = fieldLabels[key] || fieldLabels[key.replace(/[^a-z]/g, "")] || "Additional details";
  const before = shown(difference.before, field), after = shown(difference.after, field);
  if (difference.before == null) return [`${label} added for ${difference.label}: ${after}`];
  if (difference.after == null) return [`${label} removed for ${difference.label}: ${before}`];
  if (text(difference.before) && text(difference.after)) return [`${label} for ${difference.label} changed from ${before} to ${after}`];
  return [`${label} updated for ${difference.label}`];
}

export function describeHistoryDifferences(differences: HistoryDifference[]) {
  const hasCanonicalRelationships = differences.some(difference => difference.entity === "relationships");
  const summaries = differences.flatMap(difference => describeOne(difference, hasCanonicalRelationships));
  return [...new Set(summaries)];
}
