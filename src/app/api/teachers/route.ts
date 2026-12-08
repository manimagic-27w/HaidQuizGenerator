import { NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { db, classes, teacherProfiles, teacherSamples } from "@/db";
import { apiMember } from "@/lib/auth";
import { canEditSchedule } from "@/lib/classes";
import { normTeacher } from "@/lib/study/core";
import { updateTeacherProfile, type ProfileSummary } from "@/lib/study/ai";
import { materialBlocks, MAX_UPLOAD, PPTX, UPLOAD_TYPES, type Material } from "@/lib/study/materials";
import { DriveError, listDriveLink } from "@/lib/drive";
import { limitReached, recordGeneration } from "@/lib/usage";
import { apiErrorMessage, StudyGuideError } from "@/lib/generate";

export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Add a past test (with the answer key, or graded and returned) for a class's teacher.
 * Claude updates that teacher's style profile; the test itself isn't kept.
 */
export async function POST(req: Request) {
  const viewer = await apiMember();
  if (!viewer) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const isJson = (req.headers.get("content-type") || "").includes("application/json");
  const form = isJson ? null : await req.formData().catch(() => null);
  const body = isJson ? await req.json().catch(() => ({})) : null;
  const get = (k: string) => (isJson ? body?.[k] : form?.get(k));
  const classId = String(get("classId") || "");
  const graded = String(get("graded") || "") === "true" || get("graded") === true;
  if (!/^[0-9a-f-]{36}$/i.test(classId)) return NextResponse.json({ error: "Which class?" }, { status: 400 });
  const [cls] = await db.select().from(classes).where(and(eq(classes.id, classId), eq(classes.ownerFamilyId, viewer.familyId)));
  if (!cls || !(await canEditSchedule(viewer, cls.studentId))) return NextResponse.json({ error: "Class not found." }, { status: 404 });
  const teacher = normTeacher(cls.teacher);
  if (!teacher) return NextResponse.json({ error: "Add the teacher's name to this class first." }, { status: 400 });
  if (!process.env.ANTHROPIC_API_KEY) return NextResponse.json({ error: "ANTHROPIC_API_KEY isn't set in the Vercel environment variables." }, { status: 500 });
  const blocked = await limitReached(viewer.familyId);
  if (blocked) return NextResponse.json({ error: blocked }, { status: 429 });

  let mats: Material[] = [];
  let name = "";
  try {
    if (isJson) {
      const found = await listDriveLink(String(body?.url || "").slice(0, 2000));
      mats = found.files.slice(0, 5).map((f) => ({ name: f.name, source: "drive" as const, mediaType: "", data: "", driveId: f.id, resourceKey: f.resourceKey ?? null }));
      name = found.files.length === 1 ? found.files[0].name : `${Math.min(5, found.files.length)} files from Drive`;
    } else {
      const f = form?.get("file");
      if (!(f instanceof File)) return NextResponse.json({ error: "Choose a file." }, { status: 400 });
      const type = /\.pptx$/i.test(f.name) ? PPTX : f.type;
      if (!UPLOAD_TYPES.includes(type)) return NextResponse.json({ error: "Use a photo, PDF or PowerPoint." }, { status: 400 });
      if (f.size > MAX_UPLOAD) return NextResponse.json({ error: "That file is over 4 MB. Put it in Google Drive and paste the link." }, { status: 413 });
      mats = [{ name: f.name, source: "upload", mediaType: type, data: Buffer.from(await f.arrayBuffer()).toString("base64"), driveId: null, resourceKey: null }];
      name = f.name;
    }
    const [existing] = await db.select().from(teacherProfiles).where(and(eq(teacherProfiles.ownerFamilyId, viewer.familyId), eq(teacherProfiles.teacher, teacher)));
    const { profile, questionCount } = await updateTeacherProfile(await materialBlocks(mats), {
      teacher: cls.teacher, previous: (existing?.profile as ProfileSummary) || null, graded,
    });
    const [p] = await db.insert(teacherProfiles).values({ ownerFamilyId: viewer.familyId, teacher, profile, sampleCount: 1 })
      .onConflictDoUpdate({ target: [teacherProfiles.ownerFamilyId, teacherProfiles.teacher], set: { profile, sampleCount: sql`${teacherProfiles.sampleCount} + 1`, updatedAt: new Date() } })
      .returning({ id: teacherProfiles.id });
    await db.insert(teacherSamples).values({ profileId: p.id, studentId: cls.studentId, name: name.slice(0, 200), graded, extracted: { questionCount } });
    await recordGeneration(viewer.familyId, viewer.id, "teacher");
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof StudyGuideError || e instanceof DriveError) return NextResponse.json({ error: e.message }, { status: 422 });
    console.error("teacher profile failed", e);
    return NextResponse.json({ error: apiErrorMessage(e) }, { status: 502 });
  }
}
