import { and, eq } from "drizzle-orm";
import { db, familyMembers } from "@/db";
import type { Viewer } from "@/lib/auth";

export * from "@/lib/classTerms";
import { TERMS, type Term } from "@/lib/classTerms";

/** Parents can edit any child in their family; a child can edit only their own schedule. */
export async function canEditSchedule(viewer: Viewer & { familyId: string }, studentId: string): Promise<boolean> {
  if (!viewer.isParent) return viewer.id === studentId;
  const [kid] = await db.select({ id: familyMembers.id }).from(familyMembers)
    .where(and(eq(familyMembers.familyId, viewer.familyId), eq(familyMembers.userId, studentId), eq(familyMembers.role, "child")));
  return !!kid;
}

/** Cleans a class from a request body, or returns an error message. */
export function parseClass(b: Record<string, unknown>): { name: string; teacher: string; term: Term } | string {
  const name = typeof b.name === "string" ? b.name.trim().replace(/\s+/g, " ") : "";
  const teacher = typeof b.teacher === "string" ? b.teacher.trim().replace(/\s+/g, " ") : "";
  const term = b.term as Term;
  if (!name) return "Enter the class name.";
  if (name.length > 80 || teacher.length > 80) return "Keep the class and teacher names under 80 characters.";
  if (!(term in TERMS)) return "Choose full year, fall or spring.";
  return { name, teacher, term };
}
