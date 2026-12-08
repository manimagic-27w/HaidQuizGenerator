import Link from "next/link";
import { and, desc, eq } from "drizzle-orm";
import { db, tests } from "@/db";
import { listStudents, requireViewer } from "@/lib/auth";
import { refreshTest, summarize } from "@/lib/study/core";
import { todayET, fmtDay } from "@/lib/study/dates";
import { TestCard } from "@/components/study/PlanBits";
import ReminderToggle from "./ReminderToggle";
import { pushReady } from "@/lib/study/notify";

export const dynamic = "force-dynamic";
export const metadata = { title: "Tests · Quiz Desk" };

/** Every test with a study plan: upcoming first, then a history of past tests with grade vs. readiness. */
export default async function TestsPage() {
  const viewer = await requireViewer();
  const kids = viewer.isParent ? await listStudents(viewer.familyId) : [];
  const rows = await db.select().from(tests)
    .where(viewer.isParent ? eq(tests.ownerFamilyId, viewer.familyId) : and(eq(tests.ownerFamilyId, viewer.familyId), eq(tests.studentId, viewer.id)))
    .orderBy(desc(tests.testDate));
  const sums = await Promise.all(rows.map(async (t) => summarize(await refreshTest(t))));
  const today = todayET();
  const upcoming = sums.filter((s) => s.test.testDate >= today).sort((a, b) => a.test.testDate.localeCompare(b.test.testDate));
  const past = sums.filter((s) => s.test.testDate < today);
  const name = (id: string) => kids.find((k) => k.id === id)?.name.split(" ")[0] || "";
  const groups = viewer.isParent ? kids.map((k) => ({ k, list: upcoming.filter((s) => s.test.studentId === k.id) })).filter((g) => g.list.length) : [];

  return (
    <>
      <section className="stack">
        <div className="spread">
          <h1>{viewer.isParent ? "Tests" : "My tests"}</h1>
          <Link className="btn primary" href="/tests/new">New test</Link>
        </div>
        <p className="muted">{viewer.isParent
          ? "Each test has a plan of 20-minute sessions. See at a glance whether it's on track; open one to see why."
          : "Add a test and its materials, and Quiz Desk plans short sessions up to the test day."}</p>
        {!viewer.isParent && pushReady() && <ReminderToggle publicKey={process.env.VAPID_PUBLIC_KEY!} />}
      </section>

      {!upcoming.length ? (
        <div className="notice"><h3>No upcoming tests</h3><p className="small" style={{ marginTop: 6 }}>Tap New test when a test is announced.</p></div>
      ) : viewer.isParent && groups.length > 1 ? (
        groups.map((g) => (
          <section className="stack" key={g.k.id}>
            <h2>{g.k.name.split(" ")[0]}</h2>
            <div className="qlist">{g.list.map((s) => <TestCard key={s.test.id} sum={s} href={`/tests/${s.test.id}`} parent={viewer.isParent} />)}</div>
          </section>
        ))
      ) : (
        <div className="qlist">{upcoming.map((s) => <TestCard key={s.test.id} sum={s} who={viewer.isParent ? name(s.test.studentId) : undefined} href={`/tests/${s.test.id}`} parent={viewer.isParent} />)}</div>
      )}

      {past.length > 0 && (
        <section className="stack">
          <h2>Past tests</h2>
          <p className="small muted">Over a semester this shows whether planned studying pays off: the final readiness next to the real grade.</p>
          <div className="tablebox">
            <table>
              <thead><tr>{viewer.isParent && <th>Child</th>}<th>Test</th><th>Date</th><th className="n">Sessions</th><th className="n">Minutes</th><th className="n">Readiness</th><th className="n">Grade</th><th /></tr></thead>
              <tbody>
                {past.map((s) => (
                  <tr key={s.test.id}>
                    {viewer.isParent && <td>{name(s.test.studentId)}</td>}
                    <td><Link href={`/tests/${s.test.id}`}>{s.test.title}</Link></td>
                    <td>{fmtDay(s.test.testDate, { month: "short", day: "numeric" })}</td>
                    <td className="n">{s.done}</td>
                    <td className="n">{Math.round(s.sessions.reduce((a, x) => a + x.activeMs, 0) / 60000)}</td>
                    <td className="n">{s.test.finalReadiness ?? s.readiness}%</td>
                    <td className="n">{s.test.grade != null ? `${s.test.grade}%` : "—"}</td>
                    <td>{s.test.gradeStatus === "pending" ? <span className="pill warn">To approve</span> : s.test.gradeStatus === "none" ? <span className="small muted">No grade yet</span> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
