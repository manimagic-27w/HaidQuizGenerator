// Creates or updates Quiz Desk's tables. Safe to run any number of times.
// Uses Neon's HTTPS driver (the same one the site uses), so it works from any laptop.
// Run with: npm run db:push
import { neon } from "@neondatabase/serverless";

for (const file of [".env.local", ".env"]) {
  try { process.loadEnvFile(file); } catch { /* file not present */ }
}
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("✗ DATABASE_URL is missing. Add a line DATABASE_URL=\"<Neon connection string>\" to .env.local.");
  process.exit(1);
}

// Keep in step with src/db/schema.ts. Every statement must be safe to re-run.
const steps = [
  ["families table", `CREATE TABLE IF NOT EXISTS "families" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "name" text NOT NULL,
    "monthly_limit" integer DEFAULT 20,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL)`],
  ["family_members table", `CREATE TABLE IF NOT EXISTS "family_members" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "family_id" uuid NOT NULL REFERENCES "families"("id") ON DELETE cascade,
    "email" text NOT NULL UNIQUE,
    "user_id" text UNIQUE,
    "role" text NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL)`],
  ["generations table", `CREATE TABLE IF NOT EXISTS "generations" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "family_id" uuid NOT NULL REFERENCES "families"("id") ON DELETE cascade,
    "user_id" text NOT NULL,
    "kind" text NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL)`],
  ["family_members_family_idx", `CREATE INDEX IF NOT EXISTS "family_members_family_idx" ON "family_members" USING btree ("family_id")`],
  ["generations_family_idx", `CREATE INDEX IF NOT EXISTS "generations_family_idx" ON "generations" USING btree ("family_id","created_at")`],
  ["quizzes table", `CREATE TABLE IF NOT EXISTS "quizzes" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "title" text NOT NULL,
    "subject" text DEFAULT '' NOT NULL,
    "created_by" text NOT NULL,
    "archived" boolean DEFAULT false NOT NULL,
    "assigned_to" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "study_notes" text DEFAULT '' NOT NULL,
    "family_id" uuid,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL)`],
  ["quizzes.assigned_to column", `ALTER TABLE "quizzes" ADD COLUMN IF NOT EXISTS "assigned_to" jsonb DEFAULT '[]'::jsonb NOT NULL`],
  ["quizzes.study_notes column", `ALTER TABLE "quizzes" ADD COLUMN IF NOT EXISTS "study_notes" text DEFAULT '' NOT NULL`],
  ["quizzes.family_id column", `ALTER TABLE "quizzes" ADD COLUMN IF NOT EXISTS "family_id" uuid`],
  ["questions table", `CREATE TABLE IF NOT EXISTS "questions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "quiz_id" uuid NOT NULL,
    "position" integer NOT NULL,
    "prompt" text NOT NULL,
    "choices" jsonb NOT NULL,
    "answer_index" integer NOT NULL,
    "explanation" text DEFAULT '' NOT NULL,
    "topic" text DEFAULT '' NOT NULL)`],
  ["questions.topic column", `ALTER TABLE "questions" ADD COLUMN IF NOT EXISTS "topic" text DEFAULT '' NOT NULL`],
  ["attempts table", `CREATE TABLE IF NOT EXISTS "attempts" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "quiz_id" uuid,
    "quiz_title" text NOT NULL,
    "student_id" text NOT NULL,
    "student_name" text DEFAULT '' NOT NULL,
    "status" text DEFAULT 'in_progress' NOT NULL,
    "started_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    "finished_at" timestamp with time zone,
    "away_ms" integer DEFAULT 0 NOT NULL,
    "away_count" integer DEFAULT 0 NOT NULL,
    "idle_ms" integer DEFAULT 0 NOT NULL,
    "sessions" integer DEFAULT 1 NOT NULL,
    "score" integer,
    "total" integer NOT NULL)`],
  ["attempt_answers table", `CREATE TABLE IF NOT EXISTS "attempt_answers" (
    "attempt_id" uuid NOT NULL,
    "position" integer NOT NULL,
    "question_id" uuid,
    "choice" integer,
    "first_choice" integer,
    "changes" integer DEFAULT 0 NOT NULL,
    "ms" integer DEFAULT 0 NOT NULL,
    "visits" integer DEFAULT 0 NOT NULL,
    "correct" boolean,
    CONSTRAINT "attempt_answers_attempt_id_position_pk" PRIMARY KEY("attempt_id","position"))`],
  ...[
    ["attempt_answers_attempt_id_attempts_id_fk", `ALTER TABLE "attempt_answers" ADD CONSTRAINT "attempt_answers_attempt_id_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."attempts"("id") ON DELETE cascade`],
    ["attempt_answers_question_id_questions_id_fk", `ALTER TABLE "attempt_answers" ADD CONSTRAINT "attempt_answers_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."questions"("id") ON DELETE set null`],
    ["attempts_quiz_id_quizzes_id_fk", `ALTER TABLE "attempts" ADD CONSTRAINT "attempts_quiz_id_quizzes_id_fk" FOREIGN KEY ("quiz_id") REFERENCES "public"."quizzes"("id") ON DELETE set null`],
    ["questions_quiz_id_quizzes_id_fk", `ALTER TABLE "questions" ADD CONSTRAINT "questions_quiz_id_quizzes_id_fk" FOREIGN KEY ("quiz_id") REFERENCES "public"."quizzes"("id") ON DELETE cascade`],
  ].map(([name, stmt]) => [`${name}`, `DO $$ BEGIN ${stmt}; EXCEPTION WHEN duplicate_object THEN NULL; END $$`]),
  ["spelling_lists table", `CREATE TABLE IF NOT EXISTS "spelling_lists" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "title" text NOT NULL,
    "created_by" text NOT NULL,
    "archived" boolean DEFAULT false NOT NULL,
    "assigned_to" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL)`],
  ["spelling_words table", `CREATE TABLE IF NOT EXISTS "spelling_words" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "list_id" uuid NOT NULL REFERENCES "spelling_lists"("id") ON DELETE cascade,
    "position" integer NOT NULL,
    "word" text NOT NULL,
    "sentence" text DEFAULT '' NOT NULL,
    "meaning" text DEFAULT '' NOT NULL,
    "tricky" jsonb DEFAULT '[]'::jsonb NOT NULL)`],
  ["spelling_sessions table", `CREATE TABLE IF NOT EXISTS "spelling_sessions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "list_id" uuid REFERENCES "spelling_lists"("id") ON DELETE set null,
    "list_title" text NOT NULL,
    "student_id" text NOT NULL,
    "student_name" text DEFAULT '' NOT NULL,
    "game" text NOT NULL,
    "status" text DEFAULT 'in_progress' NOT NULL,
    "started_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    "finished_at" timestamp with time zone,
    "away_ms" integer DEFAULT 0 NOT NULL,
    "away_count" integer DEFAULT 0 NOT NULL,
    "idle_ms" integer DEFAULT 0 NOT NULL,
    "total" integer NOT NULL)`],
  ["spelling_results table", `CREATE TABLE IF NOT EXISTS "spelling_results" (
    "session_id" uuid NOT NULL REFERENCES "spelling_sessions"("id") ON DELETE cascade,
    "position" integer NOT NULL,
    "word_id" uuid REFERENCES "spelling_words"("id") ON DELETE set null,
    "word" text NOT NULL,
    "first_try" boolean NOT NULL,
    "mistakes" integer DEFAULT 0 NOT NULL,
    "hints" integer DEFAULT 0 NOT NULL,
    "wrong" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "ms" integer DEFAULT 0 NOT NULL,
    CONSTRAINT "spelling_results_session_id_position_pk" PRIMARY KEY("session_id","position"))`],
  ["spelling_words_list_idx", `CREATE INDEX IF NOT EXISTS "spelling_words_list_idx" ON "spelling_words" USING btree ("list_id")`],
  ["spelling_sessions_student_idx", `CREATE INDEX IF NOT EXISTS "spelling_sessions_student_idx" ON "spelling_sessions" USING btree ("student_id")`],
  ["spelling_sessions_list_idx", `CREATE INDEX IF NOT EXISTS "spelling_sessions_list_idx" ON "spelling_sessions" USING btree ("list_id")`],
  ["quizzes.owner_family_id column", `ALTER TABLE "quizzes" ADD COLUMN IF NOT EXISTS "owner_family_id" uuid REFERENCES "families"("id") ON DELETE cascade`],
  ["quizzes_family_idx", `CREATE INDEX IF NOT EXISTS "quizzes_family_idx" ON "quizzes" USING btree ("owner_family_id")`],
  ["attempts.owner_family_id column", `ALTER TABLE "attempts" ADD COLUMN IF NOT EXISTS "owner_family_id" uuid REFERENCES "families"("id") ON DELETE cascade`],
  ["attempts_family_idx", `CREATE INDEX IF NOT EXISTS "attempts_family_idx" ON "attempts" USING btree ("owner_family_id")`],
  ["spelling_lists.owner_family_id column", `ALTER TABLE "spelling_lists" ADD COLUMN IF NOT EXISTS "owner_family_id" uuid REFERENCES "families"("id") ON DELETE cascade`],
  ["spelling_lists_family_idx", `CREATE INDEX IF NOT EXISTS "spelling_lists_family_idx" ON "spelling_lists" USING btree ("owner_family_id")`],
  ["spelling_sessions.owner_family_id column", `ALTER TABLE "spelling_sessions" ADD COLUMN IF NOT EXISTS "owner_family_id" uuid REFERENCES "families"("id") ON DELETE cascade`],
  ["spelling_sessions_family_idx", `CREATE INDEX IF NOT EXISTS "spelling_sessions_family_idx" ON "spelling_sessions" USING btree ("owner_family_id")`],
  ["quizzes.source_quiz_id column", `ALTER TABLE "quizzes" ADD COLUMN IF NOT EXISTS "source_quiz_id" uuid`],
  ["quizzes.made_by_student column", `ALTER TABLE "quizzes" ADD COLUMN IF NOT EXISTS "made_by_student" boolean DEFAULT false NOT NULL`],
  ["one practice quiz per student per quiz", `CREATE UNIQUE INDEX IF NOT EXISTS "quizzes_one_practice_idx" ON "quizzes" ("source_quiz_id","created_by") WHERE "made_by_student"`],
  ["attempt_answers.review_ms column", `ALTER TABLE "attempt_answers" ADD COLUMN IF NOT EXISTS "review_ms" integer DEFAULT 0 NOT NULL`],
  ["attempts_student_idx", `CREATE INDEX IF NOT EXISTS "attempts_student_idx" ON "attempts" USING btree ("student_id")`],
  ["attempts_started_idx", `CREATE INDEX IF NOT EXISTS "attempts_started_idx" ON "attempts" USING btree ("started_at")`],
  ["questions_quiz_idx", `CREATE INDEX IF NOT EXISTS "questions_quiz_idx" ON "questions" USING btree ("quiz_id")`],
  ["classes table", `CREATE TABLE IF NOT EXISTS "classes" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "owner_family_id" uuid NOT NULL REFERENCES "families"("id") ON DELETE cascade,
    "student_id" text NOT NULL,
    "school_year" text NOT NULL,
    "name" text NOT NULL,
    "teacher" text DEFAULT '' NOT NULL,
    "term" text DEFAULT 'year' NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL)`],
  ["classes_student_idx", `CREATE INDEX IF NOT EXISTS "classes_student_idx" ON "classes" USING btree ("owner_family_id","student_id","school_year")`],
];

const sql = neon(url);
try {
  for (const [label, stmt] of steps) {
    await sql.query(stmt);
    console.log(`✓ ${label}`);
  }
  console.log("\nDatabase is up to date.");
} catch (e) {
  console.error(`\n✗ Database update failed: ${e?.message || e}`);
  if (/fetch failed|ENOTFOUND|getaddrinfo/i.test(String(e?.message) + String(e?.cause))) {
    console.error("  Couldn't reach the database host. Check the DATABASE_URL in .env.local (copy it again from Vercel → Storage → your Neon database).");
  } else if (/password authentication|authentication failed/i.test(String(e?.message))) {
    console.error("  The username or password in DATABASE_URL was rejected. Copy the connection string again from Vercel.");
  }
  process.exit(1);
}
