"use client";

import { useMemo, useState } from "react";
import { abcOrder, parseWordList } from "@/lib/spelling";

type List = { id: string; title: string; words: string[] };

export default function AbcOrder({ lists }: { lists: List[] }) {
  const [text, setText] = useState("");
  const [copied, setCopied] = useState(false);
  const { rows, repeats } = useMemo(() => {
    const words = parseWordList(text);
    const typed = text.split(/[\n,;\t]+/).map((x) => x.trim()).filter(Boolean).length;
    const { rows, duplicates } = abcOrder(words);
    return { rows, repeats: Math.max(0, typed - words.length) + duplicates.length };
  }, [text]);

  function load(id: string) {
    const l = lists.find((x) => x.id === id);
    if (l) setText(l.words.join("\n"));
  }

  async function copy() {
    const out = rows.map((r) => r.word).join("\n");
    try { await navigator.clipboard.writeText(out); setCopied(true); setTimeout(() => setCopied(false), 1800); }
    catch { /* some browsers block clipboard; the list is still on screen to copy by hand */ }
  }

  return (
    <div className="abc">
      <section className="sheet stack">
        {lists.length > 0 && (
          <div className="field">
            <label className="label" htmlFor="abc-list">Use a spelling list</label>
            <select id="abc-list" defaultValue="" onChange={(e) => { load(e.target.value); e.target.value = ""; }}
              style={{ border: "1px solid var(--rule)", background: "var(--paper)", borderRadius: 8, padding: "9px 11px" }}>
              <option value="">Pick a list…</option>
              {lists.map((l) => <option key={l.id} value={l.id}>{l.title} ({l.words.length} words)</option>)}
            </select>
          </div>
        )}
        <div className="field">
          <label className="label" htmlFor="abc-words">Your words</label>
          <textarea id="abc-words" rows={10} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false}
            autoCapitalize="off" placeholder={"One per line, or separated by commas\nplum\napple\nplane"} />
        </div>
        {text && <button className="btn ghost sm" style={{ alignSelf: "flex-start" }} onClick={() => setText("")}>Clear</button>}
      </section>

      <section className="sheet stack" aria-live="polite">
        <div className="spread">
          <h2>In ABC order</h2>
          {rows.length > 0 && <button className="btn sm" onClick={copy}>{copied ? "Copied!" : "Copy list"}</button>}
        </div>
        {!rows.length ? (
          <p className="muted">Your words will show up here in order as you type.</p>
        ) : (
          <>
            <ol className="abc-list">
              {rows.map((r, i) => (
                <li key={r.word + i}>
                  <span className="abc-n mono">{i + 1}</span>
                  <span className="abc-w">
                    {[...r.word].map((c, k) => k === r.decide ? <mark key={k}>{c}</mark> : <span key={k}>{c}</span>)}
                  </span>
                  {r.prefix && <span className="small muted">shorter word first</span>}
                </li>
              ))}
            </ol>
            <p className="small muted">The <mark>highlighted</mark> letter is the one that puts each word after the word above it. When the first letters match, look at the next letter, and the next.</p>
          </>
        )}
        {repeats > 0 && rows.length > 0 && <p className="small muted">{repeats === 1 ? "1 repeated word is" : `${repeats} repeated words are`} only listed once.</p>}
      </section>
    </div>
  );
}
