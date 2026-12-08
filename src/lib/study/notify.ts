import { and, eq, inArray } from "drizzle-orm";
import webpush from "web-push";
import { db, familyMembers, notifyPrefs, alertLog, pushSubs } from "@/db";

/** Email to parents (Resend) and browser reminders to students (Web Push). Both are optional: without keys they do nothing. */

export const siteUrl = () => process.env.SITE_URL?.replace(/\/$/, "")
  || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000");

export const emailReady = () => !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);

export async function sendEmail(to: string[], subject: string, html: string): Promise<boolean> {
  if (!emailReady() || !to.length) return false;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: process.env.EMAIL_FROM, to, subject, html }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) console.error("email failed", res.status, await res.text().catch(() => ""));
    return res.ok;
  } catch (e) {
    console.error("email failed", e);
    return false;
  }
}

/** Parents in the family who want this kind of email. No saved choice means yes. */
export async function parentEmails(familyId: string, kind: "alerts" | "digest"): Promise<string[]> {
  const parents = await db.select({ userId: familyMembers.userId, email: familyMembers.email }).from(familyMembers)
    .where(and(eq(familyMembers.familyId, familyId), eq(familyMembers.role, "parent")));
  const ids = parents.map((p) => p.userId).filter((x): x is string => !!x);
  const prefs = ids.length ? await db.select().from(notifyPrefs).where(inArray(notifyPrefs.userId, ids)) : [];
  return parents.filter((p) => {
    const pref = prefs.find((x) => x.userId === p.userId);
    return !pref || pref[kind];
  }).map((p) => p.email);
}

/** Sends an alert email once per test, kind and key (e.g. a date). */
export async function alertOnce(o: { familyId: string; testId: string; kind: string; key: string; subject: string; html: string }) {
  if (!emailReady()) return false;
  const to = await parentEmails(o.familyId, "alerts");
  if (!to.length) return false;
  const [row] = await db.insert(alertLog).values({ testId: o.testId, kind: o.kind, key: o.key }).onConflictDoNothing().returning({ id: alertLog.id });
  if (!row) return false;
  return sendEmail(to, o.subject, o.html);
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

/** A plain, readable email body. */
export function emailHtml(title: string, lines: string[], link?: { href: string; label: string }) {
  return `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:15px;line-height:1.5;color:#1d1d1b;max-width:560px">
<h2 style="font-size:19px;margin:0 0 12px">${esc(title)}</h2>
${lines.map((l) => `<p style="margin:0 0 10px">${esc(l)}</p>`).join("\n")}
${link ? `<p style="margin:18px 0"><a href="${link.href}" style="background:#2f5d50;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:600">${esc(link.label)}</a></p>` : ""}
<p style="margin:24px 0 0;font-size:12px;color:#777">Quiz Desk · Turn these emails off on the Parent tab.</p>
</div>`;
}

// ---------- browser reminders ----------

export const pushReady = () => !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);

export async function sendPush(userId: string, payload: { title: string; body: string; url: string }) {
  if (!pushReady()) return 0;
  webpush.setVapidDetails(`mailto:${process.env.VAPID_CONTACT || "admin@example.com"}`, process.env.VAPID_PUBLIC_KEY!, process.env.VAPID_PRIVATE_KEY!);
  const subs = await db.select().from(pushSubs).where(eq(pushSubs.userId, userId));
  let sent = 0;
  for (const s of subs) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 6 * 3600 });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await db.delete(pushSubs).where(eq(pushSubs.id, s.id)); // unsubscribed in the browser
      else console.error("push failed", code, e);
    }
  }
  return sent;
}
