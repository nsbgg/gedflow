import type { Data, Datum } from '../types/data';
import { formatGenealogyDate } from '@gedflow/api/domain/date-format';
import { getPersonLifeStatus } from '@gedflow/api/domain/person-life-status';
import { toCanonicalGenealogyTree } from '../domain/genealogy-model';
import { normalizeChartData } from './chart-data';

type CalendarDate = { year: number; month: number; day: number };
export type PersonAgeAtBirth = { personId: string; age: number | null; notBornYet: boolean; deceasedBeforeBirth?: true; estimated?: true };
export type ParentBirthRecord = {
  parentId: string; childId: string; age: number; birthDate: string;
  otherParents: PersonAgeAtBirth[]; children: PersonAgeAtBirth[];
  laterChildren: Array<{ personId: string; birthDate: string; years: number; months?: number; days?: number; estimated?: true }>;
};

/** Only complete, exact dates enter age calculations; original values stay untouched. */
function exactDate(value: unknown): CalendarDate | null {
  const date = formatGenealogyDate(String(value || '').trim());
  const match = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(date);
  if (!match) return null;
  const [, dayText, monthText, yearText] = match;
  const year = Number(yearText), month = Number(monthText), day = Number(dayText);
  const candidate = new Date(0);
  candidate.setUTCFullYear(year, month - 1, day);
  return year > 0 && candidate.getUTCFullYear() === year && candidate.getUTCMonth() === month - 1 && candidate.getUTCDate() === day
    ? { year, month, day } : null;
}

