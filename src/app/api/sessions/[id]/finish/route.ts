import { NextResponse, after } from "next/server";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db, studySessions, testTopics } from "@/db";
import { apiMember } from "@/lib/auth";
import { ensureContent, nextUnwritten, sessionFor } from "@/lib/study/core";

export const runtime = "nodejs";
export const maxDuration = 300;
type Ctx = { params: Promise<{ id: string }> };

const num = (v: unknown, max: number) => Math.max(0, Math.min(max, Math.round(Number(v) || 0)));

/** Close a session with her confidence rating and timing. Learn sessions mark their topics as learned. */
export async function POST(req: Request, { params }: Ctx) {
  const viewer = await apiMember();
  if (!viewer) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const got = await sessionFor(viewer, (await params).id);
  if (!got || got.asParent) return NextResponse.json({ error: "Session not found." }, { status: 404 });
  const { session, test } = got;
  if (session.status === "done") return NextResponse.json({ ok: true });
  const b = await req.json().catch(() => ({}));
  const confidence = b.confidence == null ? null : Math.max(1, Math.min(5, Math.round(Number(b.confidence))));
  await db.update(studySessions).set({
    status: "done", finishedAt: new Date(), confidence,
    activeMs: num(b.activeMs, 86_400_000), idleMs: num(b.idleMs, 86_400_000), awayMs: num(b.awayMs, 86_400_000),
    rushed: num(b.rushed, 1000), answered: num(b.answered, 1000), score: num(b.score, 1000), total: num(b.total, 1000),
  }).where(eq(studySessions.id, session.id));
  if (session.kind === "learn" && session.topicIds.length) {
    await db.update(testTopics).set({ learnedAt: new Date() })
      .where(and(eq(testTopics.testId, test.id), inArray(testTopics.id, session.topicIds), isNull(testTopics.learnedAt)));
  }
  after(async () => {
    const n = await nextUnwritten(test.id);
    if (n && n.kind !== "practice") await ensureContent(n, test).catch((e) => console.error("prewrite failed", e));
  });
  return NextResponse.json({ ok: true });
}
