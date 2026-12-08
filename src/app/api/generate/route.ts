import { NextResponse } from "next/server";
import { apiParent } from "@/lib/auth";
import { limitReached, recordGeneration } from "@/lib/usage";
import { apiErrorMessage, generateQuiz, StudyGuideError, type StudyFile } from "@/lib/generate";
import { PPTX, pptxText } from "@/lib/study/materials";
import { DriveError, fetchDriveFile, isDriveId, MAX_DRIVE_FILES, type DriveRef } from "@/lib/drive";

export const runtime = "nodejs";
export const maxDuration = 300; // reading a multi-page guide and writing 20 questions can take a minute or two

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const MAX_BYTES = 4_300_000; // Vercel caps request bodies at 4.5 MB
const MAX_TOTAL = 22_000_000; // uploads plus Drive files; Claude takes about 32 MB per request once encoded

export async function POST(req: Request) {
  const viewer = await apiParent();
  if (!viewer) return NextResponse.json({ error: "Only a parent can make quizzes." }, { status: 403 });
  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json({ error: "ANTHROPIC_API_KEY isn't set in the Vercel environment variables." }, { status: 500 });
  }

  const blocked = await limitReached(viewer.familyId);
  if (blocked) return NextResponse.json({ error: blocked }, { status: 429 });

  const form = await req.formData();
  const focus = String(form.get("focus") || "").slice(0, 400);
  const uploads = form.getAll("files").filter((f): f is File => f instanceof File);
  let drive: DriveRef[] = [];
  try { drive = JSON.parse(String(form.get("drive") || "[]")); } catch { /* ignore */ }
  drive = (Array.isArray(drive) ? drive : []).filter((r) => r && isDriveId(r.id))
    .map((r) => ({ id: r.id, resourceKey: typeof r.resourceKey === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(r.resourceKey) ? r.resourceKey : undefined }));
  if (drive.length > MAX_DRIVE_FILES) return NextResponse.json({ error: `Use at most ${MAX_DRIVE_FILES} Google Drive files at a time.` }, { status: 400 });
  if (!uploads.length && !drive.length) return NextResponse.json({ error: "Add at least one photo, PDF or Google Drive link." }, { status: 400 });

  let total = 0;
  const files: StudyFile[] = [];
  for (const f of uploads) {
    const isPptx = f.type === PPTX || /\.pptx$/i.test(f.name);
    const type = f.type === "application/pdf" || IMAGE_TYPES.includes(f.type) ? f.type : isPptx ? PPTX : null;
    if (!type) return NextResponse.json({ error: `${f.name} isn't a photo, PDF or PowerPoint.` }, { status: 400 });
    total += f.size;
    if (total > MAX_BYTES) {
      return NextResponse.json({ error: "The files are too large together. Use fewer pages or a smaller PDF (under about 4 MB)." }, { status: 413 });
    }
    const buf = Buffer.from(await f.arrayBuffer());
    if (type === PPTX) {
      const text = await pptxText(buf).catch(() => "");
      if (!text.trim()) return NextResponse.json({ error: `${f.name} couldn't be read. Save it as a PDF and try again.` }, { status: 400 });
      files.push({ mediaType: "text/plain", base64: Buffer.from(`Slides from ${f.name}:\n${text}`).toString("base64") });
    } else files.push({ mediaType: type, base64: buf.toString("base64") });
  }

  if (drive.length) {
    try {
      for (const f of await Promise.all(drive.map(fetchDriveFile))) {
        total += f.bytes;
        if (total > MAX_TOTAL) {
          return NextResponse.json({ error: "The files are too large together (over about 22 MB). Use fewer files or pages." }, { status: 413 });
        }
        if (f.mediaType === PPTX) {
          const text = await pptxText(Buffer.from(f.base64, "base64")).catch(() => "");
          files.push({ mediaType: "text/plain", base64: Buffer.from(`Slides from ${f.name}:\n${text}`).toString("base64") });
        } else files.push({ mediaType: f.mediaType, base64: f.base64 });
      }
    } catch (e) {
      if (e instanceof DriveError) return NextResponse.json({ error: e.message }, { status: 400 });
      throw e;
    }
  }

  try {
    const draft = await generateQuiz(files, focus);
    await recordGeneration(viewer.familyId, viewer.id, "quiz");
    return NextResponse.json({ draft });
  } catch (e) {
    if (e instanceof StudyGuideError) return NextResponse.json({ error: e.message }, { status: 422 });
    console.error("generate failed", e);
    return NextResponse.json({ error: apiErrorMessage(e) }, { status: 502 });
  }
}
