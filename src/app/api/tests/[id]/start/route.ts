import { NextResponse, after } from "next/server";
import { eq, sql } from "drizzle-orm";
import { db, tests, testTopics } from "@/db";
import { apiMember } from "@/lib/auth";
import { ensureContent, nextUnwritten, replan, testFor } from "@/lib/study/core";
import { fmtDay } from "@/lib/study/dates";
import { alertOnce, emailHtml, siteUrl } from "@/lib/study/notify";
import { clerkClient } from "@clerk/nextjs/server";

export const runtime = "nodejs";
export const maxDuration = 300;
type Ctx = { params: Promise<{ id: string }> };

/** Soft approval: the plan starts right away, and parents are told so they can review and adjust it. */
export async function POST(_req: Request, { params }: Ctx) {
  const viewer = await apiMember();
  if (!viewer) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const got = await testFor(viewer, (await params).id);
  if (!got) return NextResponse.json({ error: "Test not found." }, { status: 404 });
  const { test, asParent } = got;
  if (test.status !== "review") return NextResponse.json({ error: test.status === "mapping" ? "Build the topic map first." : "The plan already started." }, { status: 409 });
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(testTopics).where(eq(testTopics.testId, test.id));
  if (!n) return NextResponse.json({ error: "The topic map is empty. Add materials and build it again." }, { status: 400 });

  const [active] = await db.update(tests).set({ status: "active", reviewedAt: asParent ? new Date() : null, updatedAt: new Date() }).where(eq(tests.id, test.id)).returning();
  const plan = await replan(active);

  if (!asParent) {
    const u = await (await clerkClient()).users.getUser(test.studentId).catch(() => null);
    const name = u?.firstName || "Your child";
    await alertOnce({
      familyId: test.ownerFamilyId, testId: test.id, kind: "plan_started", key: "1",
      subject: `${name} started a study plan: ${test.title}`,
      html: emailHtml(`${name} started a study plan`, [
        `${test.title}${test.subject ? ` (${test.subject})` : ""}, test on ${fmtDay(test.testDate, { weekday: "long", month: "short", day: "numeric" })}.`,
        `${plan.sessions.length} sessions of about 20 minutes. It's already running; you can review and adjust it anytime.`,
      ], { href: `${siteUrl()}/tests/${test.id}`, label: "Review the plan" }),
    });
  }
  // Write the first session's exercises in the background so it opens quickly.
  after(async () => {
    const s = await nextUnwritten(test.id);
    if (s && s.kind !== "practice") await ensureContent(s, active).catch((e) => console.error("prewrite failed", e));
  });
  return NextResponse.json({ ok: true, sessions: plan.sessions.length, tight: plan.tight });
}
