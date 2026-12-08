import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db, tests, classes } from "@/db";
import { apiMember } from "@/lib/auth";
import { canEditSchedule } from "@/lib/classes";
import { isDay, todayET } from "@/lib/study/dates";
import { FORMATS } from "@/lib/study/constants";

/** Start a new test: the student for herself, or a parent for one of their children. Materials come next. */
export async function POST(req: Request) {
  const viewer = await apiMember();
  if (!viewer) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const b = await req.json().catch(() => ({}));
  const studentId = viewer.isParent ? String(b.studentId || "") : viewer.id;
  if (!studentId || !(await canEditSchedule(viewer, studentId))) return NextResponse.json({ error: "Pick which child the test is for." }, { status: 400 });

  const title = String(b.title || "").trim().replace(/\s+/g, " ").slice(0, 120);
  if (!title) return NextResponse.json({ error: "Name the test, e.g. \"Unit 4: Federalism\"." }, { status: 400 });
  if (!isDay(b.testDate) || b.testDate <= todayET()) return NextResponse.json({ error: "Pick a test date after today." }, { status: 400 });
  const format = typeof b.format === "string" && b.format in FORMATS ? b.format : "mixed";
  const weekdays = Array.isArray(b.weekdays) ? [...new Set((b.weekdays as unknown[]).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort() : [0, 1, 2, 3, 4, 5, 6];
  if (!weekdays.length) return NextResponse.json({ error: "Pick at least one day of the week to study." }, { status: 400 });
  const sessionsPerDay = Math.max(1, Math.min(3, Number(b.sessionsPerDay) || 1));

  let subject = String(b.subject || "").trim().slice(0, 40), teacher = "", classId: string | null = null;
  if (typeof b.classId === "string" && /^[0-9a-f-]{36}$/i.test(b.classId)) {
    const [c] = await db.select().from(classes).where(and(eq(classes.id, b.classId), eq(classes.ownerFamilyId, viewer.familyId), eq(classes.studentId, studentId)));
    if (c) { classId = c.id; subject = c.name.slice(0, 40); teacher = c.teacher; }
  }
  const [t] = await db.insert(tests).values({
    ownerFamilyId: viewer.familyId, studentId, classId, title, subject, teacher, testDate: b.testDate, format, weekdays, sessionsPerDay, createdBy: viewer.id,
  }).returning({ id: tests.id });
  return NextResponse.json({ id: t.id });
}
