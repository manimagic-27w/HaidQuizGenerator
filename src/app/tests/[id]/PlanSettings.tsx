"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const fmt = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

/** Schedule changes (either of them), the parent's note and plan review, grades, pause and delete. */
export default function PlanSettings(p: {
  testId: string; asParent: boolean; status: string; testDate: string; weekdays: number[]; offDays: string[]; sessionsPerDay: number;
  minDate: string; today: string; parentNote: string; reviewed: boolean; grade: number | null; gradeStatus: string; testOver: boolean;
}) {
  const router = useRouter();
  const [date, setDate] = useState(p.testDate);
  const [off, setOff] = useState("");
  const [note, setNote] = useState(p.parentNote);
  const [grade, setGrade] = useState(p.grade != null ? String(p.grade) : "");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState("");
  const [confirmDel, setConfirmDel] = useState(false);

  async function save(body: object, key: string, done = "Saved. The plan re-spread the remaining work.") {
    setBusy(key); setErr(""); setSaved("");
    const res = await fetch(`/api/tests/${p.testId}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) setErr(d.error || "That didn't save."); else setSaved(done);
    setBusy(null); router.refresh();
  }

  async function del() {
    setBusy("del");
    await fetch(`/api/tests/${p.testId}`, { method: "DELETE" });
    router.push("/tests");
  }

  const live = p.status === "active" || p.status === "paused";
  return (
    <section className="sheet stack">
      <h2>{p.asParent ? "Adjust the plan" : "Plan settings"}</h2>

      {p.asParent && !p.reviewed && live && (
        <div className="row" style={{ gap: 10 }}>
          <button className="btn primary sm" disabled={!!busy} onClick={() => save({ reviewed: true }, "rev", "Marked as reviewed.")}>Mark plan reviewed</button>
          <span className="small muted">The plan is already running; this just clears the &quot;New plan&quot; badge.</span>
        </div>
      )}

      {p.testOver ? null : (
        <>
          <div className="row" style={{ alignItems: "flex-end" }}>
            <div className="field" style={{ flex: "0 1 220px" }}>
              <label className="label" htmlFor="ps-date">Test date</label>
              <input id="ps-date" type="date" min={p.minDate} value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <button className="btn sm" disabled={!!busy || date === p.testDate} onClick={() => save({ testDate: date }, "date")}>Change date</button>
          </div>
          <div className="field">
            <span className="label">Study days</span>
            <div className="seg wrap" role="group" aria-label="Study days">
              {DAYS.map((d, i) => (
                <button key={d} type="button" aria-pressed={p.weekdays.includes(i)} disabled={!!busy}
                  onClick={() => save({ weekdays: p.weekdays.includes(i) ? p.weekdays.filter((x) => x !== i) : [...p.weekdays, i] }, "wd")}>{d}</button>
              ))}
            </div>
          </div>
          <div className="field">
            <span className="label">Days off (sick, game night…)</span>
            <div className="row" style={{ gap: 6 }}>
              {p.offDays.filter((d) => d >= p.today).map((d) => (
                <button key={d} className="pill info chip" disabled={!!busy} onClick={() => save({ offDays: p.offDays.filter((x) => x !== d) }, "off")} aria-label={`Remove day off ${fmt(d)}`}>{fmt(d)} ×</button>
              ))}
              <input type="date" aria-label="Add a day off" min={p.today} max={p.testDate} value={off} onChange={(e) => setOff(e.target.value)} className="select sm" />
              <button className="btn sm" disabled={!!busy || !off} onClick={() => { save({ offDays: [...p.offDays, off] }, "off"); setOff(""); }}>Add day off</button>
            </div>
          </div>
          <div className="field">
            <span className="label">Sessions per day</span>
            <div className="seg" role="group" aria-label="Sessions per day">
              {[1, 2, 3].map((n) => <button key={n} type="button" aria-pressed={p.sessionsPerDay === n} disabled={!!busy} onClick={() => save({ sessionsPerDay: n }, "spd")}>{n}</button>)}
            </div>
          </div>
          {live && (
            <div className="row">
              <button className="btn sm" disabled={!!busy} onClick={() => save({ paused: p.status === "active" }, "pause", p.status === "active" ? "Paused." : "Resumed. The plan re-spread the remaining work.")}>
                {p.status === "active" ? "Pause the plan" : "Resume the plan"}
              </button>
            </div>
          )}
        </>
      )}

      {p.asParent && live && (
        <div className="field">
          <label className="label" htmlFor="ps-note">Leave her a note</label>
          <textarea id="ps-note" rows={2} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder='Shown at the top of her next session, e.g. "Spend extra time on 4.3 tonight."' />
          <div className="row"><button className="btn sm" disabled={!!busy || note === p.parentNote} onClick={() => save({ parentNote: note }, "note", "Note saved.")}>Save note</button></div>
        </div>
      )}

      {p.testOver && (
        <div className="field">
          <span className="label">Grade</span>
          {p.asParent ? (
            <div className="row" style={{ gap: 8 }}>
              <input type="number" min={0} max={120} value={grade} onChange={(e) => setGrade(e.target.value)} style={{ width: 100 }} aria-label="Grade percent" />
              <span>%</span>
              <button className="btn sm primary" disabled={!!busy || grade === ""} onClick={() => save({ approveGrade: Number(grade) }, "grade", "Grade approved.")}>
                {p.gradeStatus === "pending" ? (Number(grade) === p.grade ? "Approve" : "Correct and approve") : p.gradeStatus === "approved" ? "Update grade" : "Enter and approve"}
              </button>
              {p.gradeStatus === "pending" && <span className="pill warn">She entered {p.grade}%</span>}
              {p.gradeStatus === "approved" && <span className="pill good">Approved</span>}
            </div>
          ) : p.gradeStatus === "approved" ? (
            <p><b>{p.grade}%</b> <span className="pill good">Approved</span></p>
          ) : (
            <div className="row" style={{ gap: 8 }}>
              <input type="number" min={0} max={120} value={grade} onChange={(e) => setGrade(e.target.value)} style={{ width: 100 }} aria-label="Grade percent" />
              <span>%</span>
              <button className="btn sm primary" disabled={!!busy || grade === ""} onClick={() => save({ grade: Number(grade) }, "grade", "Saved. It counts once a parent approves it.")}>Save grade</button>
              {p.gradeStatus === "pending" && <span className="pill warn">Waiting for a parent</span>}
            </div>
          )}
        </div>
      )}

      {saved && <p className="small muted" role="status">{saved}</p>}
      {err && <p className="small err" role="alert">{err}</p>}
      <div className="row">
        <button className="btn sm danger" disabled={!!busy} onClick={() => (confirmDel ? del() : setConfirmDel(true))}>{confirmDel ? "Delete this test and its plan" : "Delete test"}</button>
        {confirmDel && <button className="btn sm ghost" onClick={() => setConfirmDel(false)}>Keep it</button>}
      </div>
    </section>
  );
}
