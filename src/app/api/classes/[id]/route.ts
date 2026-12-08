import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db, classes } from "@/db";
import { apiMember } from "@/lib/auth";
import { canEditSchedule, parseClass } from "@/lib/classes";

type Ctx = { params: Promise<{ id: string }> };

/** The class, if the signed-in person may change it. */
async function editable(id: string) {
  const viewer = await apiMember();
  if (!viewer || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [row] = await db.select().from(classes).where(and(eq(classes.id, id), eq(classes.ownerFamilyId, viewer.familyId)));
  return row && (await canEditSchedule(viewer, row.studentId)) ? row : null;
}

export async function PATCH(req: Request, { params }: Ctx) {
  const row = await editable((await params).id);
  if (!row) return NextResponse.json({ error: "That class isn't on a schedule you can change." }, { status: 404 });
  const c = parseClass(await req.json().catch(() => ({})));
  if (typeof c === "string") return NextResponse.json({ error: c }, { status: 400 });
  await db.update(classes).set(c).where(eq(classes.id, row.id));
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const row = await editable((await params).id);
  if (!row) return NextResponse.json({ error: "That class isn't on a schedule you can change." }, { status: 404 });
  await db.delete(classes).where(eq(classes.id, row.id));
  return NextResponse.json({ ok: true });
}
