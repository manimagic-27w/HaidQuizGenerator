import { NextResponse, after } from "next/server";
import { eq } from "drizzle-orm";
import { db, studySessions } from "@/db";
import { apiMember } from "@/lib/auth";
import { cardsFor, ensureContent, nextUnwritten, sessionFor, type StoredContent } from "@/lib/study/core";
import { recordResults, resultsSchema } from "@/lib/study/results";
import { apiErrorMessage, StudyGuideError } from "@/lib/generate";
import { todayET } from "@/lib/study/dates";

export const runtime = "nodejs";
export const maxDuration = 300;
type Ctx = { params: Promise<{ id: string }> };

/** Open a session: writes its exercises the first time (Claude), then returns them with the flashcards due. */
export async function POST(_req: Request, { params }: Ctx) {
  const viewer = await apiMember();
  if (!viewer) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const got = await sessionFor(viewer, (await params).id);
  if (!got) return NextResponse.json({ error: "Session not found." }, { status: 404 });
  const { test, asParent } = got;
  let { session } = got;
  if (asParent) return NextResponse.json({ error: "Only she can do her sessions. You can see her results on the test page." }, { status: 403 });
  if (test.status !== "active") return NextResponse.json({ error: test.status === "paused" ? "This plan is paused." : "This plan isn't running." }, { status: 409 });
  if (session.status === "missed") return NextResponse.json({ error: "This session's work moved to a later day." }, { status: 409 });
  if (session.day > todayET()) return NextResponse.json({ error: "This session is for a later day." }, { status: 409 });
  try {
    session = await ensureContent(session, test);
  } catch (e) {
    if (e instanceof StudyGuideError) return NextResponse.json({ error: e.message }, { status: 422 });
    console.error("session content failed", e);
    return NextResponse.json({ error: apiErrorMessage(e) }, { status: 502 });
  }
  if (session.status === "planned") {
    await db.update(studySessions).set({ startedAt: session.startedAt ?? new Date(), pieces: session.pieces + 1 }).where(eq(studySessions.id, session.id));
  }
  // Write the next session while she works on this one.
  after(async () => {
    const n = await nextUnwritten(test.id);
    if (n && n.id !== session.id && n.kind !== "practice") await ensureContent(n, test).catch((e) => console.error("prewrite failed", e));
  });
  const stored = session.content as StoredContent;
  // Short-answer model answers stay on the server until she submits.
  const content = { ...stored, worksheets: stored.worksheets.map((w) => (w.type === "short" ? { ...w, items: w.items.map((i) => ({ prompt: i.prompt, expected: "" })) } : w)) };
  return NextResponse.json({ content, cards: stored.practiceQuizId ? [] : await cardsFor(session, test) });
}

/** Save results from one part of the session (flashcards, a worksheet, the quiz). */
export async function PATCH(req: Request, { params }: Ctx) {
  const viewer = await apiMember();
  if (!viewer) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const got = await sessionFor(viewer, (await params).id);
  if (!got || got.asParent) return NextResponse.json({ error: "Session not found." }, { status: 404 });
  const parsed = resultsSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Bad results." }, { status: 400 });
  const n = await recordResults(got.test, got.session.id, parsed.data, !!got.session.redoOf);
  return NextResponse.json({ ok: true, saved: n });
}
