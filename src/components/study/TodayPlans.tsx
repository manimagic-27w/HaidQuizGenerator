import Link from "next/link";
import { and, eq, inArray } from "drizzle-orm";
import { db, tests } from "@/db";
import { refreshTest, summarize } from "@/lib/study/core";
import { relDay } from "@/lib/study/dates";
import { Meter, StatusPill, countdown, sessionLine } from "./PlanBits";

/**
 * The top of her home screen: each running plan with today's session and a one-tap Start.
 * Worded for her, with the same status a parent sees. In a parent's preview, buttons open the test page instead.
 */
export default async function TodayPlans({ familyId, studentId, parentView = false }: { familyId: string; studentId: string; parentView?: boolean }) {
  const rows = await db.select().from(tests)
    .where(and(eq(tests.ownerFamilyId, familyId), eq(tests.studentId, studentId), inArray(tests.status, ["mapping", "review", "active", "paused"])));
  const sums = (await Promise.all(rows.map(async (t) => summarize(await refreshTest(t)))))
    .filter((s) => s.test.status !== "done").sort((a, b) => a.test.testDate.localeCompare(b.test.testDate));
  return (
    <section className="stack">
      <div className="spread">
        <h2>Today</h2>
        <div className="row" style={{ gap: 6 }}>
          <Link className="btn sm" href={parentView ? "/tests" : "/tests"}>{parentView ? "All tests" : "My tests"}</Link>
          {!parentView && <Link className="btn sm primary" href="/tests/new">New test</Link>}
        </div>
      </div>
      {!sums.length ? (
        <p className="small muted">{parentView ? "No study plans running." : "Have a test coming up? Tap New test and Quiz Desk plans 20-minute sessions up to the day."}</p>
      ) : (
        <div className="qlist">
          {sums.map((s) => {
            const todays = s.sessions.filter((x) => x.day === s.today && x.status === "planned" && !x.redoOf);
            const first = todays[0];
            const href = parentView || !first ? `/tests/${s.test.id}` : `/tests/${s.test.id}/session/${first.id}`;
            return (
              <article className="sheet qcard today" key={s.test.id}>
                <div className="row" style={{ gap: 6 }}>{s.test.subject && <span className="pill info">{s.test.subject}</span>}<StatusPill s={s.status} /></div>
                <h3>{s.test.title}</h3>
                <p className="small muted">Test {countdown(s.test.testDate, s.today) === "today" ? "today" : `in ${countdown(s.test.testDate, s.today)}`}</p>
                {s.test.status === "active" && (
                  <>
                    <div className="stack" style={{ gap: 4 }}><div className="spread small"><span>Readiness</span><b className="mono">{s.readiness}%</b></div><Meter pct={s.readiness} /></div>
                    {s.status.behind > 0 && first && <p className="small">{parentView ? "She's" : "You're"} {s.status.behind === 1 ? "one session" : `${s.status.behind} sessions`} behind. {parentView ? "Today's session catches up." : "Here's today's catch-up."}</p>}
                    <p className="small">{first ? <><b>Today:</b> {sessionLine(first, s.topics)} · 20 min</> : s.next ? <>Next: {relDay(s.next.day, s.today)}, {sessionLine(s.next, s.topics)}</> : "No sessions left before the test."}</p>
                  </>
                )}
                {s.test.status === "mapping" && <p className="small">Add materials to build the plan.</p>}
                {s.test.status === "review" && <p className="small">The topic map is ready. Check it and start the plan.</p>}
                {s.test.status === "paused" && <p className="small muted">Paused.</p>}
                <div className="foot"><span />
                  <Link className={`btn sm ${first && !parentView ? "primary" : ""}`} href={href}>{first && !parentView ? (first.startedAt ? "Resume" : "Start") : "Open"}</Link>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
