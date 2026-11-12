const GEDCOM_MONTHS: Record<string, string> = {
  JAN: "01", JANUARY: "01",
  FEB: "02", FEBRUARY: "02",
  MAR: "03", MARCH: "03",
  APR: "04", APRIL: "04",
  MAY: "05",
  JUN: "06", JUNE: "06",
  JUL: "07", JULY: "07",
  AUG: "08", AUGUST: "08",
  SEP: "09", SEPT: "09", SEPTEMBER: "09",
  OCT: "10", OCTOBER: "10",
  NOV: "11", NOVEMBER: "11",
  DEC: "12", DECEMBER: "12",
};

/** Localize fully specified date values for display without changing stored GEDCOM data. */
export function formatGenealogyDate(value: string) {
  return value
    .replace(/\b(\d{1,2})\s+([A-Z]{3,9})\s+(\d{4})\b/gi, (date, day: string, month: string, year: string) => {
      const monthNumber = GEDCOM_MONTHS[month.toUpperCase()];
      return monthNumber ? `${day.padStart(2, "0")}.${monthNumber}.${year}` : date;
    })
    .replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, "$3.$2.$1");
}
