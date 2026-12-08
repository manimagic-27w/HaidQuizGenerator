"use client";

import { useState } from "react";

/** A parent's email choices: alerts when something needs action, and the Sunday summary. */
export default function NotifyPrefs({ alerts, digest, ready }: { alerts: boolean; digest: boolean; ready: boolean }) {
  const [a, setA] = useState(alerts);
  const [d, setD] = useState(digest);
  const [saved, setSaved] = useState(false);
  async function save(next: { alerts?: boolean; digest?: boolean }) {
    setSaved(false);
    const res = await fetch("/api/notify", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(next) });
    if (res.ok) setSaved(true);
  }
  return (
    <section className="sheet stack">
      <h2>Email me</h2>
      {!ready && <p className="small muted">Emails aren&apos;t set up on this site yet (the admin adds RESEND_API_KEY and EMAIL_FROM). Your choices are saved for when they are.</p>}
      <label className="check"><input type="checkbox" checked={a} onChange={(e) => { setA(e.target.checked); save({ alerts: e.target.checked }); }} />
        <span>Alerts when something needs you: a new plan, two sessions behind, a practice test under 70%, a weak topic two days out, a grade to approve</span></label>
      <label className="check"><input type="checkbox" checked={d} onChange={(e) => { setD(e.target.checked); save({ digest: e.target.checked }); }} />
        <span>Sunday summary: each child&apos;s tests that week, minutes studied, status and weakest topic</span></label>
      {saved && <span className="small muted" role="status">Saved.</span>}
    </section>
  );
}
