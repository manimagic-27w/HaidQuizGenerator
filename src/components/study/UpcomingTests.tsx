import Link from "next/link";
import { and, eq, gte, or } from "drizzle-orm";
import { db, tests } from "@/db";
import type { Student } from "@/lib/auth";
import { refreshTest, summarize } from "@/lib/study/core";
import { todayET } from "@/lib/study/dates";
import { TestCard } from "./PlanBits";

/** The top of the Parent tab: upcoming tests, soonest first, grouped by child when there are two or more. */
export default async function UpcomingTests({ familyId, students }: { familyId: string; students: Student[] }) {
  const today = todayET();
  const rows = await db.select().from(tests)
    .where(and(eq(tests.ownerFamilyId, familyId), or(gte(tests.testDate, today), eq(tests.gradeStatus, "pending"))));
  const sums = (await Promise.all(rows.map(async (t) => summarize(await refreshTest(t))))).sort((a, b) => a.test.testDate.localeCompare(b.test.testDate));
  const first = (id: string) => students.find((s) => s.id === id)?.name.split(" ")[0] || "";
  const kids = students.filter((s) => sums.some((x) => x.test.studentId === s.id));
  return (
    <section className="stack">
      <div className="spread">
        <h2>Upcoming tests</h2>
        <div className="row" style={{ gap: 6 }}><Link className="btn sm" href="/tests">All tests</Link><Link className="btn sm" href="/tests/new">New test</Link></div>
      </div>
      {!sums.length ? (
        <p className="small muted">No study plans yet. Your child adds a test with its date and materials (or you can, from New test), and it shows up here.</p>
      ) : kids.length > 1 ? kids.map((k) => (
        <div className="stack" key={k.id}>
          <h3>{first(k.id)}</h3>
          <div className="qlist">{sums.filter((s) => s.test.studentId === k.id).map((s) => <TestCard key={s.test.id} sum={s} href={`/tests/${s.test.id}`} parent />)}</div>
        </div>
      )) : (
        <div className="qlist">{sums.map((s) => <TestCard key={s.test.id} sum={s} who={first(s.test.studentId)} href={`/tests/${s.test.id}`} parent />)}</div>
      )}
    </section>
  );
}
