import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, gte } from "drizzle-orm";
import {
  db, tests, testTopics, studySessions, topicResults, flashcards, quizzes, questions, teacherProfiles,
  type Test, type TestTopic, type StudySession,
} from "@/db";
import type { Viewer } from "@/lib/auth";
import { addDays, todayET } from "./dates";
import { buildPlan } from "./plan";
import { overallReadiness, planStatus, topicReadiness, type TopicReady } from "./readiness";
import { writePracticeTest, writeSession, type ProfileSummary, type SessionContent, type TopicForAI } from "./ai";

export type Member = Viewer & { familyId: string };

/** The test if this person may see it: the student it belongs to, or a parent in the family. */
export async function testFor(viewer: Member, id: string): Promise<{ test: Test; asParent: boolean } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [t] = await db.select().from(tests).where(and(eq(tests.id, id), eq(tests.ownerFamilyId, viewer.familyId)));
  if (!t) return null;
  if (viewer.isParent) return { test: t, asParent: true };
  return t.studentId === viewer.id ? { test: t, asParent: false } : null;
}

export async function sessionFor(viewer: Member, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [s] = await db.select().from(studySessions).where(eq(studySessions.id, id));
  if (!s) return null;
  const got = await testFor(viewer, s.testId);
  return got ? { session: s, ...got } : null;
}

export async function teacherProfile(familyId: string, teacher: string): Promise<ProfileSummary | null> {
  const name = normTeacher(teacher);
  if (!name) return null;
  const [p] = await db.select().from(teacherProfiles).where(and(eq(teacherProfiles.ownerFamilyId, familyId), eq(teacherProfiles.teacher, name)));
  return (p?.profile as ProfileSummary) || null;
}
export const normTeacher = (t: string) => t.trim().replace(/\s+/g, " ").toLowerCase();

// ---------- plan upkeep ----------

/**
 * Brings a plan up to date: past sessions she didn't do become missed, and the remaining work is re-spread.
 * Cheap when nothing changed, so pages call it on every load.
 */
export async function refreshTest(test: Test): Promise<Test> {
  const today = todayET();
  if (test.status === "active" && test.testDate < today) {
    const [t] = await db.update(tests).set({ status: "done", updatedAt: new Date() }).where(eq(tests.id, test.id)).returning();
    test = t;
  }
  if (test.status !== "active") return test;
  // Unfinished extra practice from earlier days just goes away; it was never part of the plan.
  await db.delete(studySessions).where(and(eq(studySessions.testId, test.id), eq(studySessions.status, "planned"), lt(studySessions.day, today), isNotNull(studySessions.redoOf)));
  const missed = await db.update(studySessions).set({ status: "missed" })
    .where(and(eq(studySessions.testId, test.id), eq(studySessions.status, "planned"), lt(studySessions.day, today), isNull(studySessions.redoOf)))
    .returning({ id: studySessions.id });
  if (missed.length) await replan(test);
  return test;
}

/** Rebuilds every future session that hasn't started, from today to the day before the test. */
export async function replan(test: Test) {
  const today = todayET();
  const topics = await db.select().from(testTopics).where(eq(testTopics.testId, test.id)).orderBy(asc(testTopics.position));
  // Extra practice sits outside the plan: it never uses up a slot and is never rebuilt.
  const sessions = await db.select().from(studySessions).where(and(eq(studySessions.testId, test.id), isNull(studySessions.redoOf)));
  const dropIds = sessions.filter((s) => s.status === "planned" && !s.startedAt && s.day >= today).map((s) => s.id);
  const kept = sessions.filter((s) => !dropIds.includes(s.id));
  // Topics count as learned once a learn session covering them is done or under way.
  const covered = new Set(kept.filter((s) => s.kind === "learn" && (s.status === "done" || s.startedAt)).flatMap((s) => s.topicIds));
  const plan = buildPlan({
    today, testDate: test.testDate, weekdays: test.weekdays, offDays: test.offDays, sessionsPerDay: test.sessionsPerDay,
    doneToday: kept.filter((s) => s.day === today && (s.status === "done" || s.startedAt)).length,
    topics: topics.map((t) => ({ id: t.id, weight: t.weight, flag: t.flag, learned: !!t.learnedAt || covered.has(t.id) })),
    practiceDone: kept.some((s) => s.kind === "practice" && (s.status === "done" || s.startedAt)),
  });
  if (dropIds.length) await db.delete(studySessions).where(inArray(studySessions.id, dropIds));
  const fresh = plan.sessions.length
    ? await db.insert(studySessions).values(plan.sessions.map((s) => ({ testId: test.id, day: s.day, slot: s.slot, kind: s.kind, topicIds: s.topicIds }))).returning()
    : [];
  // Point each missed session at the day its work moved to.
  for (const m of kept.filter((s) => s.status === "missed" && !s.movedTo)) {
    const to = fresh.find((f) => f.topicIds.some((id) => m.topicIds.includes(id))) || fresh[0];
    if (to) await db.update(studySessions).set({ movedTo: to.day }).where(eq(studySessions.id, m.id));
  }
  return { tight: plan.tight, sessions: fresh };
}

