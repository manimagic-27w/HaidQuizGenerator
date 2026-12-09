import { NextResponse } from "next/server";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { db, studySessions } from "@/db";
import { apiMember } from "@/lib/auth";
import { sessionFor } from "@/lib/study/core";
import { todayET } from "@/lib/study/dates";

const MAX_PER_DAY = 6; // keeps Claude costs in check

/**
 * "Practice again": a new extra session with fresh questions on the same topics as a finished one.
 * Its answers count toward readiness, but it isn't part of the plan, so it can't hide missed work.
 */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await apiMember();
  if (!viewer) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const got = await sessionFor(viewer, (await params).id);
  if (!got || got.asParent) return NextResponse.json({ error: "Session not found." }, { status: 404 });
  const { session, test } = got;
  if (session.status !== "done") return NextResponse.json({ error: "Finish the session first." }, { status: 409 });
  if (test.status !== "active") return NextResponse.json({ error: "This plan isn't running." }, { status: 409 });
  const today = todayET();
  const root = session.redoOf || session.id;

  // Already started one for this session today: go back to it.
  const [open] = await db.select({ id: studySessions.id }).from(studySessions)
    .where(and(eq(studySessions.testId, test.id), eq(studySessions.redoOf, root), eq(studySessions.day, today), eq(studySessions.status, "planned")));
  if (open) return NextResponse.json({ id: open.id });

  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(studySessions)
    .where(and(eq(studySessions.testId, test.id), isNotNull(studySessions.redoOf), eq(studySessions.day, today)));
  if (n >= MAX_PER_DAY) return NextResponse.json({ error: `That's ${MAX_PER_DAY} extra sessions today. Take a break and come back tomorrow!` }, { status: 429 });

  const [s] = await db.insert(studySessions).values({
    testId: test.id, day: today, slot: 100 + n, kind: session.kind, topicIds: session.topicIds, redoOf: root,
  }).returning({ id: studySessions.id });
  return NextResponse.json({ id: s.id });
}
