import { NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { clerkClient } from "@clerk/nextjs/server";
import { db, tests, families } from "@/db";
import { refreshTest, summarize, type TestSummary } from "@/lib/study/core";
import { addDays, fmtDay, todayET, weekday } from "@/lib/study/dates";
import { KIND_LABEL } from "@/lib/study/constants";
import { alertOnce, emailHtml, emailReady, parentEmails, sendEmail, sendPush, siteUrl } from "@/lib/study/notify";

export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Runs once a day (Vercel Cron, late afternoon Eastern): brings every plan up to date, sends parent alerts,
 * sends students their browser reminders, and on Sundays sends the weekly summary.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Not allowed." }, { status: 401 });
  const today = todayET();
  const rows = await db.select().from(tests).where(inArray(tests.status, ["active", "paused"]));
  const sums: TestSummary[] = [];
  let alerts = 0, reminders = 0;
  const clerk = await clerkClient();
  const names = new Map<string, string>();
  const nameOf = async (id: string) => {
    if (!names.has(id)) names.set(id, (await clerk.users.getUser(id).catch(() => null))?.firstName || "Your child");
    return names.get(id)!;
  };

  for (const row of rows) {
    const t = await refreshTest(row);
    const s = await summarize(t);
    sums.push(s);
    if (t.status !== "active") continue;
    const name = await nameOf(t.studentId);
    const link = { href: `${siteUrl()}/tests/${t.id}`, label: "Open the plan" };
    if (s.status.behind >= 2) {
      if (await alertOnce({ familyId: t.ownerFamilyId, testId: t.id, kind: "behind", key: today,
        subject: `${name} is ${s.status.behind} sessions behind: ${t.title}`,
        html: emailHtml(`${name} is ${s.status.behind} sessions behind`, [`${t.title}, test ${fmtDay(t.testDate, { weekday: "long", month: "short", day: "numeric" })}. The remaining work has been re-spread over the days left; readiness is ${s.readiness}%.`], link) })) alerts++;
    }
    if (addDays(today, 2) === t.testDate) {
      const weak = s.topics.filter((x) => x.flag !== "skip").map((x) => ({ x, r: s.per.find((p) => p.topicId === x.id) })).filter((w) => (w.r?.pct ?? 0) < 70);
      if (weak.length && await alertOnce({ familyId: t.ownerFamilyId, testId: t.id, kind: "weak_two_days", key: t.testDate,
        subject: `Test in 2 days, ${weak.length} weak topic${weak.length === 1 ? "" : "s"}: ${t.title}`,
        html: emailHtml(`${t.title} is in 2 days`, [`Still weak: ${weak.map((w) => `${w.x.title} (${w.r?.pct ?? 0}%)`).join(", ")}. Her last sessions focus on these.`], link) })) alerts++;
    }
    // Reminder on her laptop when today's session isn't done yet.
    const due = s.sessions.find((x) => x.day === today && x.status === "planned" && !x.redoOf);
    if (due) reminders += await sendPush(t.studentId, {
      title: `Study time: ${t.title}`,
      body: `${KIND_LABEL[due.kind]}, about 20 minutes. Test ${s.status.daysLeft <= 1 ? "tomorrow" : `in ${s.status.daysLeft} days`}.`,
      url: `/tests/${t.id}/session/${due.id}`,
    });
  }

  let digests = 0;
  if (weekday(today) === 0 && emailReady()) {
    const weekEnd = addDays(today, 7), weekStart = addDays(today, -7);
    const fams = await db.select({ id: families.id }).from(families);
    for (const f of fams) {
      const list = (await Promise.all((await db.select().from(tests).where(and(eq(tests.ownerFamilyId, f.id), inArray(tests.status, ["active", "paused", "done"]))))
        .filter((t) => t.testDate >= today && t.testDate <= weekEnd || t.testDate >= weekStart && t.testDate < today)
        .map((t) => sums.find((x) => x.test.id === t.id) || summarize(t))));
      if (!list.length) continue;
      const to = await parentEmails(f.id, "digest");
      if (!to.length) continue;
      const lines: string[] = [];
      for (const s of list.sort((a, b) => a.test.testDate.localeCompare(b.test.testDate))) {
        const name = await nameOf(s.test.studentId);
        const mins = Math.round(s.sessions.filter((x) => x.finishedAt && x.day >= weekStart).reduce((a, x) => a + x.activeMs, 0) / 60000);
        const weakest = s.topics.filter((x) => x.flag !== "skip").map((x) => ({ x, p: s.per.find((p) => p.topicId === x.id)?.pct ?? 0 })).sort((a, b) => a.p - b.p)[0];
        lines.push(`${name} · ${s.test.title} (${fmtDay(s.test.testDate)}): ${s.status.label}, ${mins} minutes studied this week, readiness ${s.readiness}%${weakest ? `, weakest topic ${weakest.x.title} (${weakest.p}%)` : ""}${s.test.grade != null ? `, grade ${s.test.grade}%` : ""}.`);
      }
      if (await sendEmail(to, "This week's tests", emailHtml("This week's tests", lines, { href: `${siteUrl()}/tests`, label: "See all tests" }))) digests++;
    }
  }
  return NextResponse.json({ ok: true, plans: rows.length, alerts, reminders, digests });
}
