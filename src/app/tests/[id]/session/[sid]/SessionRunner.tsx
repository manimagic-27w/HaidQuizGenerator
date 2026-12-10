"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { IDLE_MS, RUSH_MS, LETTERS } from "@/lib/metrics";
import { KIND_LABEL } from "@/lib/study/constants";
import type { MCQ, Worksheet } from "@/lib/study/ai";
import PracticeAgain from "./PracticeAgain";

type Card = { id: string; topicId: string; front: string; back: string; isNew: boolean };
type Content = { worksheets: Worksheet[]; quiz: MCQ[]; check: MCQ[]; practiceQuizId?: string };
type Item = { topicId: string | null; source: string; key: string; prompt: string; answer: string; correct: boolean; ms: number };
type Step = { kind: "cards" } | { kind: "ws"; index: number } | { kind: "quiz" } | { kind: "check" } | { kind: "confidence" };

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
const shuffle = <T,>(a: T[]) => { const x = [...a]; for (let i = x.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [x[i], x[j]] = [x[j], x[i]]; } return x; };

/** Tracks focused time: counts only while the tab is visible and she's touched something in the last minute. */
function useFocusClock() {
  const t = useRef({ active: 0, idle: 0, away: 0, last: Date.now(), lastInput: Date.now(), hidden: false });
  useEffect(() => {
    const tick = () => {
      const now = Date.now(), c = t.current, dt = now - c.last;
      c.last = now;
      if (c.hidden) c.away += dt;
      else if (now - c.lastInput > IDLE_MS) c.idle += dt;
      else c.active += dt;
    };
    const input = () => { tick(); t.current.lastInput = Date.now(); };
    const vis = () => { tick(); t.current.hidden = document.hidden; if (!document.hidden) t.current.lastInput = Date.now(); };
    const id = setInterval(tick, 1000);
    ["pointerdown", "keydown", "scroll"].forEach((e) => window.addEventListener(e, input, { passive: true }));
    document.addEventListener("visibilitychange", vis);
    return () => { clearInterval(id); ["pointerdown", "keydown", "scroll"].forEach((e) => window.removeEventListener(e, input)); document.removeEventListener("visibilitychange", vis); };
  }, []);
  return t;
}

