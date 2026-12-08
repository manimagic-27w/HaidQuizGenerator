import { NextResponse } from "next/server";
import { asc, eq, inArray } from "drizzle-orm";
import { db, tests, testMaterials, testTopics, flashcards } from "@/db";
import { apiMember } from "@/lib/auth";
import { replan, testFor } from "@/lib/study/core";
import { buildTopicMap } from "@/lib/study/ai";
import { materialBlocks } from "@/lib/study/materials";
import { limitReached, recordGeneration } from "@/lib/usage";
import { apiErrorMessage, StudyGuideError } from "@/lib/generate";
import { DriveError } from "@/lib/drive";

export const runtime = "nodejs";
export const maxDuration = 300;
type Ctx = { params: Promise<{ id: string }> };

/**
 * Claude reads all the materials once and builds the topic map and flashcards.
 * Run again after adding materials: topics with the same name are updated in place, so her progress stays.
 */
export async function POST(_req: Request, { params }: Ctx) {
  const viewer = await apiMember();
  if (!viewer) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const got = await testFor(viewer, (await params).id);
  if (!got) return NextResponse.json({ error: "Test not found." }, { status: 404 });
  const { test } = got;
  if (!process.env.ANTHROPIC_API_KEY) return NextResponse.json({ error: "ANTHROPIC_API_KEY isn't set in the Vercel environment variables." }, { status: 500 });
  const blocked = await limitReached(viewer.familyId);
  if (blocked) return NextResponse.json({ error: blocked }, { status: 429 });

  const mats = await db.select().from(testMaterials).where(eq(testMaterials.testId, test.id)).orderBy(asc(testMaterials.createdAt));
  if (!mats.length) return NextResponse.json({ error: "Add your notes, study guide or slides first." }, { status: 400 });

  try {
    const blocks = await materialBlocks(mats.map((m) => ({ ...m, mediaType: m.source === "drive" ? "" : m.mediaType })));
    const map = await buildTopicMap(blocks, { title: test.title, subject: test.subject, format: test.format });
    const existing = await db.select().from(testTopics).where(eq(testTopics.testId, test.id)).orderBy(asc(testTopics.position));
    const key = (s: string) => s.trim().toLowerCase();
    let pos = existing.length;
    for (const [i, t] of map.topics.entries()) {
      const same = existing.find((e) => key(e.title) === key(t.title));
      let topicId: string;
      if (same) {
        await db.update(testTopics).set({ summary: t.summary, keyPoints: [...new Set([...same.keyPoints, ...t.keyPoints])].slice(0, 80), weight: t.weight, ordered: t.ordered || same.ordered })
          .where(eq(testTopics.id, same.id));
        topicId = same.id;
      } else {
        const [row] = await db.insert(testTopics).values({
          testId: test.id, position: existing.length ? pos++ : i, title: t.title, summary: t.summary, weight: t.weight, keyPoints: t.keyPoints, ordered: t.ordered,
        }).returning({ id: testTopics.id });
        topicId = row.id;
      }
      const have = same ? await db.select({ front: flashcards.front }).from(flashcards).where(eq(flashcards.topicId, topicId)) : [];
      const cards = t.cards.filter((c) => !have.some((h) => key(h.front) === key(c.front)));
      if (cards.length) await db.insert(flashcards).values(cards.map((c) => ({ testId: test.id, topicId, front: c.front, back: c.back })));
    }
    await db.update(testMaterials).set({ mappedAt: new Date() }).where(inArray(testMaterials.id, mats.map((m) => m.id)));
    const [updated] = await db.update(tests).set({
      status: test.status === "mapping" ? "review" : test.status, mapError: "", subject: test.subject || map.subject, updatedAt: new Date(),
    }).where(eq(tests.id, test.id)).returning();
    await recordGeneration(viewer.familyId, viewer.id, "plan");
    if (updated.status === "active") await replan(updated);
    return NextResponse.json({ ok: true, topics: map.topics.length });
  } catch (e) {
    const msg = e instanceof StudyGuideError || e instanceof DriveError ? e.message : apiErrorMessage(e);
    if (!(e instanceof StudyGuideError || e instanceof DriveError)) console.error("topic map failed", e);
    await db.update(tests).set({ mapError: msg.slice(0, 500) }).where(eq(tests.id, test.id));
    return NextResponse.json({ error: msg }, { status: e instanceof StudyGuideError || e instanceof DriveError ? 422 : 502 });
  }
}
