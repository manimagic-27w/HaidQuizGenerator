import Link from "next/link";
import { and, asc, eq } from "drizzle-orm";
import { db, classes } from "@/db";
import { listStudents, requireViewer } from "@/lib/auth";
import { isSchoolYear, nextSchoolYear, schoolYearOf, type ClassRow } from "@/lib/classTerms";
import ClassSchedule from "./ClassSchedule";

export const dynamic = "force-dynamic";
export const metadata = { title: "Classes · Quiz Desk" };

/** Each child's classes for a school year: class name, teacher, and full year or fall/spring semester. */
export default async function ClassesPage({ searchParams }: { searchParams: Promise<{ student?: string; year?: string }> }) {
  const viewer = await requireViewer();
  const sp = await searchParams;
  const kids = viewer.isParent ? await listStudents(viewer.familyId) : [];
  const first = (k: { name: string; email: string }) => k.name.split(" ")[0] || k.email;

  if (viewer.isParent && !kids.length) {
    return (
      <>
        <h1>Classes</h1>
        <div className="notice">Once a child has signed in, you can set up their classes here. Invite them from the <Link href="/parent">Parent</Link> tab.</div>
      </>
    );
  }

  const kid = viewer.isParent ? kids.find((k) => k.id === sp.student) || kids[0] : null;
  const studentId = kid ? kid.id : viewer.id;
  const current = schoolYearOf();
  const year = isSchoolYear(sp.year) ? sp.year : current;

  const usedYears = await db.selectDistinct({ y: classes.schoolYear }).from(classes)
    .where(and(eq(classes.ownerFamilyId, viewer.familyId), eq(classes.studentId, studentId)));
  const years = [...new Set([current, nextSchoolYear(current), year, ...usedYears.map((r) => r.y)])].sort();

  const rows: ClassRow[] = await db.select({ id: classes.id, name: classes.name, teacher: classes.teacher, term: classes.term }).from(classes)
    .where(and(eq(classes.ownerFamilyId, viewer.familyId), eq(classes.studentId, studentId), eq(classes.schoolYear, year)))
    .orderBy(asc(classes.createdAt));

  const href = (s: string, y: string) => `/classes?${new URLSearchParams({ ...(kid ? { student: s } : {}), ...(y !== current ? { year: y } : {}) })}`;

  return (
    <>
      <section className="stack">
        <h1>{kid ? `${first(kid)}'s classes` : "My classes"}</h1>
        <p className="muted">
          {kid ? "Each class with its teacher, and whether it runs all year or one semester. Your child can edit this list too." : "Add each class, your teacher, and whether it runs all year or one semester."}
        </p>
        {kids.length > 1 && (
          <div className="row" style={{ gap: 6 }}>
            {kids.map((k) => <Link key={k.id} className={`btn sm ${k.id === kid?.id ? "primary" : ""}`} href={href(k.id, year)}>{first(k)}</Link>)}
          </div>
        )}
        <div className="row" style={{ gap: 6 }}>
          <span className="small muted">School year</span>
          {years.map((y) => (
            <Link key={y} className={`btn sm ${y === year ? "primary" : ""}`} href={href(studentId, y)} aria-current={y === year ? "page" : undefined}>
              {y}{y === current ? " (now)" : ""}
            </Link>
          ))}
        </div>
      </section>
      <ClassSchedule key={`${studentId}-${year}`} studentId={studentId} schoolYear={year} rows={rows} />
    </>
  );
}