export default function SessionRunner({ sessionId, testId, testTitle, kind, note, extra = false }: { sessionId: string; testId: string; testTitle: string; kind: string; note: string; extra?: boolean }) {
  const label = extra ? "Extra practice" : KIND_LABEL[kind];
  const [content, setContent] = useState<Content | null>(null);
  const [cards, setCards] = useState<Card[]>([]);
  const [err, setErr] = useState("");
  const [step, setStep] = useState(0);
  const [finished, setFinished] = useState<{ pct: number | null } | null>(null);
  const graded = useRef<Item[]>([]);
  const rushed = useRef(0);
  const clock = useFocusClock();
  const [wait, setWait] = useState(0);

  const load = useCallback(async () => {
    setErr("");
    const t0 = Date.now();
    const id = setInterval(() => setWait(Date.now() - t0), 1000);
    try {
      const res = await fetch(`/api/sessions/${sessionId}`, { method: "POST" });
      const d = await res.json().catch(() => ({ error: "The server didn't answer. Try again." }));
      if (!res.ok) throw new Error(d.error);
      setContent(d.content); setCards(d.cards || []);
    } catch (e) { setErr((e as Error).message); }
    finally { clearInterval(id); }
  }, [sessionId]);
  useEffect(() => { load(); }, [load]);

  const steps: Step[] = useMemo(() => {
    if (!content) return [];
    const s: Step[] = [];
    if (cards.length) s.push({ kind: "cards" });
    content.worksheets.forEach((_, i) => s.push({ kind: "ws", index: i }));
    if (content.quiz.length) s.push({ kind: "quiz" });
    if (content.check.length) s.push({ kind: "check" });
    s.push({ kind: "confidence" });
    return s;
  }, [content, cards.length]);

  async function save(items: Item[], cardMarks: { id: string; got: boolean }[] = []) {
    graded.current.push(...items.filter((i) => i.source !== "card"));
    rushed.current += items.filter((i) => (i.source === "quiz" || i.source === "check") && i.ms < RUSH_MS).length;
    await fetch(`/api/sessions/${sessionId}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ items, cards: cardMarks }) }).catch(() => {});
  }
  const next = () => { setStep((s) => s + 1); window.scrollTo({ top: 0 }); };

  async function finish(confidence: number | null) {
    const c = clock.current;
    const g = graded.current;
    const score = g.filter((i) => i.correct).length;
    await fetch(`/api/sessions/${sessionId}/finish`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ confidence, activeMs: c.active, idleMs: c.idle, awayMs: c.away, rushed: rushed.current, answered: g.filter((i) => i.source === "quiz" || i.source === "check").length, score, total: g.length }),
    });
    setFinished({ pct: g.length ? Math.round((100 * score) / g.length) : null });
  }

  if (err) return (
    <section className="sheet stack">
      <h1>{label}</h1>
      <p className="err">{err}</p>
      <div className="row"><button className="btn primary" onClick={load}>Try again</button><Link className="btn" href={`/tests/${testId}`}>Back to the plan</Link></div>
    </section>
  );
  if (!content) return (
    <section className="sheet stack">
      <h1>{label}</h1>
      <p className="muted">Getting your session ready{wait > 4000 ? ". The first time, Quiz Desk writes the exercises, which takes up to a minute" : ""}… <span className="mono">{wait > 4000 ? `${Math.floor(wait / 1000)}s` : ""}</span></p>
      <div className="bar"><i style={{ width: `${Math.min(95, wait / 600)}%` }} /></div>
    </section>
  );

  if (content.practiceQuizId) return (
    <section className="sheet stack">
      <h1>Timed practice test</h1>
      <p>A full-length test written to feel like the real one for <b>{testTitle}</b>. Find a quiet spot and take it in one sitting; the clock runs while you work.</p>
      <p className="small muted">Your results feed your readiness by topic, and your plan leans toward anything you miss.</p>
      <div className="row"><Link className="btn primary big" href={`/quiz/${content.practiceQuizId}`}>Start the practice test</Link><Link className="btn" href={`/tests/${testId}`}>Not now</Link></div>
    </section>
  );

  if (finished) return (
    <section className="sheet stack sp-done">
      <h1>Nice work!</h1>
      <p className="muted">{finished.pct != null ? `${finished.pct}% right this session. ` : ""}Your plan has been updated.</p>
      <div className="row">
        <Link className="btn primary" href={`/tests/${testId}`}>Back to the plan</Link>
        <PracticeAgain sessionId={sessionId} testId={testId} />
      </div>
    </section>
  );

  const cur = steps[step];
  return (
    <>
      <section className="stack">
        <div className="spread">
          <span className="small muted">{testTitle} · {label}</span>
          <span className="small muted">Part {Math.min(step + 1, steps.length)} of {steps.length}</span>
        </div>
        <div className="bar"><i style={{ width: `${(100 * step) / steps.length}%` }} /></div>
        {note && step === 0 && <div className="callout"><b>Note from your parent:</b> {note}</div>}
      </section>
      {cur?.kind === "cards" && <Cards cards={cards} extra={extra} onDone={async (marks) => { await save([], marks); next(); }} />}
      {cur?.kind === "ws" && <WorksheetStep ws={content.worksheets[cur.index]} index={cur.index} sessionId={sessionId} onDone={async (items) => { await save(items); next(); }} />}
      {cur?.kind === "quiz" && <Questions title="Quiz" list={content.quiz} source="quiz" onDone={async (items) => { await save(items); next(); }} />}
      {cur?.kind === "check" && <Questions title="Quick check on earlier topics" list={content.check} source="check" onDone={async (items) => { await save(items); next(); }} />}
      {cur?.kind === "confidence" && <Confidence onDone={finish} />}
    </>
  );
}

// ---------- flashcards ----------

function Cards({ cards, extra, onDone }: { cards: Card[]; extra: boolean; onDone: (marks: { id: string; got: boolean }[]) => void }) {
  const [queue, setQueue] = useState(cards);
  const [flipped, setFlipped] = useState(false);
  const [marks, setMarks] = useState<{ id: string; got: boolean }[]>([]);
  const [retried, setRetried] = useState<Set<string>>(new Set());
  const card = queue[0];
  const answer = (got: boolean) => {
    if (!marks.some((m) => m.id === card.id)) setMarks((m) => [...m, { id: card.id, got }]);
    const rest = queue.slice(1);
    // a missed card comes back once at the end
    if (!got && !retried.has(card.id)) { setRetried(new Set(retried).add(card.id)); setQueue([...rest, card]); }
    else setQueue(rest);
    setFlipped(false);
  };
  useEffect(() => {
    if (!card) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === " " || e.key === "Enter") { e.preventDefault(); if (!flipped) setFlipped(true); }
      else if (flipped && (e.key === "1" || e.key === "ArrowLeft")) answer(false);
      else if (flipped && (e.key === "2" || e.key === "ArrowRight")) answer(true);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });
  if (!card) return (
    <section className="sheet stack">
      <h2>Flashcards done</h2>
      <p className="muted">{marks.filter((m) => m.got).length} of {marks.length} you knew on the first try.{extra ? "" : " Missed cards come back sooner."}</p>
      <div className="row"><button className="btn primary" onClick={() => onDone(marks)}>Next</button></div>
    </section>
  );
  return (
    <section className="stack">
      <div className="spread"><h2>Flashcards</h2><span className="small muted">{queue.length} left</span></div>
      <button className={`flash ${flipped ? "back" : ""}`} onClick={() => setFlipped(true)} aria-live="polite">
        {card.isNew && !flipped && <span className="pill hi">New</span>}
        <span className="flash-text">{flipped ? card.back : card.front}</span>
        {!flipped && <span className="small muted">Tap or press Space to flip</span>}
      </button>
      {flipped && (
        <div className="row" style={{ justifyContent: "center" }}>
          <button className="btn big" onClick={() => answer(false)}>Not yet</button>
          <button className="btn big primary" onClick={() => answer(true)}>Got it</button>
        </div>
      )}
    </section>
  );
}

// ---------- worksheets ----------

function WorksheetStep({ ws, index, sessionId, onDone }: { ws: Worksheet; index: number; sessionId: string; onDone: (items: Item[]) => void }) {
  if (ws.type === "match") return <Match ws={ws} onDone={onDone} />;
  if (ws.type === "fill") return <Fill ws={ws} onDone={onDone} />;
  if (ws.type === "order") return <Order ws={ws} onDone={onDone} />;
  return <Short ws={ws} index={index} sessionId={sessionId} onDone={onDone} />;
}

function Match({ ws, onDone }: { ws: Extract<Worksheet, { type: "match" }>; onDone: (items: Item[]) => void }) {
  const rights = useMemo(() => shuffle(ws.pairs.map((p, i) => ({ text: p.right, i }))), [ws]);
  const [pick, setPick] = useState<number | null>(null);
  const [matched, setMatched] = useState<Set<number>>(new Set());
  const [missed, setMissed] = useState<Set<number>>(new Set());
  const [bad, setBad] = useState<number | null>(null);
  const t0 = useRef(Date.now());
  const choose = (ri: number) => {
    if (pick == null || matched.has(ri)) return;
    if (ri === pick) { setMatched(new Set(matched).add(ri)); setPick(null); }
    else { setMissed(new Set(missed).add(pick)); setBad(ri); setTimeout(() => setBad(null), 450); }
  };
  const done = matched.size === ws.pairs.length;
  return (
    <section className="stack">
      <h2>Match each term to its meaning</h2>
      <p className="small muted">Pick a term, then its meaning.</p>
      <div className="match">
        <div className="stack" style={{ gap: 8 }}>
          {ws.pairs.map((p, i) => (
            <button key={i} className={`choice ${matched.has(i) ? "right" : ""}`} aria-pressed={pick === i} disabled={matched.has(i)} onClick={() => setPick(i)}>{p.left}</button>
          ))}
        </div>
        <div className="stack" style={{ gap: 8 }}>
          {rights.map((r) => (
            <button key={r.i} className={`choice ${matched.has(r.i) ? "right" : ""} ${bad === r.i ? "shake wrong" : ""}`} disabled={matched.has(r.i) || pick == null} onClick={() => choose(r.i)}>{r.text}</button>
          ))}
        </div>
      </div>
      {done && (
        <div className="row"><span className="muted">{ws.pairs.length - missed.size} of {ws.pairs.length} on the first try.</span>
          <button className="btn primary" onClick={() => onDone(ws.pairs.map((p, i) => ({ topicId: ws.topicId, source: "match", key: `match:${p.left}`, prompt: p.left, answer: p.right, correct: !missed.has(i), ms: (Date.now() - t0.current) / ws.pairs.length })))}>Next</button>
        </div>
      )}
    </section>
  );
}

function Fill({ ws, onDone }: { ws: Extract<Worksheet, { type: "fill" }>; onDone: (items: Item[]) => void }) {
  const [vals, setVals] = useState<string[]>(ws.items.map(() => ""));
  const [checked, setChecked] = useState(false);
  const t0 = useRef(Date.now());
  const ok = (i: number) => [ws.items[i].answer, ...ws.items[i].accept].some((a) => norm(a) === norm(vals[i]));
  const check = () => setChecked(true);
  return (
    <section className="stack">
      <h2>Fill in the blanks</h2>
      <p className="small muted">Tab moves to the next blank; Enter checks your answers.</p>
      {ws.bank.length > 0 && <div className="topics">{ws.bank.map((b, i) => <span className="pill info" key={i}>{b}</span>)}</div>}
      <form className="sheet stack" onSubmit={(e) => { e.preventDefault(); if (!checked) check(); }}>
        {ws.items.map((it, i) => (
          <p key={i} className="fill">
            {it.before}{" "}
            <input aria-label={`Blank ${i + 1}`} value={vals[i]} disabled={checked} autoFocus={i === 0} size={Math.max(8, it.answer.length + 2)}
              className={checked ? (ok(i) ? "ok" : "no") : ""} onChange={(e) => setVals(vals.map((v, j) => (j === i ? e.target.value : v)))} />
            {" "}{it.after}
            {checked && !ok(i) && <span className="small err"> → {it.answer}</span>}
          </p>
        ))}
        {!checked && <div className="row"><button className="btn primary" type="submit">Check</button></div>}
      </form>
      {checked && (
        <div className="row"><span className="muted">{ws.items.filter((_, i) => ok(i)).length} of {ws.items.length} right.</span>
          <button className="btn primary" autoFocus onClick={() => onDone(ws.items.map((it, i) => ({ topicId: ws.topicId, source: "fill", key: `fill:${it.before}|${it.answer}`, prompt: `${it.before} ___ ${it.after}`.trim(), answer: it.answer, correct: ok(i), ms: (Date.now() - t0.current) / ws.items.length })))}>Next</button>
        </div>
      )}
    </section>
  );
}

function Order({ ws, onDone }: { ws: Extract<Worksheet, { type: "order" }>; onDone: (items: Item[]) => void }) {
  const [list, setList] = useState(() => { let s = shuffle(ws.steps); while (s.length > 1 && s.every((x, i) => x === ws.steps[i])) s = shuffle(ws.steps); return s; });
  const [checked, setChecked] = useState(false);
  const t0 = useRef(Date.now());
  const move = (i: number, d: number) => { const j = i + d; if (j < 0 || j >= list.length) return; const x = [...list]; [x[i], x[j]] = [x[j], x[i]]; setList(x); };
  const right = list.every((s, i) => s === ws.steps[i]);
  return (
    <section className="stack">
      <h2>Put in order</h2>
      <p>{ws.prompt}</p>
      <ol className="order">
        {(checked ? ws.steps : list).map((s, i) => (
          <li key={s} className={checked ? (list[i] === s ? "ok" : "no") : ""}>
            <span>{s}</span>
            {!checked && <span className="row" style={{ gap: 4 }}>
              <button className="btn sm ghost" aria-label={`Move "${s}" up`} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
              <button className="btn sm ghost" aria-label={`Move "${s}" down`} disabled={i === list.length - 1} onClick={() => move(i, 1)}>↓</button>
            </span>}
          </li>
        ))}
      </ol>
      {!checked ? <div className="row"><button className="btn primary" onClick={() => setChecked(true)}>Check</button></div> : (
        <div className="row"><span className={right ? "" : "err"}>{right ? "All in the right order!" : "Not quite: here's the right order."}</span>
          <button className="btn primary" onClick={() => onDone([{ topicId: ws.topicId, source: "order", key: `order:${ws.prompt}`, prompt: ws.prompt, answer: ws.steps.join(" → "), correct: right, ms: Date.now() - t0.current }])}>Next</button>
        </div>
      )}
    </section>
  );
}

function Short({ ws, index, sessionId, onDone }: { ws: Extract<Worksheet, { type: "short" }>; index: number; sessionId: string; onDone: (items: Item[]) => void }) {
  const [vals, setVals] = useState<string[]>(ws.items.map(() => ""));
  const [res, setRes] = useState<({ points: number; feedback: string; expected: string } | null)[]>(ws.items.map(() => null));
  const [busy, setBusy] = useState<number | null>(null);
  const [err, setErr] = useState("");
  const t0 = useRef(Date.now());
  async function grade(i: number) {
    setBusy(i); setErr("");
    const r = await fetch(`/api/sessions/${sessionId}/grade`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ worksheet: index, item: i, answer: vals[i], ms: Date.now() - t0.current }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) setErr(d.error || "Couldn't grade that. Try again.");
    else setRes(res.map((x, j) => (j === i ? d : x)));
    setBusy(null);
  }
  const all = res.every(Boolean);
  return (
    <section className="stack">
      <h2>Short answer</h2>
      <p className="small muted">Answer in a sentence or two. Claude grades it like your teacher would and tells you what was missing.</p>
      {ws.items.map((it, i) => (
        <div className="sheet stack" key={i}>
          <b>{it.prompt}</b>
          <textarea rows={3} value={vals[i]} disabled={!!res[i] || busy === i} onChange={(e) => setVals(vals.map((v, j) => (j === i ? e.target.value : v)))} />
          {!res[i] ? <div className="row"><button className="btn sm primary" disabled={busy != null || !vals[i].trim()} onClick={() => grade(i)}>{busy === i ? "Grading…" : "Submit"}</button></div> : (
            <div className="stack" style={{ gap: 4 }}>
              <span className={`pill ${res[i]!.points === 2 ? "good" : res[i]!.points === 1 ? "warn" : "bad"}`}>{["No credit", "Partial credit", "Full credit"][res[i]!.points]}</span>
              <p className="small">{res[i]!.feedback}</p>
              <p className="small muted">A full answer includes: {res[i]!.expected}</p>
            </div>
          )}
        </div>
      ))}
      {err && <p className="small err">{err}</p>}
      {/* Grades were saved on the server when Claude graded them, so nothing more to send. */}
      <div className="row">{all ? <button className="btn primary" onClick={() => onDone([])}>Next</button> : <button className="btn ghost sm" disabled={busy != null} onClick={() => onDone([])}>Skip the rest</button>}</div>
    </section>
  );
}

// ---------- multiple choice with instant feedback ----------

function Questions({ title, list, source, onDone }: { title: string; list: MCQ[]; source: "quiz" | "check"; onDone: (items: Item[]) => void }) {
  const [i, setI] = useState(0);
  const [pick, setPick] = useState<number | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const t0 = useRef(Date.now());
  const q = list[i];
  const choose = (c: number) => {
    if (pick != null) return;
    setPick(c);
    setItems((x) => [...x, { topicId: q.topicId, source, key: `${source}:${q.q}`, prompt: q.q, answer: q.choices[q.answer], correct: c === q.answer, ms: Date.now() - t0.current }]);
  };
  const go = () => {
    if (i + 1 >= list.length) { onDone(items); return; }
    setI(i + 1); setPick(null); t0.current = Date.now();
  };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const n = "1234abcd".indexOf(e.key.toLowerCase());
      if (pick == null && n >= 0) choose(n % 4);
      else if (pick != null && e.key === "Enter") go();
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });
  return (
    <section className="stack">
      <div className="spread"><h2>{title}</h2><span className="qnum">{i + 1} / {list.length}</span></div>
      <p className="qtext">{q.q}</p>
      <div className="choices">
        {q.choices.map((c, j) => (
          <button key={j} className={`choice ${pick != null && j === q.answer ? "right" : ""} ${pick === j && j !== q.answer ? "wrong" : ""}`} aria-pressed={pick === j} disabled={pick != null} onClick={() => choose(j)}>
            <span className="k">{LETTERS[j]}</span><span>{c}</span>
          </button>
        ))}
      </div>
      {pick != null && (
        <div className={`rv ${pick === q.answer ? "ok" : "no"}`}>
          <b>{pick === q.answer ? "Right!" : `Not quite. The answer is ${LETTERS[q.answer]}.`}</b>
          {q.explain && <p>{q.explain}</p>}
        </div>
      )}
      {pick != null && <div className="row"><button className="btn primary" autoFocus onClick={go}>{i + 1 >= list.length ? "Next" : "Next question"}</button></div>}
    </section>
  );
}

function Confidence({ onDone }: { onDone: (c: number | null) => void }) {
  const [busy, setBusy] = useState(false);
  const pickIt = async (c: number | null) => { setBusy(true); await onDone(c); };
  return (
    <section className="sheet stack" style={{ alignItems: "center", textAlign: "center" }}>
      <h2>How confident do you feel about today&apos;s topics?</h2>
      <div className="row" style={{ justifyContent: "center", gap: 8 }}>
        {["Lost", "Shaky", "Okay", "Good", "Got it"].map((l, i) => (
          <button key={l} className="btn" disabled={busy} onClick={() => pickIt(i + 1)}>{l}</button>
        ))}
      </div>
      <button className="btn ghost sm" disabled={busy} onClick={() => pickIt(null)}>Skip</button>
    </section>
  );
}
