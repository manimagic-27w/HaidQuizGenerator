import { daysBetween } from "./dates";

/** Readiness per topic, computed from her results (never her own rating). */

export type Result = { topicId: string | null; correct: boolean; createdAt: Date };
export type TopicReady = { topicId: string; pct: number | null; evidence: number; trend: "up" | "down" | "flat" | null };

const WINDOW = 12;

function score(rs: Result[]) {
  // recent answers count more
  let w = 0, s = 0;
  rs.forEach((r, i) => { const k = i + 1; w += k; s += r.correct ? k : 0; });
  return w ? s / w : 0;
}

export function topicReadiness(topicIds: string[], results: Result[]): TopicReady[] {
  return topicIds.map((id) => {
    const rs = results.filter((r) => r.topicId === id).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    if (!rs.length) return { topicId: id, pct: null, evidence: 0, trend: null };
    const recent = rs.slice(-WINDOW);
    const pct = Math.round(100 * score(recent));
    let trend: TopicReady["trend"] = null;
    if (rs.length >= 8) {
      const half = Math.min(6, Math.floor(rs.length / 2));
      const a = rs.slice(-2 * half, -half), b = rs.slice(-half);
      const ra = a.filter((r) => r.correct).length / a.length, rb = b.filter((r) => r.correct).length / b.length;
      trend = rb - ra > 0.1 ? "up" : ra - rb > 0.1 ? "down" : "flat";
    }
    return { topicId: id, pct, evidence: rs.length, trend };
  });
}

/** Overall readiness: topics weighted by size; thin evidence pulls a topic toward zero so 2 lucky answers aren't mastery. */
export function overallReadiness(topics: { id: string; weight: number; flag: string | null }[], per: TopicReady[]): number {
  const live = topics.filter((t) => t.flag !== "skip");
  const total = live.reduce((s, t) => s + t.weight, 0);
  if (!total) return 0;
  const sum = live.reduce((s, t) => {
    const r = per.find((p) => p.topicId === t.id);
    if (!r || r.pct == null) return s;
    return s + t.weight * r.pct * Math.min(1, r.evidence / 5);
  }, 0);
  return Math.round(sum / total);
}

export type PlanStatus = { label: "On track" | "Slightly behind" | "Behind" | "At risk" | "Paused" | "Done" | "Setting up"; tone: "good" | "warn" | "bad" | "info" };

/** Missed sessions since she last studied decide how far behind she is. */
export function planStatus(o: {
  status: string; testDate: string; today: string; readiness: number;
  sessions: { day: string; status: string; finishedAt: Date | null }[];
}): PlanStatus & { behind: number; daysLeft: number } {
  const daysLeft = daysBetween(o.today, o.testDate);
  const base = { behind: 0, daysLeft };
  if (o.status === "mapping" || o.status === "review") return { ...base, label: "Setting up", tone: "info" };
  if (o.status === "done" || daysLeft < 0) return { ...base, label: "Done", tone: "info" };
  if (o.status === "paused") return { ...base, label: "Paused", tone: "info" };
  const sorted = [...o.sessions].sort((a, b) => a.day.localeCompare(b.day));
  let behind = 0;
  for (const s of sorted) {
    if (s.status === "done") behind = 0;
    else if (s.status === "missed") behind++;
  }
  if (behind >= 2 && o.readiness < 70 && daysLeft <= 3) return { ...base, behind, label: "At risk", tone: "bad" };
  if (behind >= 2) return { ...base, behind, label: "Behind", tone: "bad" };
  if (behind === 1) return { ...base, behind, label: "Slightly behind", tone: "warn" };
  return { ...base, behind, label: "On track", tone: "good" };
}
