"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { prepare } from "@/lib/imagePrep";

/** Upload one past test (or paste a Drive link) and have Claude update the teacher's style profile. */
export default function SampleUpload({ classId }: { classId: string }) {
  const router = useRouter();
  const [graded, setGraded] = useState(false);
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState("");
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (!busy) return;
    const t0 = Date.now();
    const id = setInterval(() => setElapsed(Date.now() - t0), 1000);
    return () => clearInterval(id);
  }, [busy]);

  async function send(init: RequestInit) {
    setBusy(true); setErr(""); setDone(""); setElapsed(0);
    const res = await fetch("/api/teachers", { method: "POST", ...init });
    const d = await res.json().catch(() => ({ error: "The server didn't answer. Try again." }));
    if (!res.ok) setErr(d.error); else { setDone("Added. The style profile is updated."); setLink(""); }
    setBusy(false); router.refresh();
  }

  async function upload(list: FileList | null) {
    const f = list?.[0];
    if (!f) return;
    const form = new FormData();
    const file = await prepare(f);
    form.append("file", file, file.name);
    form.append("classId", classId);
    form.append("graded", String(graded));
    send({ body: form });
  }

  return (
    <section className="sheet stack">
      <h2>Add a past test</h2>
      <label className="check"><input type="checkbox" checked={graded} onChange={(e) => setGraded(e.target.checked)} /><span>This is her graded test (her marks show which question types cost her points)</span></label>
      <label className="drop" htmlFor="sample-file"><b>{busy ? "Reading the test…" : "Choose a photo, PDF or PowerPoint of the test"}</b><br /><span className="small muted">Include the answer key or the graded marks. One test at a time.</span></label>
      <input id="sample-file" type="file" accept="image/*,application/pdf,.pptx" hidden disabled={busy} onChange={(e) => { upload(e.target.files); e.target.value = ""; }} />
      <div className="field">
        <label className="label" htmlFor="sample-link">Or paste a Google Drive link</label>
        <div className="row" style={{ gap: 8 }}>
          <input id="sample-link" style={{ flex: "1 1 260px" }} value={link} onChange={(e) => setLink(e.target.value)} disabled={busy} placeholder="https://drive.google.com/…" />
          <button className="btn" disabled={busy || !link.trim()} onClick={() => send({ headers: { "content-type": "application/json" }, body: JSON.stringify({ url: link, classId, graded }) })}>Add</button>
        </div>
      </div>
      {busy && <p className="small muted">Claude is reading the test. About a minute. <span className="mono">{Math.floor(elapsed / 1000)}s</span></p>}
      {done && <p className="small muted" role="status">{done}</p>}
      {err && <p className="small err" role="alert">{err}</p>}
    </section>
  );
}
