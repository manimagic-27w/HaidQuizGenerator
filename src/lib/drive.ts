import type { StudyFile } from "@/lib/generate";

/**
 * Reads study guides from Google Drive links shared as "Anyone with the link".
 * Uses a plain Google API key (GOOGLE_API_KEY), so no one signs in to Google.
 */

const API = "https://www.googleapis.com/drive/v3/files";
const FOLDER = "application/vnd.google-apps.folder";
const EXPORTABLE: Record<string, DriveKind> = {
  "application/vnd.google-apps.document": "doc",
  "application/vnd.google-apps.presentation": "slides",
};
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const MAX_PDF = 30_000_000; // Claude reads PDFs up to 32 MB
const MAX_IMAGE = 3_500_000; // an image Claude can take as is
export const MAX_DRIVE_FILES = 20;

export type DriveKind = "pdf" | "image" | "doc" | "slides" | "pptx";
const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
export type DriveRef = { id: string; resourceKey?: string };
export type DriveFile = DriveRef & { name: string; kind: DriveKind };
type Meta = { id: string; name: string; mimeType: string; size?: string; thumbnailLink?: string; resourceKey?: string };

export class DriveError extends Error {}

const ID = /^[A-Za-z0-9_-]{10,200}$/;
export const isDriveId = (s: unknown): s is string => typeof s === "string" && ID.test(s);

function key() {
  const k = process.env.GOOGLE_API_KEY;
  if (!k) throw new DriveError("Google Drive links aren't set up yet: GOOGLE_API_KEY is missing from the site's settings.");
  return k;
}

/** The file or folder id (and resource key, for older links) in a Drive, Docs or Slides link. */
export function parseDriveLink(raw: string): DriveRef | null {
  const s = raw.trim();
  if (ID.test(s) && s.length >= 25) return { id: s };
  let u: URL;
  try { u = new URL(s); } catch { return null; }
  if (!/(^|\.)google\.com$/.test(u.hostname)) return null;
  const m = /\/(?:file|document|presentation|spreadsheets|drawings)\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]+)/.exec(u.pathname)
    || /\/folders\/([A-Za-z0-9_-]+)/.exec(u.pathname);
  const id = m?.[1] || u.searchParams.get("id") || "";
  if (!ID.test(id)) return null;
  const rk = u.searchParams.get("resourcekey") || undefined;
  return { id, resourceKey: rk && /^[A-Za-z0-9_-]+$/.test(rk) ? rk : undefined };
}

function headers(refs: DriveRef[]): HeadersInit {
  const keys = refs.filter((r) => r.resourceKey).map((r) => `${r.id}/${r.resourceKey}`);
  return keys.length ? { "X-Goog-Drive-Resource-Keys": keys.join(",") } : {};
}

async function get(url: string, refs: DriveRef[]): Promise<Response> {
  try {
    return await fetch(url, { headers: headers(refs), signal: AbortSignal.timeout(45_000), cache: "no-store" });
  } catch {
    throw new DriveError("Google Drive didn't answer. Try again in a minute.");
  }
}

function notShared(name?: string) {
  return new DriveError(`${name ? `"${name}"` : "That file or folder"} isn't open to Quiz Desk. In Google Drive, choose Share › General access › "Anyone with the link", then paste the link again.`);
}

async function meta(ref: DriveRef): Promise<Meta> {
  const res = await get(`${API}/${ref.id}?fields=id,name,mimeType,size,thumbnailLink,resourceKey&supportsAllDrives=true&key=${key()}`, [ref]);
  if (res.status === 404 || res.status === 403) throw notShared();
  if (!res.ok) throw new DriveError("Google Drive couldn't read that link. Check it and try again.");
  return res.json();
}

function kindOf(mime: string): DriveKind | null {
  if (mime === "application/pdf") return "pdf";
  if (mime.startsWith("image/")) return "image";
  if (mime === PPTX) return "pptx";
  return EXPORTABLE[mime] ?? null;
}

