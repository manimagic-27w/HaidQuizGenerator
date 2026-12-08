import Link from "next/link";
import type { TestSummary } from "@/lib/study/core";
import { daysBetween, fmtDay, relDay } from "@/lib/study/dates";
import { KIND_LABEL } from "@/lib/study/constants";
import { fmtDur } from "@/lib/metrics";

/** Small pieces shared by the student and parent views of a study plan. */

export function StatusPill({ s }: { s: TestSummary["status"] }) {
  return <span className={`pill ${s.tone}`}>{s.label}</span>;
}

export function Meter({ pct, label }: { pct: number; label?: string }) {
  const tone = pct >= 80 ? "good" : pct >= 60 ? "warn" : "bad";
  return (
    <div className="meter" role="img" aria-label={`${label || "Readiness"} ${pct}%`}>
      <i className={tone} style={{ width: `${Math.max(2, Math.min(100, pct))}%` }} />
    </div>
  );
}

export function countdown(testDate: string, today: string) {
  const n = daysBetween(today, testDate);
  return n < 0 ? "test is over" : n === 0 ? "today" : n === 1 ? "tomorrow" : `${n} days`;
}

function sessionLine(s: { kind: string; topicIds: string[] }, topics: TestSummary["topics"]) {
  const names = s.topicIds.map((id) => topics.find((t) => t.id === id)?.title).filter(Boolean);
  return `${KIND_LABEL[s.kind] || s.kind}${s.kind === "learn" && names.length ? `: ${names.join(", ")}` : ""}`;
}

/** A card for an upcoming test: who and what, when, status, progress, readiness, last and next. */
export function TestCard({ sum, who, href, parent = false }: { sum: TestSummary; who?: string; href: string; parent?: boolean }) {
  const { test, status, readiness, done, planned, last, next, today, topics } = sum;
  return (
    <article className="sheet qcard">
      <div className="row" style={{ gap: 6 }}>
        {who && <span className="pill hi">{who}</span>}
        {test.subject && <span className="pill info">{test.subject}</span>}
        <StatusPill s={status} />
        {!test.reviewedAt && test.status === "active" && parent && <span className="pill warn">New plan</span>}
        {test.gradeStatus === "pending" && parent && <span className="pill warn">Grade to approve</span>}
      </div>
      <h3>{test.title}</h3>
      <p className="small muted">{fmtDay(test.testDate, { weekday: "long", month: "short", day: "numeric" })} · {countdown(test.testDate, today)}</p>
      {(test.status === "active" || test.status === "paused" || test.status === "done") && (
        <>
          <div className="stack" style={{ gap: 4 }}>
            <div className="spread small"><span>Readiness</span><b className="mono">{readiness}%</b></div>
            <Meter pct={readiness} />
          </div>
          <p className="small muted">{done} of {planned} sessions done</p>
          <p className="small">
            {last?.finishedAt ? <>Last studied {relDay(last.day, today)}, {fmtDur(last.activeMs)}</> : "Not started yet"}
            {next && <> · Next: {relDay(next.day, today)}, {sessionLine(next, topics)}</>}
          </p>
        </>
      )}
      {test.status === "mapping" && <p className="small muted">Adding materials</p>}
      {test.status === "review" && <p className="small muted">Topic map ready to review</p>}
      <div className="foot"><span /><Link className="btn sm" href={href}>Open</Link></div>
    </article>
  );
}

export { sessionLine };
