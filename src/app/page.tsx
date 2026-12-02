import Link from "next/link";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, quizzes, questions, spellingLists, spellingWords } from "@/db";
import { listStudents, requireViewer } from "@/lib/auth";
import { GAMES, type Game } from "@/lib/spelling";
import StudentHome from "@/components/StudentHome";

export const dynamic = "force-dynamic";

export default async function Home() {
  const viewer = await requireViewer();
  if (!viewer.isParent) return <StudentHome familyId={viewer.familyId} student={{ id: viewer.id, name: viewer.name }} />;

  // Parents: every active quiz and spelling list in the family, as previews.
  const list = await db
    .select({ id: quizzes.id, title: quizzes.title, subject: quizzes.subject, createdAt: quizzes.createdAt, madeByStudent: quizzes.madeByStudent, count: sql<number>`count(${questions.id})::int` })
    .from(quizzes).leftJoin(questions, eq(questions.quizId, quizzes.id))
    .where(and(eq(quizzes.ownerFamilyId, viewer.familyId), eq(quizzes.archived, false))).groupBy(quizzes.id).orderBy(desc(quizzes.createdAt));
  const spelling = await db
    .select({ id: spellingLists.id, title: spellingLists.title, count: sql<number>`count(${spellingWords.id})::int` })
    .from(spellingLists).leftJoin(spellingWords, eq(spellingWords.listId, spellingLists.id))
    .where(and(eq(spellingLists.ownerFamilyId, viewer.familyId), eq(spellingLists.archived, false))).groupBy(spellingLists.id).orderBy(desc(spellingLists.createdAt));
  const kids = await listStudents(viewer.familyId);

  return (
    <>
      <section className="stack">
        <h1>Quizzes</h1>
        <p className="muted">Every active quiz. Each student only sees the ones assigned to them. Opening a quiz from your account is a preview and isn&apos;t recorded.</p>
        {kids.length > 0 && (
          <div className="row" style={{ gap: 8 }}>
            <span className="small muted">See what your kids see:</span>
            {kids.map((k) => <Link key={k.id} className="btn sm" href={`/parent/view/${k.id}`}>{k.name.split(" ")[0] || k.email}</Link>)}
          </div>
        )}
      </section>
      {!list.length ? (
        <div className="notice">
          <h3>No quizzes yet</h3>
          <p className="small" style={{ marginTop: 6 }}>Make the first one from a study guide: <Link href="/parent/new">New quiz</Link>.</p>
        </div>
      ) : (
        <div className="qlist">
          {list.map((q) => (
            <article className="sheet qcard" key={q.id}>
              {(q.subject || q.madeByStudent) && <div className="row" style={{ gap: 6 }}>{q.subject && <span className="pill info">{q.subject}</span>}{q.madeByStudent && <span className="pill hi">Practice</span>}</div>}
              <h3>{q.title}</h3>
              <p className="small muted">{q.count} questions · added {q.createdAt.toLocaleDateString("en-US", { month: "short", day: "numeric" })}</p>
              <div className="foot"><span /><Link prefetch={false} href={`/quiz/${q.id}`} className="btn sm primary">Preview</Link></div>
            </article>
          ))}
        </div>
      )}
      {spelling.length > 0 && (
        <section className="stack">
          <div className="spread"><h2>Spelling</h2><Link className="btn sm" href="/spelling/abc">ABC Order</Link></div>
          <div className="qlist">
            {spelling.map((l) => (
              <article className="sheet qcard" key={l.id}>
                <div><span className="pill hi">Spelling</span></div>
                <h3>{l.title}</h3>
                <p className="small muted">{l.count} words</p>
                <div className="foot">
                  {(Object.keys(GAMES) as Game[]).map((g, i) => (
                    <Link key={g} prefetch={false} href={`/spelling/${l.id}/${g}`} className={`btn sm ${i === 0 ? "primary" : ""}`}>{GAMES[g].name}</Link>
                  ))}
                </div>
              </article>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
