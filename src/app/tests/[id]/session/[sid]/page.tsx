import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireViewer } from "@/lib/auth";
import { sessionFor } from "@/lib/study/core";
import { KIND_LABEL } from "@/lib/study/constants";
import { fmtDay } from "@/lib/study/dates";
import SessionRunner from "./SessionRunner";
import PracticeAgain from "./PracticeAgain";

export const dynamic = "force-dynamic";

export default async function SessionPage({ params }: { params: Promise<{ id: string; sid: string }> }) {
  const viewer = await requireViewer();
  const { id, sid } = await params;
  const got = await sessionFor(viewer, sid);
  if (!got || got.test.id !== id) notFound();
  if (got.asParent) redirect(`/tests/${id}`);
  const { session, test } = got;
  if (session.status === "done") {
    const pct = session.total ? Math.round((100 * (session.score || 0)) / session.total) : null;
    return (
      <section className="sheet stack sp-done" style={{ alignItems: "flex-start" }}>
        <h1>Session done</h1>
        <p className="muted">{session.redoOf ? "Extra practice" : KIND_LABEL[session.kind]} · {fmtDay(session.day)}{pct != null ? ` · ${pct}% right` : ""} · {Math.round(session.activeMs / 60000)} min</p>
        <div className="row">
          {test.status === "active" && <PracticeAgain sessionId={session.id} testId={id} primary />}
          <Link className="btn" href={`/tests/${id}`}>Back to the plan</Link>
        </div>
        {test.status === "active" && <p className="small muted">New questions on the same topics. Your answers count toward your readiness.</p>}
      </section>
    );
  }
  return <SessionRunner sessionId={session.id} testId={test.id} testTitle={test.title} kind={session.kind} extra={!!session.redoOf} note={session.redoOf ? "" : test.parentNote} />;
}
