"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/** Starts an extra session with new questions on the same topics. */
export default function PracticeAgain({ sessionId, testId, primary = false }: { sessionId: string; testId: string; primary?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function go() {
    setBusy(true); setErr("");
    const res = await fetch(`/api/sessions/${sessionId}/redo`, { method: "POST" });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setErr(d.error || "Couldn't start that. Try again."); setBusy(false); return; }
    router.push(`/tests/${testId}/session/${d.id}`);
  }
  return (
    <>
      <button className={`btn ${primary ? "primary" : ""}`} disabled={busy} onClick={go}>{busy ? "Starting…" : "Practice again with new questions"}</button>
      {err && <p className="small err" role="alert">{err}</p>}
    </>
  );
}
