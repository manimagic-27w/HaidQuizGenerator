import { and, asc, eq } from "drizzle-orm";
import { db, classes } from "@/db";
import { listStudents, requireViewer } from "@/lib/auth";
import { schoolYearOf } from "@/lib/classTerms";
import { addDays, todayET } from "@/lib/study/dates";
import NewTest from "./NewTest";

export const dynamic = "force-dynamic";
export const metadata = { title: "New test · Quiz Desk" };

export default async function NewTestPage({ searchParams }: { searchParams: Promise<{ student?: string }> }) {
  const viewer = await requireViewer();
  const sp = await searchParams;
  const kids = viewer.isParent ? await listStudents(viewer.familyId) : [];
  const studentIds = viewer.isParent ? kids.map((k) => k.id) : [viewer.id];
  const rows = studentIds.length ? await db.select({ id: classes.id, studentId: classes.studentId, name: classes.name, teacher: classes.teacher })
    .from(classes).where(and(eq(classes.ownerFamilyId, viewer.familyId), eq(classes.schoolYear, schoolYearOf()))).orderBy(asc(classes.name)) : [];
  return (
    <>
      <section className="stack">
        <h1>New test</h1>
        <p className="muted">Tell Quiz Desk about the test. Next you&apos;ll add notes, study guides and slides, and it builds a plan of 20-minute sessions.</p>
      </section>
      {viewer.isParent && !kids.length ? (
        <div className="notice">Once a child has signed in, you can set up a test for them.</div>
      ) : (
        <NewTest
          kids={kids.map((k) => ({ id: k.id, name: k.name.split(" ")[0] || k.email }))}
          initialStudent={kids.find((k) => k.id === sp.student)?.id || kids[0]?.id || ""}
          classes={rows.filter((r) => studentIds.includes(r.studentId))}
          minDate={addDays(todayET(), 1)}
        />
      )}
    </>
  );
}
