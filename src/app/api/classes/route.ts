import { NextResponse } from "next/server";
import { db, classes } from "@/db";
import { apiMember } from "@/lib/auth";
import { canEditSchedule, isSchoolYear, parseClass } from "@/lib/classes";

/** Add a class to a child's schedule. Parents for any child in their family; a child for themselves. */
export async function POST(req: Request) {
  const viewer = await apiMember();
  if (!viewer) return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  const b = await req.json().catch(() => ({}));
  const studentId = typeof b.studentId === "string" ? b.studentId : "";
  if (!studentId || !(await canEditSchedule(viewer, studentId))) return NextResponse.json({ error: "You can't change that schedule." }, { status: 403 });
  if (!isSchoolYear(b.schoolYear)) return NextResponse.json({ error: "Pick a school year." }, { status: 400 });
  const c = parseClass(b);
  if (typeof c === "string") return NextResponse.json({ error: c }, { status: 400 });
  const [row] = await db.insert(classes).values({ ownerFamilyId: viewer.familyId, studentId, schoolYear: b.schoolYear, ...c }).returning({ id: classes.id });
  return NextResponse.json({ id: row.id });
}