/** The study files a pasted link points at: the file itself, or the usable files directly inside a folder. */
export async function listDriveLink(raw: string): Promise<{ files: DriveFile[]; skipped: number; more: boolean }> {
  const ref = parseDriveLink(raw);
  if (!ref) throw new DriveError("That doesn't look like a Google Drive, Docs or Slides link.");
  const m = await meta(ref);
  if (m.mimeType !== FOLDER) {
    const kind = kindOf(m.mimeType);
    if (!kind) throw new DriveError(`"${m.name}" isn't a PDF, photo, PowerPoint, Google Doc or Google Slides file. Word files work once opened in Google Docs (File › Save as Google Docs).`);
    return { files: [{ id: m.id, name: m.name, kind, resourceKey: m.resourceKey || ref.resourceKey }], skipped: 0, more: false };
  }
  const q = encodeURIComponent(`'${m.id}' in parents and trashed = false`);
  const res = await get(`${API}?q=${q}&fields=files(id,name,mimeType,resourceKey)&orderBy=name_natural&pageSize=200&supportsAllDrives=true&includeItemsFromAllDrives=true&key=${key()}`, [ref]);
  if (!res.ok) throw notShared(m.name);
  const all = ((await res.json()).files ?? []) as Meta[];
  const usable = all.flatMap((f) => { const kind = kindOf(f.mimeType); return kind ? [{ id: f.id, name: f.name, kind, resourceKey: f.resourceKey }] : []; });
  if (!usable.length) throw new DriveError(`The folder "${m.name}" has no PDFs, photos, PowerPoints, Google Docs or Slides in it${all.length ? " (subfolders aren't opened)" : ""}.`);
  return { files: usable.slice(0, MAX_DRIVE_FILES), skipped: all.length - usable.length, more: usable.length > MAX_DRIVE_FILES };
}

/** Downloads one Drive file for Claude: PDFs as is, Docs and Slides as PDF, photos resized by Google to a readable JPEG. */
export async function fetchDriveFile(ref: DriveRef): Promise<StudyFile & { bytes: number; name: string }> {
  const m = await meta(ref);
  const kind = kindOf(m.mimeType);
  if (!kind) throw new DriveError(`"${m.name}" isn't a PDF, photo, PowerPoint, Google Doc or Google Slides file.`);
  const refs = [{ id: m.id, resourceKey: m.resourceKey || ref.resourceKey }];
  const size = Number(m.size || 0);

  let res: Response | null = null;
  let mediaType = "application/pdf";
  if (kind === "pdf" || kind === "pptx") {
    if (kind === "pptx") mediaType = PPTX;
    if (size > MAX_PDF) throw new DriveError(`"${m.name}" is too large (over 30 MB). Split it into smaller PDFs.`);
    res = await get(`${API}/${m.id}?alt=media&supportsAllDrives=true&key=${key()}`, refs);
  } else if (kind === "doc" || kind === "slides") {
    res = await get(`${API}/${m.id}/export?mimeType=application/pdf&key=${key()}`, refs);
  } else {
    // Google's thumbnail service returns any photo (even an iPhone HEIC) as a JPEG of the size asked for.
    if (m.thumbnailLink) {
      const t = await get(m.thumbnailLink.replace(/=s\d+$/, "") + "=s1800", []).catch(() => null);
      const type = t?.headers.get("content-type")?.split(";")[0] || "";
      if (t?.ok && IMAGE_TYPES.includes(type)) { res = t; mediaType = type; }
    }
    if (!res) {
      if (!IMAGE_TYPES.includes(m.mimeType) || size > MAX_IMAGE) throw new DriveError(`"${m.name}" couldn't be read as a photo. Try a JPG or PNG under 3 MB.`);
      res = await get(`${API}/${m.id}?alt=media&supportsAllDrives=true&key=${key()}`, refs);
      mediaType = m.mimeType;
    }
  }
  if (res.status === 404 || res.status === 403) throw notShared(m.name);
  if (!res.ok) throw new DriveError(`Google Drive wouldn't send "${m.name}". Try again, or download it and add it as a file.`);
  const buf = Buffer.from(await res.arrayBuffer());
  return { mediaType, base64: buf.toString("base64"), bytes: buf.length, name: m.name };
}
