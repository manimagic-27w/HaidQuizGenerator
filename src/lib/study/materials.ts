import type Anthropic from "@anthropic-ai/sdk";
import JSZip from "jszip";
import { DriveError, fetchDriveFile } from "@/lib/drive";

/** Turns stored materials (uploads and Drive files) into what Claude reads. */

export const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
export const UPLOAD_TYPES = ["application/pdf", PPTX, ...IMAGE_TYPES];
export const MAX_UPLOAD = 4_300_000; // per request on Vercel
const MAX_TOTAL = 22_000_000;

const decode = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** Text of every slide (and its speaker notes) in a PowerPoint file. */
export async function pptxText(buf: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buf);
  const num = (p: string) => Number(/(\d+)\.xml$/.exec(p)?.[1] || 0);
  const slides = Object.keys(zip.files).filter((p) => /^ppt\/slides\/slide\d+\.xml$/.test(p)).sort((a, b) => num(a) - num(b));
  const out: string[] = [];
  for (const p of slides) {
    const xml = await zip.file(p)!.async("string");
    const paras = xml.split(/<\/a:p>/).map((para) => [...para.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => decode(m[1])).join("")).filter((t) => t.trim());
    const notesFile = zip.file(`ppt/notesSlides/notesSlide${num(p)}.xml`);
    let notes = "";
    if (notesFile) {
      const nx = await notesFile.async("string");
      notes = nx.split(/<\/a:p>/).map((para) => [...para.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => decode(m[1])).join("")).filter((t) => t.trim() && !/^\d+$/.test(t.trim())).join(" ");
    }
    out.push(`Slide ${num(p)}:\n${paras.join("\n")}${notes ? `\nSpeaker notes: ${notes}` : ""}`);
  }
  return out.join("\n\n").slice(0, 200_000);
}

export type Material = { name: string; source: "upload" | "drive"; mediaType: string; data: string; driveId: string | null; resourceKey: string | null };

/** Content blocks for Claude, one or two per material, each labeled with its file name. */
export async function materialBlocks(list: Material[]): Promise<Anthropic.ContentBlockParam[]> {
  const blocks: Anthropic.ContentBlockParam[] = [];
  let total = 0;
  for (const m of list) {
    let mediaType = m.mediaType, base64 = m.data;
    if (m.source === "drive" && m.driveId) {
      try {
        const f = await fetchDriveFile({ id: m.driveId, resourceKey: m.resourceKey || undefined });
        mediaType = f.mediaType; base64 = f.base64;
      } catch (e) {
        if (e instanceof DriveError) throw new DriveError(`${m.name}: ${e.message}`);
        throw e;
      }
    }
    if (!base64) continue;
    total += Math.ceil(base64.length * 0.75);
    if (total > MAX_TOTAL) throw new DriveError("The materials are too large together (over about 22 MB). Remove some, or split big PDFs.");
    blocks.push({ type: "text", text: `File: ${m.name}` });
    if (mediaType === "application/pdf") blocks.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: base64 } });
    else if (IMAGE_TYPES.includes(mediaType)) blocks.push({ type: "image", source: { type: "base64", media_type: mediaType as "image/jpeg", data: base64 } });
    else if (mediaType === PPTX) blocks.push({ type: "text", text: await pptxText(Buffer.from(base64, "base64")) });
    else if (mediaType === "text/plain") blocks.push({ type: "text", text: Buffer.from(base64, "base64").toString("utf8").slice(0, 200_000) });
  }
  if (!blocks.length) throw new DriveError("Add at least one file before building the topic map.");
  return blocks;
}
