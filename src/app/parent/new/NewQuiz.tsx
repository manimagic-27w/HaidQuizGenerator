"use client";

import { useEffect, useRef, useState } from "react";
import type { Draft } from "@/lib/generate";
import type { Student } from "@/lib/auth";
import DraftReview from "@/components/DraftReview";
import { prepare } from "@/lib/imagePrep";

type DriveKind = "pdf" | "image" | "doc" | "slides" | "pptx";
type DriveFile = { id: string; resourceKey?: string; name: string; kind: DriveKind };
type Picked = { file: File; preview: string | null };
const DRIVE_LABEL: Record<DriveKind, string> = { pdf: "PDF", image: "Photo", doc: "Doc", slides: "Slides", pptx: "PowerPoint" };
export default function NewQuiz({ students }: { students: Student[] }) {
  const [picked, setPicked] = useState<Picked[]>([]);
  const [focus, setFocus] = useState("");
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [over, setOver] = useState(false);
  const [drive, setDrive] = useState<DriveFile[]>([]);
  const [link, setLink] = useState("");
  const [looking, setLooking] = useState(false);
  const [driveNote, setDriveNote] = useState("");
  const ctl = useRef<AbortController | null>(null);

  useEffect(() => () => picked.forEach((p) => p.preview && URL.revokeObjectURL(p.preview)), [picked]);
  useEffect(() => {
    if (!busy) return;
    const t0 = Date.now();
    const id = setInterval(() => setElapsed(Date.now() - t0), 1000);
    return () => clearInterval(id);
  }, [busy]);

  function addFiles(list: FileList | null) {
    if (!list) return;
    const ok = [...list].filter((f) => f.type.startsWith("image/") || f.type === "application/pdf" || /\.pptx$/i.test(f.name));
    setError(ok.length < list.length ? "Some files were skipped. Use photos (JPG or PNG), PDFs or PowerPoint (.pptx) files." : "");
    setPicked((p) => [...p, ...ok.map((file) => ({ file, preview: file.type.startsWith("image/") ? URL.createObjectURL(file) : null }))]);
  }

  async function addLink() {
    const url = link.trim();
    if (!url || looking) return;
    setLooking(true); setError(""); setDriveNote("");
    try {
      const res = await fetch("/api/drive", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url }) });
      const data = await res.json().catch(() => ({ error: "The server didn't answer. Try again." }));
      if (!res.ok) throw new Error(data.error);
      const found = data.files as DriveFile[];
      const fresh = found.filter((f) => !drive.some((d) => d.id === f.id));
      setDrive((d) => [...d, ...fresh].slice(0, 20));
      setLink("");
      const notes = [];
      if (found.length > 1) notes.push(`Added ${fresh.length} file${fresh.length === 1 ? "" : "s"} from the folder.`);
      if (data.skipped) notes.push(`${data.skipped} other item${data.skipped === 1 ? " was" : "s were"} skipped (only PDFs, photos, Google Docs and Slides are used).`);
      if (data.more) notes.push("Only the first 20 files were added.");
      setDriveNote(notes.join(" "));
    } catch (e) {
      setError((e as Error).message || "Couldn't read that link. Try again.");
    } finally {
      setLooking(false);
    }
  }

  async function generate() {
    setBusy(true); setError(""); setElapsed(0);
    ctl.current = new AbortController();
    try {
      const form = new FormData();
      for (const p of picked) form.append("files", await prepare(p.file));
      form.append("focus", focus);
      form.append("drive", JSON.stringify(drive.map(({ id, resourceKey }) => ({ id, resourceKey }))));
      const res = await fetch("/api/generate", { method: "POST", body: form, signal: ctl.current.signal });
      const data = await res.json().catch(() => ({ error: res.status === 413 ? "The files are too large. Use fewer pages or a smaller PDF." : "The server didn't answer. Try again." }));
      if (!res.ok) throw new Error(data.error);
      setDraft(data.draft);
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError((e as Error).message || "Something went wrong. Try again.");
    } finally {
      setBusy(false); ctl.current = null;
    }
  }

  if (draft) {
    return <DraftReview initial={draft} students={students} onDiscard={() => setDraft(null)}
      defaultAssignees={students.length === 1 ? [students[0].id] : []} />;
  }

  return (
    <section className="sheet stack">
      <label
        className={`drop ${over ? "over" : ""}`} htmlFor="files"
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); addFiles(e.dataTransfer.files); }}>
        <b>Choose photos, a PDF or a PowerPoint</b><br />
        <span className="small muted">or drop them here. Include every page of the guide.</span>
      </label>
      <div className="field">
        <label className="label" htmlFor="drive-link">Or paste a Google Drive link</label>
        <div className="row" style={{ gap: 8 }}>
          <input id="drive-link" style={{ flex: "1 1 260px" }} value={link} onChange={(e) => setLink(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addLink(); } }}
            placeholder="https://drive.google.com/… (a file or a folder)" disabled={busy} />
          <button className="btn" onClick={addLink} disabled={!link.trim() || looking || busy}>{looking ? "Checking…" : "Add"}</button>
        </div>
        <span className="small muted">PDFs, photos, PowerPoints, Google Docs and Slides. In Drive, set sharing to &quot;Anyone with the link&quot; first.</span>
        {driveNote && <span className="small muted">{driveNote}</span>}
      </div>
      <input id="files" type="file" accept="image/*,application/pdf,.pptx" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
      {(picked.length > 0 || drive.length > 0) && (
        <div className="files">
          {drive.map((d) => (
            <div className="file" key={d.id}>
              <span className="pill info">Drive · {DRIVE_LABEL[d.kind]}</span>
              <span>{d.name}</span>
              <button className="btn ghost sm" aria-label={`Remove ${d.name}`} disabled={busy}
                onClick={() => setDrive(drive.filter((x) => x.id !== d.id))}>×</button>
            </div>
          ))}
          {picked.map((p, i) => (
            <div className="file" key={i}>
              {p.preview ? <img src={p.preview} alt="" /> : <span className="pill info">{/\.pptx$/i.test(p.file.name) ? "PowerPoint" : "PDF"}</span>}
              <span>{p.file.name}</span>
              <button className="btn ghost sm" aria-label={`Remove ${p.file.name}`} disabled={busy}
                onClick={() => setPicked(picked.filter((_, j) => j !== i))}>×</button>
            </div>
          ))}
        </div>
      )}
      <div className="field">
        <label className="label" htmlFor="focus">Anything to focus on? (optional)</label>
        <input id="focus" value={focus} onChange={(e) => setFocus(e.target.value)} placeholder="e.g. vocabulary from section 4.2, skip the map questions" />
      </div>
      <div className="row">
        <button className="btn primary" disabled={(!picked.length && !drive.length) || busy} onClick={generate}>{busy ? "Writing questions…" : "Write 20 questions"}</button>
        {busy && <button className="btn" onClick={() => ctl.current?.abort()}>Stop</button>}
      </div>
      {busy && <p className="small muted">Reading the study guide and writing questions. This usually takes one to two minutes. <span className="mono">{Math.floor(elapsed / 1000)}s</span></p>}
      {error && <p className="err small">{error}</p>}
    </section>
  );
}
