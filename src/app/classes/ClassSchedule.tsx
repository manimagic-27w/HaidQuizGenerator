"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { TERMS, type ClassRow, type Term } from "@/lib/classTerms";

type Draft = { name: string; teacher: string; term: Term };
const EMPTY: Draft = { name: "", teacher: "", term: "year" };

/** Class name, teacher, and length: full year, or a semester (fall or spring). */
function ClassForm({ initial, busy, submitLabel, onSubmit, onCancel }: {
  initial: Draft; busy: boolean; submitLabel: string; onSubmit: (d: Draft) => void; onCancel?: () => void;
}) {
  const [d, setD] = useState<Draft>(initial);
  const semester = d.term !== "year";
  const ok = d.name.trim().length > 0;
  const submit = () => { if (ok && !busy) onSubmit(d); };
  const enter = (e: React.KeyboardEvent) => { if (e.key === "Enter") submit(); };
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="row" style={{ alignItems: "flex-end" }}>
        <div className="field" style={{ flex: "2 1 200px" }}>
          <label className="label">Class</label>
          <input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} onKeyDown={enter} placeholder="e.g. Civics" maxLength={80} autoFocus={!!onCancel} />
        </div>
        <div className="field" style={{ flex: "2 1 200px" }}>
          <label className="label">Teacher</label>
          <input value={d.teacher} onChange={(e) => setD({ ...d, teacher: e.target.value })} onKeyDown={enter} placeholder="e.g. Ms. Rivera" maxLength={80} />
        </div>
      </div>
      <div className="row" style={{ gap: 14 }}>
        <div className="seg" role="group" aria-label="Length">
          <button type="button" aria-pressed={!semester} onClick={() => setD({ ...d, term: "year" })}>Full year</button>
          <button type="button" aria-pressed={semester} onClick={() => setD({ ...d, term: semester ? d.term : "fall" })}>Semester</button>
        </div>
        {semester && (
          <div className="seg" role="group" aria-label="Semester">
            <button type="button" aria-pressed={d.term === "fall"} onClick={() => setD({ ...d, term: "fall" })}>Fall</button>
            <button type="button" aria-pressed={d.term === "spring"} onClick={() => setD({ ...d, term: "spring" })}>Spring</button>
          </div>
        )}
        <div className="row" style={{ marginLeft: "auto", gap: 6 }}>
          {onCancel && <button className="btn sm ghost" onClick={onCancel} disabled={busy}>Cancel</button>}
          <button className="btn sm primary" onClick={submit} disabled={!ok || busy}>{busy ? "Saving…" : submitLabel}</button>
        </div>
      </div>
    </div>
  );
}

export default function ClassSchedule({ studentId, schoolYear, rows }: { studentId: string; schoolYear: string; rows: ClassRow[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [addKey, setAddKey] = useState(0);
  const [err, setErr] = useState("");

  async function send(key: string, url: string, method: string, body?: unknown) {
    setBusy(key); setErr("");
    try {
      const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "That didn't save. Try again.");
      router.refresh();
      return true;
    } catch (e) { setErr((e as Error).message); return false; }
    finally { setBusy(null); }
  }

  const groups = (Object.keys(TERMS) as Term[]).map((t) => [t, rows.filter((r) => r.term === t)] as const).filter(([, list]) => list.length);

  return (
    <>
      {err && <p className="small err" role="alert">{err}</p>}
      {groups.length ? groups.map(([t, list]) => (
        <section className="stack" key={t} style={{ gap: 8 }}>
          <div className="spread"><h2>{TERMS[t]}</h2><span className="small muted">{list.length} {list.length === 1 ? "class" : "classes"}</span></div>
          <div className="sheet" style={{ paddingBlock: 4 }}>
            {list.map((c) => editing === c.id ? (
              <div className="mq" key={c.id} style={{ display: "block" }}>
                <ClassForm initial={c} busy={busy === c.id} submitLabel="Save"
                  onCancel={() => setEditing(null)}
                  onSubmit={async (d) => { if (await send(c.id, `/api/classes/${c.id}`, "PATCH", d)) setEditing(null); }} />
              </div>
            ) : (
              <div className="mq" key={c.id}>
                <div style={{ minWidth: 0, flex: "1 1 220px" }}>
                  <b>{c.name}</b>
                  <div className="small muted">{c.teacher || "No teacher added"}</div>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  {c.teacher && <Link className="btn sm ghost" href={`/classes/teacher?class=${c.id}`} title="Past tests teach Quiz Desk this teacher's style">Past tests</Link>}
                  <button className="btn sm" onClick={() => { setEditing(c.id); setConfirm(null); }}>Edit</button>
                  <button className="btn sm danger" disabled={busy === c.id}
                    onClick={() => confirm === c.id ? send(c.id, `/api/classes/${c.id}`, "DELETE") : setConfirm(c.id)}>
                    {confirm === c.id ? "Confirm" : "Remove"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )) : (
        <div className="notice">No classes for {schoolYear} yet. Add the first one below.</div>
      )}

      <section className="sheet stack">
        <h3>Add a class</h3>
        <ClassForm key={addKey} initial={EMPTY} busy={busy === "add"} submitLabel="Add class"
          onSubmit={async (d) => { if (await send("add", "/api/classes", "POST", { ...d, studentId, schoolYear })) setAddKey((k) => k + 1); }} />
      </section>
    </>
  );
}
