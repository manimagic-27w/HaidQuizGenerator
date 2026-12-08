import { NextResponse } from "next/server";
import { db, notifyPrefs } from "@/db";
import { apiParent } from "@/lib/auth";

/** Save a parent's email choices. */
export async function PATCH(req: Request) {
  const viewer = await apiParent();
  if (!viewer) return NextResponse.json({ error: "Only parents get these emails." }, { status: 403 });
  const b = await req.json().catch(() => ({}));
  const set: { alerts?: boolean; digest?: boolean } = {};
  if (typeof b.alerts === "boolean") set.alerts = b.alerts;
  if (typeof b.digest === "boolean") set.digest = b.digest;
  await db.insert(notifyPrefs).values({ userId: viewer.id, ...set, updatedAt: new Date() })
    .onConflictDoUpdate({ target: notifyPrefs.userId, set: { ...set, updatedAt: new Date() } });
  return NextResponse.json({ ok: true });
}
