import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireViewer } from "@/lib/auth";
import { sessionFor } from "@/lib/study/core";
import { KIND_LABEL } from "@/lib/study/constants";
import { fmtDay } from "@/lib/study/dates";
import SessionRunner from "./SessionRunner";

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
        <p className="muted">{KIND_LABEL[session.kind]} · {fmtDay(session.day)}{pct != null ? ` · ${pct}% right` : ""} · {Math.round(session.activeMs / 60000)} min</p>
        <Link className="btn primary" href={`/tests/${id}`}>Back to the plan</Link>
      </section>
    );
  }
  return <SessionRunner sessionId={session.id} testId={test.id} testTitle={test.title} kind={session.kind} note={test.parentNote} />;
}
