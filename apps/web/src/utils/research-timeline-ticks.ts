export type TimelineTick = { year: number; position: number };

/** Fixed calendar milestones; keep the data range unchanged instead of rounding it. */
export function researchTimelineTicks(min: number, max: number): TimelineTick[] {
  if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || max > 9999 || max < min) return [];
  const ticks: TimelineTick[] = [];
  for (let year = Math.ceil(min / 50) * 50; year <= max; year += 50) {
    ticks.push({ year, position: min === max ? 50 : (year - min) / (max - min) * 100 });
  }
  return ticks;
}

/** Unlabelled decades fill the gaps without duplicating a major milestone. */
export function researchTimelineMinorTicks(min: number, max: number): TimelineTick[] {
  if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || max > 9999 || max < min) return [];
  const ticks: TimelineTick[] = [];
  for (let year = Math.ceil(min / 10) * 10; year <= max; year += 10) {
    if (year % 50 !== 0) ticks.push({ year, position: min === max ? 50 : (year - min) / (max - min) * 100 });
  }
  return ticks;
}