// ---------- summaries ----------

export type TestSummary = Awaited<ReturnType<typeof summarize>>;

/** Everything a card or page shows about a plan: status, progress, readiness, last and next session. */
export async function summarize(test: Test) {
  const today = todayET();
  const [topics, sessions, results] = await Promise.all([
    db.select().from(testTopics).where(eq(testTopics.testId, test.id)).orderBy(asc(testTopics.position)),
    db.select().from(studySessions).where(eq(studySessions.testId, test.id)).orderBy(asc(studySessions.day), asc(studySessions.slot)),
    db.select().from(topicResults).where(eq(topicResults.testId, test.id)).orderBy(asc(topicResults.createdAt)),
  ]);
  const per = topicReadiness(topics.map((t) => t.id), results);
  const readiness = overallReadiness(topics, per);
  const plan = sessions.filter((s) => !s.redoOf);
  const status = planStatus({ status: test.status, testDate: test.testDate, today, readiness, sessions: plan });
  const done = plan.filter((s) => s.status === "done");
  const planned = plan.filter((s) => s.status !== "missed");
  const extra = sessions.filter((s) => s.redoOf && s.status === "done").length;
  const last = [...sessions.filter((s) => s.status === "done")].sort((a, b) => (b.finishedAt?.getTime() || 0) - (a.finishedAt?.getTime() || 0))[0] || null;
  const next = plan.find((s) => s.status === "planned" && s.day >= today) || null;
  // Sticking points: what she missed more than once.
  const wrong = new Map<string, { prompt: string; answer: string; topicId: string | null; times: number; right: number }>();
  for (const r of results) {
    if (!r.itemKey && !r.prompt) continue;
    const k = r.itemKey || r.prompt;
    const w = wrong.get(k) || { prompt: r.prompt, answer: r.answer, topicId: r.topicId, times: 0, right: 0 };
    if (r.correct) w.right++; else w.times++;
    wrong.set(k, w);
  }
  const sticking = [...wrong.values()].filter((w) => w.times >= 2)
    .sort((a, b) => b.times - a.times).slice(0, 12);
  return { test, topics, sessions, results, per, readiness, status, done: done.length, planned: planned.length, extra, last, next, sticking, today };
}

export const readyFor = (per: TopicReady[], id: string) => per.find((p) => p.topicId === id);

// ---------- session content ----------

async function topicsForAI(testId: string, list: TestTopic[]): Promise<TopicForAI[]> {
  if (!list.length) return [];
  const misses = await db.select({ topicId: topicResults.topicId, prompt: topicResults.prompt, answer: topicResults.answer })
    .from(topicResults).where(and(eq(topicResults.testId, testId), eq(topicResults.correct, false), inArray(topicResults.topicId, list.map((t) => t.id))))
    .orderBy(desc(topicResults.createdAt)).limit(40);
  return list.map((t) => ({
    id: t.id, title: t.title, summary: t.summary, keyPoints: t.keyPoints, ordered: t.ordered,
    misses: [...new Set(misses.filter((m) => m.topicId === t.id).map((m) => `${m.prompt}${m.answer ? ` (right answer: ${m.answer})` : ""}`))].slice(0, 5),
  }));
}

export type StoredContent = SessionContent & { practiceQuizId?: string };

