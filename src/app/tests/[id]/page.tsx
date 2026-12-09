import Link from "next/link";
import { notFound } from "next/navigation";
import { asc, eq, sql } from "drizzle-orm";
import { db, testMaterials, flashcards } from "@/db";
import { requireViewer } from "@/lib/auth";
import { refreshTest, summarize, testFor } from "@/lib/study/core";
import { addDays, daysBetween, fmtDay, relDay, todayET } from "@/lib/study/dates";
import { FORMATS, KIND_LABEL } from "@/lib/study/constants";
import { fmtDur, RUSH_MS } from "@/lib/metrics";
import { Meter, StatusPill, countdown, sessionLine } from "@/components/study/PlanBits";
import Materials from "./Materials";
import TopicMap from "./TopicMap";
import PlanSettings from "./PlanSettings";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** One page per test. She sees her plan; a parent sees the same plus the controls to steer it. */
export default async function TestPage({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireViewer();
  const got = await testFor(viewer, (await params).id);
  if (!got) notFound();
  const { asParent } = got;
  const test = await refreshTest(got.test);
  const sum = await summarize(test);
  const { topics, sessions, per, readiness, status, today, sticking } = sum;
  const mats = await db.select({ id: testMaterials.id, name: testMaterials.name, source: testMaterials.source, mediaType: testMaterials.mediaType, mappedAt: testMaterials.mappedAt })
    .from(testMaterials).where(eq(testMaterials.testId, test.id)).orderBy(asc(testMaterials.createdAt));
  const cardCounts = await db.select({ topicId: flashcards.topicId, n: sql<number>`count(*)::int` }).from(flashcards).where(eq(flashcards.testId, test.id)).groupBy(flashcards.topicId);
  const topicRows = topics.map((t) => ({
    id: t.id, title: t.title, summary: t.summary, weight: t.weight, keyPoints: t.keyPoints, flag: t.flag, learned: !!t.learnedAt,
    cards: cardCounts.find((c) => c.topicId === t.id)?.n || 0,
  }));
  const live = test.status === "active" || test.status === "paused" || test.status === "done";
  const testOver = test.testDate <= today;
  const todays = sessions.filter((s) => s.day === today && s.status === "planned" && !s.redoOf);
  const next = sum.next;
  const title = (id: string) => topics.find((t) => t.id === id)?.title || "a topic";
  // The session a missed one's work moved into, so the timeline can link straight to it.
  const movedInto = (m: (typeof sessions)[number]) => {
    const onDay = sessions.filter((x) => x.day === m.movedTo && x.status === "planned" && !x.redoOf);
    return onDay.find((x) => x.topicIds.some((id) => m.topicIds.includes(id))) || onDay[0] || null;
  };
  const sessionHref = (id: string) => `/tests/${test.id}/session/${id}`;

  // Confidence vs. reality, per finished session.
  const mismatches = sessions.filter((s) => s.status === "done" && s.confidence != null && s.total).flatMap((s) => {
    const pct = Math.round((100 * (s.score || 0)) / (s.total || 1));
    const names = s.topicIds.slice(0, 2).map(title).join(" and ");
    if (s.confidence! >= 4 && pct < 65) return [{ id: s.id, text: `Feels confident on ${names}, scoring ${pct}%.`, tone: "bad" }];
    if (s.confidence! <= 2 && pct >= 85) return [{ id: s.id, text: `Unsure about ${names}, but scoring ${pct}%.`, tone: "good" }];
    return [];
  });
  const done = sessions.filter((s) => s.status === "done");
  const minutes = Math.round(done.reduce((a, s) => a + s.activeMs, 0) / 60000);
  const rushedPct = done.reduce((a, s) => a + s.answered, 0) ? Math.round((100 * done.reduce((a, s) => a + s.rushed, 0)) / done.reduce((a, s) => a + s.answered, 0)) : 0;

  // Timeline rows: every day from the plan's first day to test day.
  const firstDay = sessions[0]?.day || today;
  const timeline: string[] = [];
  for (let d = firstDay; d <= test.testDate && timeline.length < 60; d = addDays(d, 1)) timeline.push(d);

  return (
    <>
      <section className="stack">
        <div className="row" style={{ gap: 6 }}>
          <Link href="/tests" className="small muted">← Tests</Link>
        </div>
        <div className="spread">
          <h1>{test.title}</h1>
          {live && <StatusPill s={status} />}
        </div>
        <p className="muted">
          {[test.subject, test.teacher, FORMATS[test.format]].filter(Boolean).join(" · ")}
          {" · "}{fmtDay(test.testDate, { weekday: "long", month: "short", day: "numeric" })} ({countdown(test.testDate, today)})
        </p>
        {!asParent && test.parentNote && (
          <div className="callout"><b>Note from your parent:</b> {test.parentNote}</div>
        )}
        {asParent && test.status === "active" && !test.reviewedAt && (
          <div className="callout">This plan started without your review. It&apos;s already running; look it over and adjust anything below.</div>
        )}
      </section>

      {test.status === "mapping" && (
        <>
          {test.mapError && <div className="notice err">{test.mapError}</div>}
          <Materials testId={test.id} hasMap={false} canBuild materials={mats.map((m) => ({ id: m.id, name: m.name, source: m.source, kind: m.mediaType, mapped: !!m.mappedAt }))} />
        </>
      )}

      {test.status === "review" && (
        <>
          <TopicMap testId={test.id} mode="review" topics={topicRows} />
          <Materials testId={test.id} hasMap canBuild materials={mats.map((m) => ({ id: m.id, name: m.name, source: m.source, kind: m.mediaType, mapped: !!m.mappedAt }))} />
        </>
      )}

      {live && (
        <>
          {!asParent && test.status === "active" && (
            <section className="sheet stack today">
              <h2>Today</h2>
              {status.behind > 0 && todays.length > 0 && <p>You&apos;re {status.behind === 1 ? "one session" : `${status.behind} sessions`} behind. Here&apos;s today&apos;s catch-up.</p>}
              {todays.length ? todays.map((s) => (
                <div className="spread" key={s.id}>
                  <div><b>{sessionLine(s, topics)}</b><div className="small muted">About 20 minutes{s.startedAt ? " · started" : ""}</div></div>
                  <Link className="btn primary" href={`/tests/${test.id}/session/${s.id}`}>{s.startedAt ? "Resume" : "Start"}</Link>
                </div>
              )) : next ? (
                <p className="muted">Nothing due today. Next: {relDay(next.day, today)}, {sessionLine(next, topics)}.</p>
              ) : (
                <p className="muted">No sessions left before the test. Good luck!</p>
              )}
            </section>
          )}

          <section className="tiles">
            <div className="tile"><span className="small muted">Readiness</span><b>{readiness}%</b></div>
            <div className="tile"><span className="small muted">Sessions done</span><b>{sum.done} / {sum.planned}</b>{sum.extra > 0 && <span className="small muted">+ {sum.extra} extra practice</span>}</div>
            <div className="tile"><span className="small muted">Minutes studied</span><b>{minutes}</b></div>
            <div className="tile"><span className="small muted">Days left</span><b>{Math.max(0, daysBetween(today, test.testDate))}</b></div>
          </section>

          <section className="stack">
            <h2>Readiness by topic</h2>
            <p className="small muted">From {asParent ? "her" : "your"} results, not self-ratings. Thin evidence is shown, so 100% from 2 questions doesn&apos;t read as mastery.</p>
            <div className="sheet" style={{ paddingBlock: 4 }}>
              {topics.filter((t) => t.flag !== "skip").map((t) => {
                const r = per.find((p) => p.topicId === t.id);
                return (
                  <div className="mq" key={t.id}>
                    <div style={{ flex: "1 1 200px", minWidth: 0 }}>
                      <b>{t.title}</b>{t.flag === "focus" && <span className="pill warn" style={{ marginLeft: 8 }}>Extra focus</span>}
                      <div className="small muted">{r?.evidence ? `Based on ${r.evidence} answer${r.evidence === 1 ? "" : "s"}` : t.learnedAt ? "No answers yet" : "Not started"}</div>
                    </div>
                    <div className="row" style={{ gap: 10, flex: "1 1 220px" }}>
                      <div style={{ flex: 1 }}><Meter pct={r?.pct ?? 0} label={t.title} /></div>
                      <b className="mono" style={{ width: 44, textAlign: "right" }}>{r?.pct != null ? `${r.pct}%` : "—"}</b>
                      <span className="trend" aria-label={r?.trend ? `trend ${r.trend}` : undefined}>{r?.trend === "up" ? "↑" : r?.trend === "down" ? "↓" : r?.trend === "flat" ? "→" : ""}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {sticking.length > 0 && (
            <section className="stack">
              <h2>Sticking points</h2>
              <div className="stack" style={{ gap: 6 }}>
                {sticking.map((s, i) => (
                  <div className="miss" key={i}>
                    <span><b>{s.prompt}</b> <span className="muted">· missed {s.times} times{s.right ? `, right ${s.right}` : ""}</span></span>
                    {s.answer && <span className="small muted">Answer: {s.answer}</span>}
                  </div>
                ))}
              </div>
            </section>
          )}

          {(mismatches.length > 0 || done.length > 0) && (
            <section className="grid2">
              <div className="stack">
                <h2>Confidence vs. reality</h2>
                {mismatches.length ? mismatches.map((m) => <p key={m.id} className={`small ${m.tone === "bad" ? "err" : ""}`}>{m.text}</p>)
                  : <p className="small muted">{asParent ? "Her" : "Your"} confidence matches {asParent ? "her" : "your"} scores so far.</p>}
              </div>
              <div className="stack">
                <h2>Effort</h2>
                <div className="kv">
                  <div><span>Avg minutes per session</span><span>{done.length ? Math.round(minutes / done.length) : 0} / 20</span></div>
                  <div><span>Rushed answers (&lt;{RUSH_MS / 1000}s)</span><span>{rushedPct}%</span></div>
                  <div><span>Away or idle</span><span>{fmtDur(done.reduce((a, s) => a + s.awayMs + s.idleMs, 0))}</span></div>
                  <div><span>Done in one sitting</span><span>{done.filter((s) => s.pieces <= 1).length} of {done.length}</span></div>
                </div>
              </div>
            </section>
          )}

          <section className="stack">
            <h2>Timeline</h2>
            <div className="tablebox">
              <table className="timeline">
                <thead><tr><th>Day</th><th>Session</th><th>Status</th><th className="n">Score</th><th className="n">Minutes</th></tr></thead>
                <tbody>
                  {timeline.map((d) => {
                    const list = sessions.filter((s) => s.day === d);
                    if (d === test.testDate) return <tr key={d} className="testday"><td>{fmtDay(d)}</td><td colSpan={4}><b>Test day</b>{test.grade != null ? ` · grade ${test.grade}%` : ""}</td></tr>;
                    if (!list.length) return <tr key={d} className="rest"><td>{fmtDay(d)}</td><td colSpan={4}>{test.offDays.includes(d) ? "Day off" : "Rest day"}</td></tr>;
                    return list.map((s) => (
                      <tr key={s.id} className={s.status === "missed" ? "missed" : d === today ? "now" : ""}>
                        <td>{fmtDay(d)}{test.sessionsPerDay > 1 ? ` #${s.slot + 1}` : ""}</td>
                        <td style={{ whiteSpace: "normal" }}>
                          {s.redoOf && <span className="pill info" style={{ marginRight: 6 }}>Extra</span>}
                          {!asParent && (s.status === "done" || (s.status === "planned" && d === today && test.status === "active")) ? <Link href={sessionHref(s.id)}>{sessionLine(s, topics)}</Link> : sessionLine(s, topics)}
                          {s.kind !== "learn" && s.topicIds.length > 0 && s.status !== "planned" && <span className="small muted"> · {s.topicIds.slice(0, 3).map(title).join(", ")}</span>}
                        </td>
                        <td>{s.status === "done" ? <span className="pill good">Done</span> : s.status === "missed" ? (() => {
                          const to = s.movedTo ? movedInto(s) : null;
                          const label = s.movedTo ? `Missed · moved to ${relDay(s.movedTo, today)}` : "Missed";
                          return !asParent && to && to.day === today && test.status === "active"
                            ? <Link className="pill bad" href={sessionHref(to.id)} title="This work is part of today's session">{label}: do it now</Link>
                            : <span className="pill bad">{label}</span>;
                        })() : s.startedAt ? <span className="pill info">Started</span> : d === today ? (!asParent && test.status === "active" ? <Link className="pill hi" href={sessionHref(s.id)}>Today: start</Link> : <span className="pill hi">Today</span>) : <span className="small muted">{KIND_LABEL[s.kind]}</span>}</td>
                        <td className="n">{s.status === "done" && s.total ? `${Math.round((100 * (s.score || 0)) / s.total)}%` : ""}</td>
                        <td className="n">{s.status === "done" ? Math.round(s.activeMs / 60000) : ""}</td>
                      </tr>
                    ));
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <TopicMap testId={test.id} mode="live" topics={topicRows} />
          <Materials testId={test.id} hasMap canBuild={test.status !== "done"} materials={mats.map((m) => ({ id: m.id, name: m.name, source: m.source, kind: m.mediaType, mapped: !!m.mappedAt }))} />
        </>
      )}

      {(live || test.status === "review" || test.status === "mapping") && (
        <PlanSettings testId={test.id} asParent={asParent} status={test.status} testDate={test.testDate} weekdays={test.weekdays} offDays={test.offDays}
          sessionsPerDay={test.sessionsPerDay} minDate={addDays(today, 1)} today={today} parentNote={test.parentNote} reviewed={!!test.reviewedAt}
          grade={test.grade} gradeStatus={test.gradeStatus} testOver={testOver} />
      )}
    </>
  );
}
