import { NextResponse } from "next/server";
import { apiParent } from "@/lib/auth";
import { DriveError, listDriveLink } from "@/lib/drive";

export const runtime = "nodejs";

/** Looks up a pasted Google Drive link: the file, or the usable files in a folder. Nothing is downloaded yet. */
export async function POST(req: Request) {
  const viewer = await apiParent();
  if (!viewer) return NextResponse.json({ error: "Only a parent can make quizzes." }, { status: 403 });
  const { url } = await req.json().catch(() => ({}));
  if (typeof url !== "string" || !url.trim()) return NextResponse.json({ error: "Paste a Google Drive link." }, { status: 400 });
  try {
    return NextResponse.json(await listDriveLink(url.slice(0, 2000)));
  } catch (e) {
    if (e instanceof DriveError) return NextResponse.json({ error: e.message }, { status: 400 });
    console.error("drive lookup failed", e);
    return NextResponse.json({ error: "Couldn't read that link. Try again." }, { status: 502 });
  }
}
