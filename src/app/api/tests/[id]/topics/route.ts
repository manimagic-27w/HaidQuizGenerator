import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db, testTopics } from "@/db";
import { apiMember } from "@/lib/auth";
import { replan, testFor } from "@/lib/study/core";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Fix the topic map: rename, resize, remove ("we didn't cover 4.3"), or flag "extra focus" / "not on the test".
 * Body: { changes: [{ id, title?, weight?, flag?: "focus"|"skip"|null, remove?: true }] }
 */
export async function PATCH(req: Request, { params }: Ctx) {
  const viewer = await apiMember();
  if (!viewer) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const got = await testFor(viewer, (await params).id);
  if (!got) return NextResponse.json({ error: "Test not found." }, { status: 404 });
  const { test } = got;
  const b = await req.json().catch(() => ({}));
  const changes = Array.isArray(b.changes) ? b.changes.slice(0, 40) : [];
  for (const c of changes) {
    if (typeof c?.id !== "string" || !/^[0-9a-f-]{36}$/i.test(c.id)) continue;
    const where = and(eq(testTopics.id, c.id), eq(testTopics.testId, test.id));
    if (c.remove) {
      // Once the plan runs, removing would lose her results: mark it "not on the test" instead.
      if (test.status === "review" || test.status === "mapping") await db.delete(testTopics).where(where);
      else await db.update(testTopics).set({ flag: "skip" }).where(where);
      continue;
    }
    const set: Partial<typeof testTopics.$inferInsert> = {};
    if (typeof c.title === "string" && c.title.trim()) set.title = c.title.trim().slice(0, 80);
    if (c.weight !== undefined) set.weight = Math.max(1, Math.min(5, Math.round(Number(c.weight) || 3)));
    if (c.flag !== undefined) set.flag = c.flag === "focus" || c.flag === "skip" ? c.flag : null;
    if (Object.keys(set).length) await db.update(testTopics).set(set).where(where);
  }
  if (test.status === "active") await replan(test);
  return NextResponse.json({ ok: true });
}
