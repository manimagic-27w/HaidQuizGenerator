import { z } from "zod";
import { and, eq, inArray } from "drizzle-orm";
import { db, attemptAnswers, attempts, questions, quizzes, studySessions, testTopics, topicResults, tests, type Test } from "@/db";
import { markCard } from "./core";
import { metrics } from "@/lib/metrics";
import { alertOnce, emailHtml, siteUrl } from "./notify";

export const itemSchema = z.object({
  topicId: z.string().uuid().nullable(),
  source: z.enum(["card", "match", "fill", "order", "short", "quiz", "check"]),
  key: z.string().max(300).default(""),
  prompt: z.string().max(700).default(""),
  answer: z.string().max(400).default(""),
  correct: z.boolean(),
  ms: z.number().min(0).max(3_600_000).default(0),
});
export const resultsSchema = z.object({
  items: z.array(itemSchema).max(80).default([]),
  cards: z.array(z.object({ id: z.string().uuid(), got: z.boolean() })).max(80).default([]),
});

/** Saves graded answers (and flashcard marks) for a session, keeping only topics that belong to this test. */
export async function recordResults(test: Test, sessionId: string, body: z.infer<typeof resultsSchema>, extra = false) {
  const topicIds = new Set((await db.select({ id: testTopics.id }).from(testTopics).where(eq(testTopics.testId, test.id))).map((t) => t.id));
  const rows = body.items.map((i) => ({
    testId: test.id, sessionId, topicId: i.topicId && topicIds.has(i.topicId) ? i.topicId : null, source: i.source,
    itemKey: i.key, prompt: i.prompt, answer: i.answer, correct: i.correct, ms: Math.round(i.ms),
  }));
  for (const c of body.cards) {
    const card = await markCard(test, c.id, c.got, !extra);
    if (card) rows.push({ testId: test.id, sessionId, topicId: card.topicId, source: "card", itemKey: `card:${card.id}`, prompt: card.front, answer: card.back, correct: c.got, ms: 0 });
  }
  if (rows.length) await db.insert(topicResults).values(rows);
  return rows.length;
}

/** When a practice-test quiz is submitted: record its answers by topic and close the practice session. */
export async function closePractice(attemptId: string) {
  const [a] = await db.select().from(attempts).where(eq(attempts.id, attemptId));
  if (!a?.quizId) return;
  const [q] = await db.select().from(quizzes).where(eq(quizzes.id, a.quizId));
  if (!q?.testId) return;
  const [test] = await db.select().from(tests).where(eq(tests.id, q.testId));
  if (!test || test.studentId !== a.studentId) return;
  const sessions = await db.select().from(studySessions).where(and(eq(studySessions.testId, test.id), eq(studySessions.kind, "practice")));
  const session = sessions.find((s) => (s.content as { practiceQuizId?: string } | null)?.practiceQuizId === q.id);
  const qs = await db.select().from(questions).where(eq(questions.quizId, q.id));
  const ans = await db.select().from(attemptAnswers).where(eq(attemptAnswers.attemptId, a.id));
  const topics = await db.select({ id: testTopics.id, title: testTopics.title }).from(testTopics).where(eq(testTopics.testId, test.id));
  const byTitle = (t: string) => topics.find((x) => x.title.toLowerCase() === t.toLowerCase())?.id ?? null;
  const rows = qs.map((qq) => {
    const r = ans.find((x) => x.position === qq.position);
    return {
      testId: test.id, sessionId: session?.id ?? null, topicId: byTitle(qq.topic), source: "practice", itemKey: `q:${qq.id}`,
      prompt: qq.prompt, answer: qq.choices[qq.answerIndex] || "", correct: !!r && r.choice === qq.answerIndex, ms: r?.ms ?? 0,
    };
  });
  if (rows.length) {
    await db.delete(topicResults).where(and(eq(topicResults.testId, test.id), inArray(topicResults.itemKey, rows.map((r) => r.itemKey))));
    await db.insert(topicResults).values(rows);
  }
  const m = metrics({ ...a, status: "done", answers: ans });
  const pct = qs.length ? Math.round((100 * (a.score || 0)) / qs.length) : 0;
  if (session) {
    await db.update(studySessions).set({
      status: "done", finishedAt: a.finishedAt || new Date(), score: a.score, total: qs.length,
      activeMs: Math.round(m.active), idleMs: Math.round(a.idleMs), awayMs: Math.round(a.awayMs), rushed: m.rushed, answered: m.answered,
    }).where(eq(studySessions.id, session.id));
  }
  if (pct < 70) {
    await alertOnce({
      familyId: test.ownerFamilyId, testId: test.id, kind: "practice_low", key: a.id,
      subject: `Practice test under 70%: ${test.title}`,
      html: emailHtml("The practice test came in low", [`${test.title}: ${pct}% on the timed practice test. Her plan now leans toward the topics she missed.`], { href: `${siteUrl()}/tests/${test.id}`, label: "See which topics" }),
    });
  }
}
