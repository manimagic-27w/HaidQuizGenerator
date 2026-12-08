"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { prepare } from "@/lib/imagePrep";

type Mat = { id: string; name: string; source: "upload" | "drive"; kind: string; mapped: boolean };
const LABEL: Record<string, string> = { pdf: "PDF", image: "Photo", doc: "Doc", slides: "Slides", pptx: "PowerPoint" };
const kindOf = (m: Mat) => (m.source === "drive" ? LABEL[m.kind] || "Drive" : m.kind.includes("pdf") ? "PDF" : m.kind.includes("presentation") ? "PowerPoint" : "Photo");

/** Add notes, study guides and slides (uploads or Drive links), then have Claude build or update the topic map. */
export default function Materials({ testId, materials, hasMap, canBuild }: { testId: string; materials: Mat[]; hasMap: boolean; canBuild: boolean }) {
  const router = useRouter();
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [over, setOver] = useState(false);
  const t0 = useRef(0);
  const pending = materials.filter((m) => !m.mapped).length;

  useEffect(() => {
    if (busy !== "map") return;
    t0.current = Date.now();
    const id = setInterval(() => setElapsed(Date.now() - t0.current), 1000);
    return () => clearInterval(id);
  }, [busy]);

  async function upload(list: FileList | null) {
    if (!list?.length) return;
    setBusy("upload"); setErr(""); setMsg("");
    const skipped: string[] = [];
    for (const f of [...list]) {
      const okType = f.type.startsWith("image/") || f.type === "application/pdf" || /\.pptx$/i.test(f.name);
      if (!okType) { skipped.push(`${f.name} (not a photo, PDF or .pptx)`); continue; }
      const file = await prepare(f);
      const form = new FormData();
      form.append("file", file, file.name);
      const res = await fetch(`/api/tests/${testId}/materials`, { method: "POST", body: form });
      if (!res.ok) {
        const d = await res.json().catch(() => ({ error: res.status === 413 ? `${f.name} is too large. Use a Google Drive link.` : "Upload failed." }));
        skipped.push(d.error || f.name);
      }
    }
    if (skipped.length) setErr(skipped.join(" "));
    setBusy(null); router.refresh();
  }

  async function addLink() {
    if (!link.trim()) return;
    setBusy("link"); setErr(""); setMsg("");
    const res = await fetch(`/api/tests/${testId}/materials`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: link }) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) setErr(d.error || "Couldn't read that link.");
    else {
      setLink("");
      setMsg([d.added ? `Added ${d.added} file${d.added === 1 ? "" : "s"}.` : "Those files are already here.",
        d.skipped ? `${d.skipped} other item${d.skipped === 1 ? " was" : "s were"} skipped.` : "", d.more ? "Only the first files were added." : ""].filter(Boolean).join(" "));
    }
    setBusy(null); router.refresh();
  }

  async function remove(id: string) {
    setBusy(id);
    await fetch(`/api/tests/${testId}/materials?material=${id}`, { method: "DELETE" });
    setBusy(null); router.refresh();
  }

  async function build() {
    setBusy("map"); setErr(""); setMsg(""); setElapsed(0);
    const res = await fetch(`/api/tests/${testId}/map`, { method: "POST" });
    const d = await res.json().catch(() => ({ error: "The server didn't answer. Try again." }));
    if (!res.ok) setErr(d.error);
    setBusy(null); router.refresh();
  }

  return (
    <section className="sheet stack">
      <div className="spread"><h2>Materials</h2><span className="small muted">{materials.length} file{materials.length === 1 ? "" : "s"}</span></div>
      {materials.length > 0 && (
        <div className="files">
          {materials.map((m) => (
            <div className="file" key={m.id}>
              <span className="pill info">{m.source === "drive" ? "Drive · " : ""}{kindOf(m)}</span>
              <span>{m.name}</span>
              {!m.mapped && hasMap && <span className="pill warn">New</span>}
              <button className="btn ghost sm" aria-label={`Remove ${m.name}`} disabled={!!busy} onClick={() => remove(m.id)}>×</button>
            </div>
          ))}
        </div>
      )}
      <label className={`drop ${over ? "over" : ""}`} htmlFor="mat-files"
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); upload(e.dataTransfer.files); }}>
        <b>{busy === "upload" ? "Uploading…" : "Add photos of notes, study guides, PDFs or PowerPoints"}</b><br />
        <span className="small muted">or drop them here. Up to 4 MB each; use a Drive link for bigger files.</span>
      </label>
      <input id="mat-files" type="file" accept="image/*,application/pdf,.pptx" multiple hidden disabled={!!busy}
        onChange={(e) => { upload(e.target.files); e.target.value = ""; }} />
      <div className="field">
        <label className="label" htmlFor="mat-link">Or paste a Google Drive link (a file or a folder)</label>
        <div className="row" style={{ gap: 8 }}>
          <input id="mat-link" style={{ flex: "1 1 260px" }} value={link} onChange={(e) => setLink(e.target.value)} disabled={!!busy}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addLink(); } }} placeholder="https://drive.google.com/…" />
          <button className="btn" onClick={addLink} disabled={!link.trim() || !!busy}>{busy === "link" ? "Checking…" : "Add"}</button>
        </div>
        <span className="small muted">Set sharing to &quot;Anyone with the link&quot; in Drive first.</span>
      </div>
      {msg && <p className="small muted">{msg}</p>}
      {err && <p className="small err" role="alert">{err}</p>}
      {canBuild && (
        <div className="row">
          <button className="btn primary" disabled={!materials.length || !!busy || (hasMap && !pending)} onClick={build}>
            {busy === "map" ? "Reading your materials…" : hasMap ? `Update the topic map${pending ? ` with ${pending} new file${pending === 1 ? "" : "s"}` : ""}` : "Build the topic map"}
          </button>
          {busy === "map" && <span className="small muted">This takes one to three minutes. <span className="mono">{Math.floor(elapsed / 1000)}s</span></span>}
        </div>
      )}
    </section>
  );
}
