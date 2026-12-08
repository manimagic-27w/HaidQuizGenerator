import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, tests, quizzes } from "@/db";
import { apiMember } from "@/lib/auth";
import { replan, summarize, testFor } from "@/lib/study/core";
import { isDay, todayET } from "@/lib/study/dates";
import { alertOnce, emailHtml, siteUrl } from "@/lib/study/notify";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Change a test. Either can change the schedule (date, days, sessions per day, pause).
 * Only a parent can leave a note, mark the plan reviewed, or approve a grade. Only results stay untouchable.
 */
export async function PATCH(req: Request, { params }: Ctx) {
  const viewer = await apiMember();
  if (!viewer) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const got = await testFor(viewer, (await params).id);
  if (!got) return NextResponse.json({ error: "Test not found." }, { status: 404 });
  const { test, asParent } = got;
  const b = await req.json().catch(() => ({}));
  const set: Partial<typeof tests.$inferInsert> = {};
  let schedule = false;

  if (b.title !== undefined) { const t = String(b.title).trim().slice(0, 120); if (t) set.title = t; }
  if (b.testDate !== undefined) {
    if (!isDay(b.testDate) || b.testDate <= todayET()) return NextResponse.json({ error: "Pick a test date after today." }, { status: 400 });
    set.testDate = b.testDate; schedule = true;
    if (test.status === "done") set.status = "active";
  }
  if (b.weekdays !== undefined) {
    const w = (Array.isArray(b.weekdays) ? b.weekdays : []).map(Number).filter((n: number) => Number.isInteger(n) && n >= 0 && n <= 6);
    if (!w.length) return NextResponse.json({ error: "Leave at least one day of the week." }, { status: 400 });
    set.weekdays = [...new Set<number>(w)].sort(); schedule = true;
  }
  if (b.offDays !== undefined) {
    set.offDays = [...new Set<string>((Array.isArray(b.offDays) ? b.offDays : []).filter(isDay))].sort().slice(-60); schedule = true;
  }
  if (b.sessionsPerDay !== undefined) { set.sessionsPerDay = Math.max(1, Math.min(3, Number(b.sessionsPerDay) || 1)); schedule = true; }
  if (b.paused !== undefined && (test.status === "active" || test.status === "paused")) { set.status = b.paused ? "paused" : "active"; schedule = !b.paused; }

  if (asParent) {
    if (b.parentNote !== undefined) { set.parentNote = String(b.parentNote).trim().slice(0, 500); set.parentNoteAt = new Date(); }
    if (b.reviewed) set.reviewedAt = new Date();
    if (b.approveGrade !== undefined) {
      const g = Number(b.approveGrade);
      if (!Number.isFinite(g) || g < 0 || g > 120) return NextResponse.json({ error: "Enter the grade as a percent, 0 to 120." }, { status: 400 });
      set.grade = Math.round(g); set.gradeStatus = "approved";
    }
  }
  if (b.grade !== undefined && !asParent) {
    if (test.testDate > todayET()) return NextResponse.json({ error: "Enter the grade after the test." }, { status: 400 });
    if (test.gradeStatus === "approved") return NextResponse.json({ error: "A parent already approved this grade." }, { status: 409 });
    const g = Number(b.grade);
    if (!Number.isFinite(g) || g < 0 || g > 120) return NextResponse.json({ error: "Enter the grade as a percent, 0 to 120." }, { status: 400 });
    set.grade = Math.round(g); set.gradeStatus = "pending";
  }
  if ((set.grade !== undefined) && test.finalReadiness == null) set.finalReadiness = (await summarize(test)).readiness;
  if (!Object.keys(set).length) return NextResponse.json({ ok: true });

  const [updated] = await db.update(tests).set({ ...set, updatedAt: new Date() }).where(eq(tests.id, test.id)).returning();
  if (schedule && updated.status === "active") await replan(updated);
  if (set.gradeStatus === "pending") {
    await alertOnce({
      familyId: test.ownerFamilyId, testId: test.id, kind: "grade", key: String(set.grade),
      subject: `Grade to approve: ${test.title}`,
      html: emailHtml(`A grade is waiting for you`, [`${test.title}: she entered ${set.grade}%. It counts once you approve or correct it.`], { href: `${siteUrl()}/tests/${test.id}`, label: "Review the grade" }),
    });
  }
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const viewer = await apiMember();
  if (!viewer) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const got = await testFor(viewer, (await params).id);
  if (!got) return NextResponse.json({ error: "Test not found." }, { status: 404 });
  await db.update(quizzes).set({ archived: true }).where(eq(quizzes.testId, got.test.id));
  await db.delete(tests).where(eq(tests.id, got.test.id));
  return NextResponse.json({ ok: true });
}
