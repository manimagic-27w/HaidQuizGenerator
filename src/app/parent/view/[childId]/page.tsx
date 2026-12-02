import Link from "next/link";
import { notFound } from "next/navigation";
import { listStudents, requireParent } from "@/lib/auth";
import StudentHome from "@/components/StudentHome";

export const dynamic = "force-dynamic";
export const metadata = { title: "Child's view · Quiz Desk" };

/** What a child sees on their home screen, for their parent. Only children in the parent's own family. */
export default async function ChildView({ params }: { params: Promise<{ childId: string }> }) {
  const viewer = await requireParent();
  const { childId } = await params;
  const kids = await listStudents(viewer.familyId);
  const kid = kids.find((k) => k.id === childId);
  if (!kid) notFound();
  const first = (k: { name: string; email: string }) => k.name.split(" ")[0] || k.email;

  return (
    <>
      <div className="viewas" role="note">
        <div className="stack" style={{ gap: 2, minWidth: 0 }}>
          <b>You&apos;re seeing what {first(kid)} sees</b>
          <span className="small">Buttons open previews. Nothing you do here is saved to their account.</span>
        </div>
        <div className="row" style={{ gap: 6 }}>
          {kids.filter((k) => k.id !== kid.id).map((k) => <Link key={k.id} className="btn sm" href={`/parent/view/${k.id}`}>See {first(k)}</Link>)}
          <Link className="btn sm primary" href="/parent">Back to Parent</Link>
        </div>
      </div>
      <div className="viewas-frame">
        <StudentHome familyId={viewer.familyId} student={{ id: kid.id, name: kid.name === kid.email ? "" : kid.name }} parentView />
      </div>
    </>
  );
}
