import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db, pushSubs } from "@/db";
import { apiMember } from "@/lib/auth";

/** Save this browser's notification subscription for study reminders. */
export async function POST(req: Request) {
  const viewer = await apiMember();
  if (!viewer) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const b = await req.json().catch(() => ({}));
  const endpoint = typeof b.endpoint === "string" ? b.endpoint : "";
  const p256dh = typeof b.keys?.p256dh === "string" ? b.keys.p256dh : "";
  const auth = typeof b.keys?.auth === "string" ? b.keys.auth : "";
  if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000 || !p256dh || !auth) return NextResponse.json({ error: "Bad subscription." }, { status: 400 });
  await db.insert(pushSubs).values({ userId: viewer.id, endpoint, p256dh, auth })
    .onConflictDoUpdate({ target: pushSubs.endpoint, set: { userId: viewer.id, p256dh, auth } });
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  const viewer = await apiMember();
  if (!viewer) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const { endpoint } = await req.json().catch(() => ({}));
  if (typeof endpoint === "string") await db.delete(pushSubs).where(and(eq(pushSubs.endpoint, endpoint), eq(pushSubs.userId, viewer.id)));
  return NextResponse.json({ ok: true });
}
