import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { db, classes, teacherProfiles, teacherSamples } from "@/db";
import { requireViewer } from "@/lib/auth";
import { canEditSchedule } from "@/lib/classes";
import { normTeacher } from "@/lib/study/core";
import type { ProfileSummary } from "@/lib/study/ai";
import SampleUpload from "./SampleUpload";

export const dynamic = "force-dynamic";
export const metadata = { title: "Teacher style · Quiz Desk" };

/** A teacher's style profile, built from past tests with answers, and the place to add more. */
export default async function TeacherPage({ searchParams }: { searchParams: Promise<{ class?: string }> }) {
  const viewer = await requireViewer();
  const id = (await searchParams).class || "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [cls] = await db.select().from(classes).where(and(eq(classes.id, id), eq(classes.ownerFamilyId, viewer.familyId)));
  if (!cls || !(await canEditSchedule(viewer, cls.studentId))) notFound();
  const teacher = normTeacher(cls.teacher);
  const [p] = teacher ? await db.select().from(teacherProfiles).where(and(eq(teacherProfiles.ownerFamilyId, viewer.familyId), eq(teacherProfiles.teacher, teacher))) : [];
  const samples = p ? await db.select().from(teacherSamples).where(eq(teacherSamples.profileId, p.id)).orderBy(desc(teacherSamples.createdAt)) : [];
  const prof = (p?.profile || {}) as ProfileSummary;
  const back = viewer.isParent ? `/classes?student=${cls.studentId}&year=${cls.schoolYear}` : `/classes?year=${cls.schoolYear}`;

  return (
    <>
      <section className="stack">
        <Link href={back} className="small muted">← Classes</Link>
        <h1>{cls.teacher ? `${cls.teacher}'s tests` : cls.name}</h1>
        <p className="muted">Add past tests from {cls.name} with the correct answers, or graded tests she got back. Quiz Desk learns how this teacher writes tests, so practice looks like the real thing. It&apos;s a style profile, not training: the tests themselves aren&apos;t kept, and real questions are used only as style examples, never as practice.</p>
      </section>
      {!cls.teacher ? (
        <div className="notice">Add the teacher&apos;s name to this class on the <Link href={back}>Classes</Link> page first.</div>
      ) : (
        <>
          <SampleUpload classId={cls.id} />
          <div className="callout small">Only tests she was given back and is allowed to keep. Never a current exam. Everything stays private to your family.</div>
          {prof.summary ? (
            <section className="sheet stack">
              <div className="spread"><h2>Style profile</h2><span className="small muted">From {p!.sampleCount} test{p!.sampleCount === 1 ? "" : "s"}</span></div>
              <p>{prof.summary}</p>
              <div className="kv">
                {prof.formatMix && <div><span>Format mix</span><span>{prof.formatMix}</span></div>}
                {prof.length && <div><span>Length and points</span><span>{prof.length}</span></div>}
                {prof.recallVsApplication && <div><span>Recall vs. application</span><span>{prof.recallVsApplication}</span></div>}
                {prof.sources && <div><span>Where questions come from</span><span>{prof.sources}</span></div>}
                {prof.vocabulary && <div><span>Vocabulary</span><span>{prof.vocabulary}</span></div>}
                {prof.distractors && <div><span>Wrong answer choices</span><span>{prof.distractors}</span></div>}
              </div>
              {!!prof.wordingHabits?.length && <p className="small"><b>Wording habits:</b> {prof.wordingHabits.join("; ")}</p>}
              {!!prof.costlyTypes?.length && <p className="small"><b>Question types that cost her points:</b> {prof.costlyTypes.join("; ")}. Her plans include more of these.</p>}
            </section>
          ) : (
            <div className="notice">No tests added yet. One or two past tests are enough to start.</div>
          )}
          {samples.length > 0 && (
            <section className="stack">
              <h2>Tests added</h2>
              <div className="sheet" style={{ paddingBlock: 4 }}>
                {samples.map((s) => (
                  <div className="mq" key={s.id}><span>{s.name}</span><span className="small muted">{s.graded ? "Graded · " : ""}{s.createdAt.toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span></div>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </>
  );
}
