import Link from "next/link";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, quizzes, questions, attempts, spellingLists, spellingWords } from "@/db";
import { canSee } from "@/lib/auth";
import { GAMES, type Game } from "@/lib/spelling";
import { summarize, wordProgress } from "@/lib/spellingProgress";
import TodayPlans from "@/components/study/TodayPlans";

/**
 * A child's home screen: what's assigned to them, with their own progress.
 * `parentView` renders the same screen for a parent looking over their shoulder: buttons read exactly as the
 * child sees them, but they open previews (a parent can't record anything as the child), and finished quizzes
 * link to the child's latest results.
 */
export default async function StudentHome({ familyId, student, parentView = false }: {
  familyId: string; student: { id: string; name: string }; parentView?: boolean;
}) {
  const all = await db
    .select({ id: quizzes.id, title: quizzes.title, subject: quizzes.subject, createdAt: quizzes.createdAt, assignedTo: quizzes.assignedTo, madeByStudent: quizzes.madeByStudent, testId: quizzes.testId, count: sql<number>`count(${questions.id})::int` })
    .from(quizzes).leftJoin(questions, eq(questions.quizId, quizzes.id))
    .where(and(eq(quizzes.ownerFamilyId, familyId), eq(quizzes.archived, false))).groupBy(quizzes.id).orderBy(desc(quizzes.createdAt));
  const list = all.filter((q) => !q.testId && canSee(q.assignedTo, student.id));
  const allSpelling = await db
    .select({ id: spellingLists.id, title: spellingLists.title, assignedTo: spellingLists.assignedTo, createdAt: spellingLists.createdAt, count: sql<number>`count(${spellingWords.id})::int` })
    .from(spellingLists).leftJoin(spellingWords, eq(spellingWords.listId, spellingLists.id))
    .where(and(eq(spellingLists.ownerFamilyId, familyId), eq(spellingLists.archived, false))).groupBy(spellingLists.id).orderBy(desc(spellingLists.createdAt));
  const spelling = allSpelling.filter((l) => canSee(l.assignedTo, student.id));
  const spellProg = await wordProgress(spelling.map((l) => l.id), student.id);
  const mine = await db.select({
    id: attempts.id, quizId: attempts.quizId, status: attempts.status, score: attempts.score, total: attempts.total, finishedAt: attempts.finishedAt,
  }).from(attempts).where(and(eq(attempts.studentId, student.id), eq(attempts.ownerFamilyId, familyId))).orderBy(desc(attempts.finishedAt));

  const firstName = student.name.split(" ")[0];
  return (
    <>
      <section className="stack">
        <div className="spread">
          <h1>{`Ready to study${firstName ? `, ${firstName}` : ""}?`}</h1>
          <Link className="btn sm" href={parentView ? `/classes?student=${student.id}` : "/classes"}>{parentView ? "Their classes" : "My classes"}</Link>
        </div>
        <p className="muted">{spelling.length && !list.length ? "Pick a spelling game. Turn your sound on!" : "Pick a quiz or a spelling game. Take your time."}</p>
      </section>
      <TodayPlans familyId={familyId} studentId={student.id} parentView={parentView} />
      {!list.length && spelling.length ? null : !list.length ? (
        <div className="notice">
          <h3>No quizzes yet</h3>
          <p className="small" style={{ marginTop: 6 }}>When a new quiz is added it shows up here.</p>
        </div>
      ) : (
        <div className="qlist">
          {list.map((q) => {
            const tries = mine.filter((a) => a.quizId === q.id);
            const done = tries.filter((a) => a.status === "done");
            const open = tries.some((a) => a.status !== "done");
            const best = done.length ? Math.max(...done.map((a) => Math.round((100 * (a.score || 0)) / (a.total || 1)))) : null;
            return (
              <article className="sheet qcard" key={q.id}>
                {(q.subject || q.madeByStudent) && <div className="row" style={{ gap: 6 }}>{q.subject && <span className="pill info">{q.subject}</span>}{q.madeByStudent && <span className="pill hi">Practice</span>}</div>}
                <h3>{q.title}</h3>
                <p className="small muted">{q.count} questions · added {q.createdAt.toLocaleDateString("en-US", { month: "short", day: "numeric" })}</p>
                <div className="foot">
                  <span className="small muted">
                    {best != null ? <>Best: <b className="mono">{best}%</b> · {done.length} {done.length === 1 ? "try" : "tries"}</> : open ? "Started, not finished" : "Not taken yet"}
                  </span>
                  <div className="row" style={{ gap: 6 }}>
                    {parentView && done[0] && <Link className="btn sm ghost" href={`/results/${done[0].id}`}>Their results</Link>}
                    <Link prefetch={false} href={`/quiz/${q.id}`} className={`btn sm ${open ? "" : "primary"}`}
                      title={parentView ? "Opens a preview. Nothing is saved to their account." : undefined}>
                      {open ? "Resume" : done.length ? "Retake" : "Start"}
                    </Link>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
      <section className="stack">
        <div className="spread"><h2>Spelling</h2><Link className="btn sm" href="/spelling/abc">ABC Order</Link></div>
        {spelling.length > 0 && (
          <div className="qlist">
            {spelling.map((l) => {
              const sum = summarize(spellProg.get(l.id) || []);
              return (
                <article className="sheet qcard" key={l.id}>
                  <div><span className="pill hi">Spelling</span></div>
                  <h3>{l.title}</h3>
                  <p className="small muted">{l.count} words{sum.total && (sum.mastered || sum.learning) ? <> · <b className="mono">{sum.mastered}</b> mastered</> : null}</p>
                  {sum.total > 0 && (
                    <div className="mbar" aria-hidden="true">
                      <i className="m" style={{ width: `${(100 * sum.mastered) / sum.total}%` }} />
                      <i className="l" style={{ width: `${(100 * sum.learning) / sum.total}%` }} />
                    </div>
                  )}
                  <div className="foot">
                    {parentView && <Link className="btn sm ghost" href={`/parent/spelling/${l.id}`}>Their progress</Link>}
                    {(Object.keys(GAMES) as Game[]).map((g, i) => (
                      <Link key={g} prefetch={false} href={`/spelling/${l.id}/${g}`} className={`btn sm ${i === 0 ? "primary" : ""}`}>{GAMES[g].name}</Link>
                    ))}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </>
  );
}
