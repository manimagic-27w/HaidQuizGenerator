import { addDays, daysBetween, weekday } from "./dates";
import type { SessionKind } from "@/db/schema";

/**
 * Spreads the remaining work over the days she can study, front-loading new topics and ending with review:
 * learn sessions first (one or two topics each), then mixed practice, a timed practice test two days out,
 * and a light review of weak spots the last day. Pure, so it can be re-run whenever anything changes.
 */

export type PlanTopic = { id: string; weight: number; flag: "focus" | "skip" | null; learned: boolean };
export type PlannedSession = { day: string; slot: number; kind: SessionKind; topicIds: string[] };

export type PlanInput = {
  today: string;
  testDate: string;
  weekdays: number[];
  offDays: string[];
  sessionsPerDay: number;
  /** sessions already finished today (they use up today's slots) */
  doneToday: number;
  topics: PlanTopic[];
  practiceDone: boolean;
};

export type Plan = { sessions: PlannedSession[]; tight: boolean };

/** The days left to study, oldest first: today up to the day before the test, on her days, minus days off. */
export function studyDays(i: Pick<PlanInput, "today" | "testDate" | "weekdays" | "offDays">): string[] {
  const out: string[] = [];
  const n = daysBetween(i.today, i.testDate);
  for (let k = 0; k < n; k++) {
    const d = addDays(i.today, k);
    if (i.weekdays.includes(weekday(d)) && !i.offDays.includes(d)) out.push(d);
  }
  return out;
}

export function buildPlan(i: PlanInput): Plan {
  const spd = Math.max(1, Math.min(3, i.sessionsPerDay));
  let days = studyDays(i);
  // The test is soon but none of her days are left: still offer one session today.
  if (!days.length && daysBetween(i.today, i.testDate) > 0) days = [i.today];
  const slots: { day: string; slot: number }[] = [];
  for (const d of days) {
    const start = d === i.today ? Math.min(spd, i.doneToday) : 0;
    for (let s = start; s < spd; s++) slots.push({ day: d, slot: s });
  }
  if (!slots.length) return { sessions: [], tight: false };

  const kinds: (SessionKind | null)[] = slots.map(() => null);
  // Last slot: light review. Practice test: the last slot two days out (or the one before the review).
  if (slots.length >= 3) kinds[slots.length - 1] = "review";
  if (!i.practiceDone && slots.length >= 4) {
    const target = addDays(i.testDate, -2);
    let p = -1;
    for (let k = slots.length - 2; k >= 0; k--) if (slots[k].day <= target) { p = k; break; }
    if (p < 0) p = slots.length - 2;
    kinds[p] = "practice";
  }

  // New topics, biggest-first within "extra focus", in their order otherwise.
  const toLearn = i.topics.filter((t) => t.flag !== "skip" && !t.learned)
    .sort((a, b) => (a.flag === "focus" ? 0 : 1) - (b.flag === "focus" ? 0 : 1));
  const free = kinds.map((k, n) => (k ? -1 : n)).filter((n) => n >= 0);
  // Leave at least a third of the free slots for mixed practice when there's room.
  const learnSlots = Math.max(1, Math.min(free.length, Math.ceil(free.length * 0.67)));
  // Pack topics into learn sessions: a big topic (weight 4-5) counts as two.
  const load = (t: PlanTopic) => (t.weight >= 4 ? 2 : 1);
  const totalLoad = toLearn.reduce((s, t) => s + load(t), 0);
  const perSession = Math.max(2, Math.ceil(totalLoad / Math.max(1, learnSlots)));
  const groups: string[][] = [];
  let cur: string[] = [], curLoad = 0;
  for (const t of toLearn) {
    if (cur.length && curLoad + load(t) > perSession) { groups.push(cur); cur = []; curLoad = 0; }
    cur.push(t.id); curLoad += load(t);
  }
  if (cur.length) groups.push(cur);
  const tight = groups.length > free.length || perSession > 3;
  // If there are more groups than free slots, fold the extras into the last learn sessions.
  while (groups.length > Math.max(1, free.length)) { const extra = groups.pop()!; groups[groups.length - 1].push(...extra); }

  const sessions: PlannedSession[] = [];
  let g = 0;
  slots.forEach((s, n) => {
    let kind = kinds[n];
    let topicIds: string[] = [];
    if (!kind) {
      if (g < groups.length) { kind = "learn"; topicIds = groups[g++]; }
      else kind = "mixed";
    }
    sessions.push({ ...s, kind, topicIds });
  });
  // Too few slots for even the learn sessions: learning wins over the practice test and review.
  if (g < groups.length) {
    for (let n = sessions.length - 1; n >= 0 && g < groups.length; n--) {
      if (sessions[n].kind !== "learn") { sessions[n] = { ...sessions[n], kind: "learn", topicIds: groups[g++] }; }
    }
  }
  return { sessions, tight };
}
