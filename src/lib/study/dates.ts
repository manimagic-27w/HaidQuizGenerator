/** Calendar days as YYYY-MM-DD strings in US Eastern time, so "today" matches the family's day. */

const TZ = "America/New_York";

export function todayET(now = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: TZ }); // en-CA formats as YYYY-MM-DD
}

const parse = (d: string) => new Date(`${d}T12:00:00Z`);
const fmt = (d: Date) => d.toISOString().slice(0, 10);

export const addDays = (d: string, n: number) => { const x = parse(d); x.setUTCDate(x.getUTCDate() + n); return fmt(x); };
export const daysBetween = (a: string, b: string) => Math.round((parse(b).getTime() - parse(a).getTime()) / 864e5);
export const weekday = (d: string) => parse(d).getUTCDay();
export const isDay = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(parse(s).getTime()) && fmt(parse(s)) === s;

export function fmtDay(d: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" }) {
  return parse(d).toLocaleDateString("en-US", { ...opts, timeZone: "UTC" });
}

/** "today", "tomorrow", "Friday", or "Dec 19" */
export function relDay(d: string, today = todayET()) {
  const n = daysBetween(today, d);
  if (n === 0) return "today";
  if (n === 1) return "tomorrow";
  if (n === -1) return "yesterday";
  if (n > 1 && n < 7) return fmtDay(d, { weekday: "long" });
  return fmtDay(d, { month: "short", day: "numeric" });
}

export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