/** Writes a session's exercises with Claude (once), picking the topics for mixed and review sessions from her weakest. */
export async function ensureContent(session: StudySession, test: Test): Promise<StudySession> {
  if (session.content) return session;
  const topics = (await db.select().from(testTopics).where(eq(testTopics.testId, test.id)).orderBy(asc(testTopics.position))).filter((t) => t.flag !== "skip");
  const results = await db.select({ topicId: topicResults.topicId, correct: topicResults.correct, createdAt: topicResults.createdAt }).from(topicResults).where(eq(topicResults.testId, test.id));
  const per = topicReadiness(topics.map((t) => t.id), results);
  const pct = (id: string) => per.find((p) => p.topicId === id)?.pct ?? 0;
  const learned = topics.filter((t) => t.learnedAt);
  const weakest = (pool: TestTopic[], n: number) => [...pool].sort((a, b) =>
    (a.flag === "focus" ? -15 : 0) + pct(a.id) - ((b.flag === "focus" ? -15 : 0) + pct(b.id)) || b.weight - a.weight).slice(0, n);
  const profile = await teacherProfile(test.ownerFamilyId, test.teacher);

  if (session.kind === "practice") {
    const pool = await topicsForAI(test.id, topics);
    const len = Number(/(\d+)\s*(?:questions|items)/i.exec(profile?.length || "")?.[1]) || 20;
    const qs = await writePracticeTest({ title: test.title, topics: pool.map((t) => ({ ...t, weight: topics.find((x) => x.id === t.id)!.weight })), count: Math.max(10, Math.min(30, len)), profile });
    const [quiz] = await db.insert(quizzes).values({
      ownerFamilyId: test.ownerFamilyId, title: `Practice test: ${test.title}`, subject: test.subject, createdBy: test.studentId,
      assignedTo: [test.studentId], testId: test.id,
    }).returning({ id: quizzes.id });
    await db.insert(questions).values(qs.map((q, i) => ({
      quizId: quiz.id, position: i, prompt: q.q, choices: q.choices, answerIndex: q.answer, explanation: q.explain,
      topic: topics.find((t) => t.id === q.topicId)?.title || "",
    })));
    const content: StoredContent = { worksheets: [], quiz: [], check: [], practiceQuizId: quiz.id };
    const [s] = await db.update(studySessions).set({ content, topicIds: topics.map((t) => t.id) }).where(and(eq(studySessions.id, session.id), isNull(studySessions.content))).returning();
    return s || (await db.select().from(studySessions).where(eq(studySessions.id, session.id)))[0];
  }

  let main: TestTopic[];
  if (session.kind === "learn" || (session.redoOf && session.topicIds.length)) main = topics.filter((t) => session.topicIds.includes(t.id));
  else main = weakest(learned.length ? learned : topics, session.kind === "review" ? 3 : 2);
  if (!main.length) main = topics.slice(0, 2);
  const earlier = weakest(learned.filter((t) => !main.some((m) => m.id === t.id)), 3);

  const kinds: ("match" | "fill" | "order" | "short")[] = [];
  const flip = parseInt(session.id.slice(-1), 16) % 2 === 0; // vary the worksheet from session to session
  if (session.kind === "learn") {
    kinds.push(flip ? "match" : "fill");
    if (main.some((t) => t.ordered)) kinds.push("order");
  } else if (session.kind === "mixed") {
    kinds.push(flip ? "fill" : "match");
    if (test.format !== "multiple_choice") kinds.push("short");
    if (main.some((t) => t.ordered) && kinds.length < 3) kinds.push("order");
  }
  const content = await writeSession({
    kind: session.kind, title: test.title, format: test.format, topics: await topicsForAI(test.id, main),
    earlier: await topicsForAI(test.id, earlier), worksheets: kinds,
    quizCount: session.kind === "review" ? 8 : session.kind === "mixed" ? 6 : 5, profile,
  });
  const [s] = await db.update(studySessions).set({ content, topicIds: main.map((t) => t.id) })
    .where(and(eq(studySessions.id, session.id), isNull(studySessions.content))).returning();
  return s || (await db.select().from(studySessions).where(eq(studySessions.id, session.id)))[0];
}

/** The next session she hasn't opened yet, so it can be written ahead of time. */
export async function nextUnwritten(testId: string) {
  const [s] = await db.select().from(studySessions)
    .where(and(eq(studySessions.testId, testId), eq(studySessions.status, "planned"), isNull(studySessions.content), isNull(studySessions.redoOf), gte(studySessions.day, todayET())))
    .orderBy(asc(studySessions.day), asc(studySessions.slot)).limit(1);
  return s || null;
}

// ---------- flashcards ----------

const INTERVALS = [0, 1, 2, 4, 7, 14];

/** Cards for a session: due ones first, then new cards from the session's topics. */
export async function cardsFor(session: StudySession, test: Test, limit = 18) {
  const today = todayET();
  const all = await db.select().from(flashcards).where(eq(flashcards.testId, test.id));
  // Extra practice reviews the session's own topics, the ones she misses most first, whatever their schedule.
  if (session.redoOf) {
    const mine = all.filter((c) => session.topicIds.includes(c.topicId))
      .sort((a, b) => b.misses - a.misses || a.box - b.box || Math.random() - 0.5).slice(0, 15);
    return mine.map((c) => ({ id: c.id, topicId: c.topicId, front: c.front, back: c.back, isNew: false }));
  }
  const due = all.filter((c) => c.due && c.due <= today).sort((a, b) => a.box - b.box || (a.due! < b.due! ? -1 : 1));
  const fresh = session.kind === "learn" ? all.filter((c) => !c.due && session.topicIds.includes(c.topicId)) : [];
  const out = [...due.slice(0, Math.max(6, limit - fresh.length)), ...fresh].slice(0, limit + 6);
  return out.map((c) => ({ id: c.id, topicId: c.topicId, front: c.front, back: c.back, isNew: !c.due }));
}

/** Records a flashcard answer. With reschedule off (extra practice) the card's spacing is left as it was. */
export async function markCard(test: Test, cardId: string, gotIt: boolean, reschedule = true) {
  const [c] = await db.select().from(flashcards).where(and(eq(flashcards.id, cardId), eq(flashcards.testId, test.id)));
  if (!c || !reschedule) return c || null;
  const today = todayET();
  const box = gotIt ? Math.min(INTERVALS.length - 1, c.box + 1) : 1;
  // Never schedule past the test: on the last days everything shy of mastered comes back.
  let due = addDays(today, gotIt ? INTERVALS[box] : 1);
  const lastDay = addDays(test.testDate, -1);
  if (due > lastDay && box < INTERVALS.length - 1) due = lastDay > today ? lastDay : addDays(today, 1);
  await db.update(flashcards).set({ box, due, reviews: c.reviews + 1, misses: c.misses + (gotIt ? 0 : 1) }).where(eq(flashcards.id, c.id));
  return c;
}