/** Recognized incomplete dates only; never extract a year from an invalid date or range. */
function partialDate(value: unknown): { year: number; month?: number } | null {
  const text = String(value || '').trim();
  const year = /^(\d{4})$/.exec(text);
  if (year) return Number(year[1]) > 0 ? { year: Number(year[1]) } : null;
  const iso = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(text);
  if (iso) return Number(iso[1]) > 0 ? { year: Number(iso[1]), month: Number(iso[2]) } : null;
  const gedcom = /^(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\s+(\d{4})$/i.exec(text);
  return gedcom && Number(gedcom[2]) > 0 ? { year: Number(gedcom[2]), month: ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'].indexOf(gedcom[1].toUpperCase()) + 1 } : null;
}
const partialYear = (value: unknown) => partialDate(value)?.year ?? null;

function eventDate(person: Datum, field: 'birthday' | 'deathDate', types: string[]) {
  if (String(person.data[field] || '').trim()) return person.data[field];
  return (Array.isArray(person.data.events) ? person.data.events : [])
    .find((event: unknown): event is Record<string, unknown> => !!event && typeof event === 'object' && 'type' in event && types.includes(String(event.type).toUpperCase()))?.date;
}

const ordinal = ({ year, month, day }: CalendarDate) => year * 10000 + month * 100 + day;
const completedYears = (birth: CalendarDate, end: CalendarDate) => end.year - birth.year
  - (end.month * 100 + end.day < birth.month * 100 + birth.day ? 1 : 0);
const isoDate = (date: CalendarDate) => `${String(date.year).padStart(4, '0')}-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}`;
const utcDate = ({ year, month, day }: CalendarDate) => {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date;
};

function birthInterval(start: CalendarDate, end: CalendarDate) {
  const addMonths = (count: number) => {
    const monthIndex = start.month - 1 + count;
    const year = start.year + Math.floor(monthIndex / 12), month = monthIndex % 12 + 1;
    const lastDay = utcDate({ year, month: month + 1, day: 0 }).getUTCDate();
    return utcDate({ year, month, day: Math.min(start.day, lastDay) });
  };
  let months = (end.year - start.year) * 12 + end.month - start.month;
  const endDate = utcDate(end);
  if (addMonths(months) > endDate) months--;
  return { years: Math.floor(months / 12), months: months % 12,
    days: Math.round((endDate.getTime() - addMonths(months).getTime()) / 86_400_000) };
}

function familyStatistics(data: Data, now: CalendarDate) {
  const people = new Map(data.map(person => [person.id, person]));
  const children = new Map(data.map(person => [person.id, new Set<string>()]));
  const biologicalChildren = new Map(data.map(person => [person.id, new Set<string>()]));
  // Use typed facts to keep guardianships out of parental statistics, and
  // normalize reciprocal links for older documents with one-sided edges.
  for (const relation of toCanonicalGenealogyTree(normalizeChartData(data)).relationships) {
    if (relation.type !== 'parent_child') continue;
    for (const parent of relation.personIds) for (const child of relation.childIds) {
      if (!people.has(parent) || !people.has(child)) continue;
      children.get(parent)!.add(child);
      if (!relation.subtype || relation.subtype === 'biological') biologicalChildren.get(parent)!.add(child);
    }
  }
  const parentAges: number[] = [];
  const births: Array<{ parentId: string; childId: string; age: number; date: CalendarDate }> = [];
  for (const [parentId, childIds] of biologicalChildren) {
    const birth = exactDate(eventDate(people.get(parentId)!, 'birthday', ['BIRT', 'BIRTH']));
    if (!birth) continue;
    for (const childId of childIds) {
      const childBirth = exactDate(eventDate(people.get(childId)!, 'birthday', ['BIRT', 'BIRTH']));
      if (!childBirth || ordinal(childBirth) <= ordinal(birth) || ordinal(childBirth) > ordinal(now)) continue;
      const age = completedYears(birth, childBirth);
      parentAges.push(age);
      births.push({ parentId, childId, age, date: childBirth });
    }
  }
  const siblings = new Map(data.map(person => [person.id, new Set<string>()]));
  const incoming = new Map(data.map(person => [person.id, 0]));
  for (const childIds of children.values()) for (const child of childIds) {
    incoming.set(child, incoming.get(child)! + 1);
    for (const sibling of childIds) if (sibling !== child) siblings.get(child)!.add(sibling);
  }
  // Longest ancestry path across all components, independent of chart root.
  // A cycle has no finite generation count; never invent a partial result.
  const levels = new Map(data.map(person => [person.id, 1]));
  const queue = [...incoming].filter(([, count]) => !count).map(([id]) => id);
  let generations = 0;
  for (let index = 0; index < queue.length; index++) {
    const parent = queue[index], level = levels.get(parent)!;
    generations = Math.max(generations, level);
    for (const child of children.get(parent)!) {
      levels.set(child, Math.max(levels.get(child)!, level + 1));
      incoming.set(child, incoming.get(child)! - 1);
      if (!incoming.get(child)) queue.push(child);
    }
  }
  const youngestParentAge = parentAges.length ? parentAges.reduce((min, age) => Math.min(min, age)) : null;
  const oldestParentAge = parentAges.length ? parentAges.reduce((max, age) => Math.max(max, age)) : null;
  const ageAtBirth = (personId: string, date: CalendarDate): PersonAgeAtBirth => {
    const person = people.get(personId)!;
    const birthValue = eventDate(person, 'birthday', ['BIRT', 'BIRTH']);
    const deathValue = eventDate(person, 'deathDate', ['DEAT', 'DEATH']);
    const birth = exactDate(birthValue), death = exactDate(deathValue);
    const birthYear = birth?.year ?? partialYear(birthValue), deathYear = death?.year ?? partialYear(deathValue);
    const diedBefore = death ? ordinal(death) < ordinal(date) : deathYear !== null && deathYear < date.year;
    if (diedBefore && (birth && death ? ordinal(death) >= ordinal(birth) : birthYear === null || (deathYear !== null && deathYear >= birthYear))) {
      const age = birth && death ? completedYears(birth, death) : birthYear !== null && deathYear !== null ? deathYear - birthYear : null;
      return { personId, age, notBornYet: false, deceasedBeforeBirth: true, ...(age !== null && (!birth || !death) ? { estimated: true as const } : {}) };
    }
    const notBornYet = birth ? ordinal(birth) > ordinal(date) : birthYear !== null && birthYear > date.year;
    if (!birth && birthYear !== null && !notBornYet) return { personId, age: date.year - birthYear, notBornYet: false, estimated: true };
    return { personId, age: birth && !notBornYet ? completedYears(birth, date) : null, notBornYet };
  };
  const birthRecords = (age: number | null): ParentBirthRecord[] => births.filter(birth => birth.age === age).map(birth => ({
    parentId: birth.parentId, childId: birth.childId, age: birth.age,
    birthDate: isoDate(birth.date),
    otherParents: [...biologicalChildren].filter(([id, ids]) => id !== birth.parentId && ids.has(birth.childId))
      .map(([id]) => ageAtBirth(id, birth.date)),
    children: [...children.get(birth.parentId)!].map(id => ageAtBirth(id, birth.date)),
    laterChildren: [...children.get(birth.parentId)!].map(personId => {
      const value = eventDate(people.get(personId)!, 'birthday', ['BIRT', 'BIRTH']);
      const date = exactDate(value);
      if (date && ordinal(date) > ordinal(birth.date) && ordinal(date) <= ordinal(now)) {
        return { personId, birthDate: isoDate(date), ...birthInterval(birth.date, date), sort: ordinal(date) };
      }
      const partial = !date ? partialDate(value) : null;
      if (partial) {
        const earliest = { year: partial.year, month: partial.month || 1, day: 1 };
        const last = utcDate({ year: partial.year, month: (partial.month || 12) + 1, day: 0 });
        const latest = { year: last.getUTCFullYear(), month: last.getUTCMonth() + 1, day: last.getUTCDate() };
        if (ordinal(earliest) > ordinal(birth.date) && ordinal(latest) <= ordinal(now)) {
          const months = partial.month ? (partial.year - birth.date.year) * 12 + partial.month - birth.date.month : null;
          return { personId, birthDate: String(value).trim(), years: months === null ? partial.year - birth.date.year : Math.floor(months / 12),
            ...(months === null ? {} : { months: months % 12 }), estimated: true as const, sort: ordinal(earliest) };
        }
      }
      return null;
    }).filter(value => value !== null).sort((a, b) => a.sort - b.sort || a.personId.localeCompare(b.personId))
      .map(({ sort, ...value }) => value),
  }));
  return {
    generations: queue.length === people.size ? generations : null,
    averageSiblings: people.size ? [...siblings.values()].reduce((sum, ids) => sum + ids.size, 0) / people.size : null,
    parentAgeSampleSize: parentAges.length,
    averageParentAge: parentAges.length ? parentAges.reduce((sum, age) => sum + age, 0) / parentAges.length : null,
    youngestParentAge, oldestParentAge,
    youngestParentBirths: birthRecords(youngestParentAge), oldestParentBirths: birthRecords(oldestParentAge),
  };
}

export function calculateTreeStatistics(data: Data, today = new Date()) {
  const now = { year: today.getFullYear(), month: today.getMonth() + 1, day: today.getDate() };
  let living = 0, deceased = 0, unknown = 0, totalYears = 0, ageSampleSize = 0;
  let deceasedYears = 0, lifespanSampleSize = 0;
  for (const person of data) {
    const status = getPersonLifeStatus(person, today);
    const dead = status === 'deceased';
    const alive = status === 'living';
    if (dead) deceased++;
    else if (alive) living++;
    else unknown++;
    const birth = exactDate(eventDate(person, 'birthday', ['BIRT', 'BIRTH']));
    const end = dead ? exactDate(eventDate(person, 'deathDate', ['DEAT', 'DEATH'])) : alive ? now : null;
    if (!birth || !end || ordinal(birth) > ordinal(end) || ordinal(end) > ordinal(now)) continue;
    const years = completedYears(birth, end);
    totalYears += years;
    ageSampleSize++;
    if (dead) { deceasedYears += years; lifespanSampleSize++; }
  }
  return { ...familyStatistics(data, now), people: data.length, living, deceased, unknown, totalYears, ageSampleSize,
    excludedAges: data.length - ageSampleSize, averageAge: ageSampleSize ? totalYears / ageSampleSize : null,
    lifespanSampleSize, averageLifespan: lifespanSampleSize ? deceasedYears / lifespanSampleSize : null,
    asOf: `${now.year}-${String(now.month).padStart(2, '0')}-${String(now.day).padStart(2, '0')}` };
}
