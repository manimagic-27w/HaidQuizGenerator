import { NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { db, testMaterials } from "@/db";
import { apiMember } from "@/lib/auth";
import { testFor } from "@/lib/study/core";
import { DriveError, listDriveLink } from "@/lib/drive";
import { MAX_UPLOAD, PPTX, UPLOAD_TYPES } from "@/lib/study/materials";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

const MAX_FILES = 40;
const MAX_STORED = 40_000_000; // uploads kept per test

/** Add material: one uploaded file per request (photos, PDFs, PowerPoint), or a Google Drive link to a file or folder. */
export async function POST(req: Request, { params }: Ctx) {
  const viewer = await apiMember();
  if (!viewer) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const got = await testFor(viewer, (await params).id);
  if (!got) return NextResponse.json({ error: "Test not found." }, { status: 404 });
  const { test } = got;
  const [{ n, bytes }] = await db.select({ n: sql<number>`count(*)::int`, bytes: sql<number>`coalesce(sum(${testMaterials.bytes}),0)::int` })
    .from(testMaterials).where(eq(testMaterials.testId, test.id));
  if (n >= MAX_FILES) return NextResponse.json({ error: `A test can have up to ${MAX_FILES} files.` }, { status: 400 });

  if ((req.headers.get("content-type") || "").includes("application/json")) {
    const { url } = await req.json().catch(() => ({}));
    if (typeof url !== "string" || !url.trim()) return NextResponse.json({ error: "Paste a Google Drive link." }, { status: 400 });
    try {
      const found = await listDriveLink(url.slice(0, 2000));
      const have = await db.select({ driveId: testMaterials.driveId }).from(testMaterials).where(eq(testMaterials.testId, test.id));
      const fresh = found.files.filter((f) => !have.some((h) => h.driveId === f.id)).slice(0, MAX_FILES - n);
      if (fresh.length) {
        await db.insert(testMaterials).values(fresh.map((f) => ({
          testId: test.id, name: f.name, source: "drive" as const, driveId: f.id, resourceKey: f.resourceKey ?? null, mediaType: f.kind, addedBy: viewer.id,
        })));
      }
      return NextResponse.json({ added: fresh.length, skipped: found.skipped, more: found.more });
    } catch (e) {
      if (e instanceof DriveError) return NextResponse.json({ error: e.message }, { status: 400 });
      throw e;
    }
  }

  const form = await req.formData().catch(() => null);
  const f = form?.get("file");
  if (!(f instanceof File)) return NextResponse.json({ error: "Choose a file." }, { status: 400 });
  const type = /\.pptx$/i.test(f.name) ? PPTX : f.type;
  if (!UPLOAD_TYPES.includes(type)) return NextResponse.json({ error: `${f.name} isn't a photo, PDF or PowerPoint (.pptx). Save other files as PDF.` }, { status: 400 });
  if (f.size > MAX_UPLOAD) return NextResponse.json({ error: `${f.name} is over 4 MB. Put it in Google Drive and paste the link instead.` }, { status: 413 });
  if (bytes + f.size > MAX_STORED) return NextResponse.json({ error: "This test already has a lot of uploads. Use Google Drive links for the rest." }, { status: 413 });
  const data = Buffer.from(await f.arrayBuffer()).toString("base64");
  const [m] = await db.insert(testMaterials).values({
    testId: test.id, name: f.name.slice(0, 200), source: "upload", mediaType: type, data, bytes: f.size, addedBy: viewer.id,
  }).returning({ id: testMaterials.id });
  return NextResponse.json({ id: m.id });
}

/** Remove one material (only before or between topic-map builds; the topic map keeps what it already read). */
export async function DELETE(req: Request, { params }: Ctx) {
  const viewer = await apiMember();
  if (!viewer) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const got = await testFor(viewer, (await params).id);
  if (!got) return NextResponse.json({ error: "Test not found." }, { status: 404 });
  const mid = new URL(req.url).searchParams.get("material") || "";
  if (!/^[0-9a-f-]{36}$/i.test(mid)) return NextResponse.json({ error: "Which file?" }, { status: 400 });
  await db.delete(testMaterials).where(and(eq(testMaterials.id, mid), eq(testMaterials.testId, got.test.id)));
  return NextResponse.json({ ok: true });
}
