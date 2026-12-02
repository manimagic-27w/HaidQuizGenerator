import Link from "next/link";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db, spellingLists, spellingWords } from "@/db";
import { canSee, requireViewer } from "@/lib/auth";
import AbcOrder from "./AbcOrder";

export const dynamic = "force-dynamic";
export const metadata = { title: "ABC Order · Quiz Desk" };

export default async function AbcPage() {
  const viewer = await requireViewer();
  const all = await db.select().from(spellingLists)
    .where(and(eq(spellingLists.ownerFamilyId, viewer.familyId), eq(spellingLists.archived, false)))
    .orderBy(desc(spellingLists.createdAt));
  const lists = viewer.isParent ? all : all.filter((l) => canSee(l.assignedTo, viewer.id));
  const words = lists.length
    ? await db.select({ listId: spellingWords.listId, word: spellingWords.word }).from(spellingWords)
        .where(inArray(spellingWords.listId, lists.map((l) => l.id))).orderBy(asc(spellingWords.position))
    : [];

  return (
    <>
      <section className="stack">
        <Link href="/" className="small">← Back</Link>
        <h1>ABC Order</h1>
        <p className="muted">Type or paste your words, or load one of your spelling lists. They&apos;ll line up in alphabetical order.</p>
      </section>
      <AbcOrder lists={lists.map((l) => ({ id: l.id, title: l.title, words: words.filter((w) => w.listId === l.id).map((w) => w.word) }))} />
    </>
  );
}
