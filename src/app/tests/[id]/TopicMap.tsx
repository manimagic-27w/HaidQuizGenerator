"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type Topic = { id: string; title: string; summary: string; weight: number; keyPoints: string[]; flag: "focus" | "skip" | null; cards: number; learned: boolean };

/**
 * The topic map. In review she can rename, resize or remove topics before starting.
 * Once the plan runs, either of them can mark a topic "extra focus" or "not on the test", and the plan re-spreads.
 */
export default function TopicMap({ testId, topics, mode }: { testId: string; topics: Topic[]; mode: "review" | "live" }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [err, setErr] = useState("");

  async function change(changes: object[], key: string) {
    setBusy(key); setErr("");
    const res = await fetch(`/api/tests/${testId}/topics`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ changes }) });
    if (!res.ok) setErr((await res.json().catch(() => ({}))).error || "That didn't save.");
    setBusy(null); router.refresh();
  }

  async function start() {
    const renames = Object.entries(edit).filter(([id, t]) => t.trim() && t !== topics.find((x) => x.id === id)?.title).map(([id, title]) => ({ id, title }));
    setBusy("start"); setErr("");
    if (renames.length) await fetch(`/api/tests/${testId}/topics`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ changes: renames }) });
    const res = await fetch(`/api/tests/${testId}/start`, { method: "POST" });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setErr(d.error || "Couldn't start the plan."); setBusy(null); return; }
    router.refresh();
  }

  return (
    <section className="stack">
      <div className="spread">
        <h2>Topic map</h2>
        <span className="small muted">{topics.length} topics · {topics.reduce((s, t) => s + t.cards, 0)} flashcards</span>
      </div>
      {mode === "review" && <p className="muted small">Check it against what was covered in class. Fix names, mark how big each topic is, and remove anything that isn&apos;t on the test. Then start the plan.</p>}
      <div className="sheet" style={{ paddingBlock: 4 }}>
        {topics.map((t) => (
          <div className="mq" key={t.id} style={{ alignItems: "flex-start", opacity: t.flag === "skip" ? 0.55 : 1 }}>
            <div className="stack" style={{ gap: 4, flex: "1 1 260px", minWidth: 0 }}>
              {mode === "review" ? (
                <input className="inline-edit" aria-label="Topic name" value={edit[t.id] ?? t.title} onChange={(e) => setEdit({ ...edit, [t.id]: e.target.value })}
                  onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== t.title) change([{ id: t.id, title: v }], t.id); }} />
              ) : (
                <b>{t.title}{t.flag === "focus" && <span className="pill warn" style={{ marginLeft: 8 }}>Extra focus</span>}{t.flag === "skip" && <span className="pill" style={{ marginLeft: 8 }}>Not on the test</span>}</b>
              )}
              <span className="small muted">{t.summary}</span>
              <details className="small"><summary className="muted">{t.keyPoints.length} key points · {t.cards} cards</summary>
                <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>{t.keyPoints.map((k, i) => <li key={i}>{k}</li>)}</ul>
              </details>
            </div>
            <div className="row" style={{ gap: 6 }}>
              {mode === "review" ? (
                <>
                  <select className="select sm" aria-label="Size" value={t.weight} disabled={!!busy} onChange={(e) => change([{ id: t.id, weight: Number(e.target.value) }], t.id)}>
                    {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{["", "Small", "Smallish", "Medium", "Big", "Huge"][n]}</option>)}
                  </select>
                  <button className="btn sm danger" disabled={!!busy} onClick={() => change([{ id: t.id, remove: true }], t.id)}>Not covered</button>
                </>
              ) : (
                <>
                  <button className="btn sm" aria-pressed={t.flag === "focus"} disabled={!!busy} onClick={() => change([{ id: t.id, flag: t.flag === "focus" ? null : "focus" }], t.id)}>
                    {t.flag === "focus" ? "Normal focus" : "Extra focus"}
                  </button>
                  <button className="btn sm ghost" disabled={!!busy} onClick={() => change([{ id: t.id, flag: t.flag === "skip" ? null : "skip" }], t.id)}>
                    {t.flag === "skip" ? "Put back" : "Not on the test"}
                  </button>
                </>
              )}
            </div>
          </div>
        ))}
      </div>
      {err && <p className="small err" role="alert">{err}</p>}
      {mode === "review" && (
        <div className="row">
          <button className="btn primary" disabled={!!busy || !topics.length} onClick={start}>{busy === "start" ? "Planning…" : "Looks right: start the plan"}</button>
          <span className="small muted">Your parent is told and can adjust it anytime.</span>
        </div>
      )}
    </section>
  );
}
