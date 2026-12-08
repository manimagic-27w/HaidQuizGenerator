import { NextResponse } from "next/server";
import { db, topicResults } from "@/db";
import { apiMember } from "@/lib/auth";
import { sessionFor, type StoredContent } from "@/lib/study/core";
import { gradeShort } from "@/lib/study/ai";
import { apiErrorMessage } from "@/lib/generate";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** Claude grades one short answer with feedback. The expected answer stays on the server. */
export async function POST(req: Request, { params }: Ctx) {
  const viewer = await apiMember();
  if (!viewer) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const got = await sessionFor(viewer, (await params).id);
  if (!got || got.asParent) return NextResponse.json({ error: "Session not found." }, { status: 404 });
  const b = await req.json().catch(() => ({}));
  const content = got.session.content as StoredContent | null;
  const ws = content?.worksheets?.[Number(b.worksheet)];
  if (!ws || ws.type !== "short") return NextResponse.json({ error: "That question isn't in this session." }, { status: 400 });
  const item = ws.items[Number(b.item)];
  if (!item) return NextResponse.json({ error: "That question isn't in this session." }, { status: 400 });
  const answer = String(b.answer || "").slice(0, 1500);
  try {
    const g = await gradeShort(item.prompt, item.expected, answer);
    await db.insert(topicResults).values({
      testId: got.test.id, sessionId: got.session.id, topicId: ws.topicId || null, source: "short",
      itemKey: `short:${got.session.id}:${b.worksheet}:${b.item}`, prompt: item.prompt, answer: item.expected, correct: g.points === 2, ms: Math.round(Number(b.ms) || 0),
    });
    return NextResponse.json({ ...g, expected: item.expected });
  } catch (e) {
    console.error("grading failed", e);
    return NextResponse.json({ error: apiErrorMessage(e) }, { status: 502 });
  }
}
