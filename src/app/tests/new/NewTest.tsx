"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FORMATS } from "@/lib/study/constants";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
type Cls = { id: string; studentId: string; name: string; teacher: string };

export default function NewTest({ kids, initialStudent, classes, minDate }: {
  kids: { id: string; name: string }[]; initialStudent: string; classes: Cls[]; minDate: string;
}) {
  const router = useRouter();
  const [student, setStudent] = useState(initialStudent);
  const mine = kids.length ? classes.filter((c) => c.studentId === student) : classes;
  const [classId, setClassId] = useState("");
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [format, setFormat] = useState("mixed");
  const [weekdays, setWeekdays] = useState([0, 1, 2, 3, 4, 5, 6]);
  const [spd, setSpd] = useState(1);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function create() {
    setBusy(true); setErr("");
    try {
      const res = await fetch("/api/tests", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ studentId: student, classId: classId || null, title, testDate: date, format, weekdays, sessionsPerDay: spd }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "That didn't save. Try again.");
      router.push(`/tests/${data.id}`);
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }

  return (
    <section className="sheet stack">
      {kids.length > 1 && (
        <div className="field">
          <span className="label">Who is it for?</span>
          <div className="seg" role="group" aria-label="Child">
            {kids.map((k) => <button key={k.id} type="button" aria-pressed={student === k.id} onClick={() => { setStudent(k.id); setClassId(""); }}>{k.name}</button>)}
          </div>
        </div>
      )}
      <div className="field">
        <label className="label" htmlFor="cls">Class</label>
        {mine.length ? (
          <select id="cls" className="select" value={classId} onChange={(e) => setClassId(e.target.value)}>
            <option value="">Choose a class…</option>
            {mine.map((c) => <option key={c.id} value={c.id}>{c.name}{c.teacher ? ` · ${c.teacher}` : ""}</option>)}
          </select>
        ) : (
          <span className="small muted">No classes yet. <Link href={kids.length ? `/classes?student=${student}` : "/classes"}>Add them on the Classes page</Link> so tests know the subject and teacher, or carry on without one.</span>
        )}
      </div>
      <div className="row" style={{ alignItems: "flex-end" }}>
        <div className="field" style={{ flex: "2 1 240px" }}>
          <label className="label" htmlFor="title">Test name</label>
          <input id="title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder='e.g. "Unit 4: Federalism"' maxLength={120} />
        </div>
        <div className="field" style={{ flex: "1 1 160px" }}>
          <label className="label" htmlFor="date">Test date</label>
          <input id="date" type="date" min={minDate} value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
      </div>
      <div className="field">
        <span className="label">Test format (optional)</span>
        <div className="seg wrap" role="group" aria-label="Format">
          {Object.entries(FORMATS).map(([k, v]) => <button key={k} type="button" aria-pressed={format === k} onClick={() => setFormat(k)}>{v}</button>)}
        </div>
        <span className="small muted">Shifts the mix of exercises, e.g. more short answers for a short-answer test.</span>
      </div>
      <div className="field">
        <span className="label">Days she can study</span>
        <div className="seg wrap" role="group" aria-label="Study days">
          {DAYS.map((d, i) => (
            <button key={d} type="button" aria-pressed={weekdays.includes(i)}
              onClick={() => setWeekdays((w) => (w.includes(i) ? w.filter((x) => x !== i) : [...w, i].sort()))}>{d}</button>
          ))}
        </div>
        <span className="small muted">Tap off lacrosse nights, for example. Single days off can be marked later.</span>
      </div>
      <div className="field">
        <span className="label">Sessions per day</span>
        <div className="seg" role="group" aria-label="Sessions per day">
          {[1, 2, 3].map((n) => <button key={n} type="button" aria-pressed={spd === n} onClick={() => setSpd(n)}>{n} × 20 min</button>)}
        </div>
      </div>
      {err && <p className="err small" role="alert">{err}</p>}
      <div className="row">
        <button className="btn primary" disabled={busy || !title.trim() || !date || !weekdays.length} onClick={create}>{busy ? "Saving…" : "Next: add materials"}</button>
      </div>
    </section>
  );
}
