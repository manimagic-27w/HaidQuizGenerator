/** Class schedule terms and school years. No server imports, so client components can use it. */

export type Term = "year" | "fall" | "spring";
export const TERMS: Record<Term, string> = { year: "Full year", fall: "Fall semester", spring: "Spring semester" };
export type ClassRow = { id: string; name: string; teacher: string; term: Term };

/** The school year a date falls in, e.g. "2026-27". A new year starts in July. */
export function schoolYearOf(d = new Date()): string {
  const y = d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1;
  return `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
}

/** "2026-27" style, where the second year follows the first. */
export function isSchoolYear(s: unknown): s is string {
  if (typeof s !== "string") return false;
  const m = /^(\d{4})-(\d{2})$/.exec(s);
  return !!m && (Number(m[1]) + 1) % 100 === Number(m[2]);
}

export const nextSchoolYear = (s: string) => {
  const y = Number(s.slice(0, 4)) + 1;
  return `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
};
