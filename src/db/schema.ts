import {
  pgTable, uuid, text, integer, boolean, timestamp, jsonb, primaryKey, index, uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const families = pgTable("families", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  // new quizzes + next rounds + spelling lists allowed per calendar month; null = no limit
  monthlyLimit: integer("monthly_limit").default(20),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** One row per person. Added by email; user_id fills in the first time they sign in. One family per person. */
export const familyMembers = pgTable("family_members", {
  id: uuid("id").primaryKey().defaultRandom(),
  familyId: uuid("family_id").notNull().references(() => families.id, { onDelete: "cascade" }),
  email: text("email").notNull().unique(),
  userId: text("user_id").unique(),
  role: text("role", { enum: ["parent", "child"] }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("family_members_family_idx").on(t.familyId)]);

/** Every Claude call that counts toward a family's monthly limit. */
export const generations = pgTable("generations", {
  id: uuid("id").primaryKey().defaultRandom(),
  familyId: uuid("family_id").notNull().references(() => families.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull(),
  kind: text("kind", { enum: ["quiz", "round", "spelling", "practice", "plan", "teacher"] }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("generations_family_idx").on(t.familyId, t.createdAt)]);

export const quizzes = pgTable("quizzes", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerFamilyId: uuid("owner_family_id").references(() => families.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  subject: text("subject").notNull().default(""),
  createdBy: text("created_by").notNull(),
  archived: boolean("archived").notNull().default(false),
  // Clerk user ids of the students who should see this quiz; empty means every student
  assignedTo: jsonb("assigned_to").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  // outline of the original study guide, written when the first quiz was made; later rounds are written from it
  studyNotes: text("study_notes").notNull().default(""),
  // the first quiz in a series of rounds from the same study guide (null on that first quiz itself)
  familyId: uuid("family_id"),
  // the quiz this one was made from (rounds and student practice quizzes)
  sourceQuizId: uuid("source_quiz_id"),
  // a practice quiz a student made for themselves; only one per parent-made quiz
  madeByStudent: boolean("made_by_student").notNull().default(false),
  // a timed practice test written for a study plan; shown inside the plan instead of the quiz list
  testId: uuid("test_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const questions = pgTable("questions", {
  id: uuid("id").primaryKey().defaultRandom(),
  quizId: uuid("quiz_id").notNull().references(() => quizzes.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  prompt: text("prompt").notNull(),
  choices: jsonb("choices").$type<string[]>().notNull(),
  answerIndex: integer("answer_index").notNull(),
  explanation: text("explanation").notNull().default(""),
  topic: text("topic").notNull().default(""),
}, (t) => [index("questions_quiz_idx").on(t.quizId)]);

export const attempts = pgTable("attempts", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerFamilyId: uuid("owner_family_id").references(() => families.id, { onDelete: "cascade" }),
  // kept when a quiz is deleted so results and time stats survive
  quizId: uuid("quiz_id").references(() => quizzes.id, { onDelete: "set null" }),
  quizTitle: text("quiz_title").notNull(),
  studentId: text("student_id").notNull(),
  studentName: text("student_name").notNull().default(""),
  status: text("status", { enum: ["in_progress", "done"] }).notNull().default("in_progress"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  awayMs: integer("away_ms").notNull().default(0),
  awayCount: integer("away_count").notNull().default(0),
  idleMs: integer("idle_ms").notNull().default(0),
  sessions: integer("sessions").notNull().default(1),
  score: integer("score"),
  total: integer("total").notNull(),
}, (t) => [index("attempts_student_idx").on(t.studentId), index("attempts_started_idx").on(t.startedAt)]);

export const attemptAnswers = pgTable("attempt_answers", {
  attemptId: uuid("attempt_id").notNull().references(() => attempts.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  questionId: uuid("question_id").references(() => questions.id, { onDelete: "set null" }),
  choice: integer("choice"),
  firstChoice: integer("first_choice"),
  changes: integer("changes").notNull().default(0),
  ms: integer("ms").notNull().default(0),
  // time spent reading the feedback after checking the answer (ms is time to answer)
  reviewMs: integer("review_ms").notNull().default(0),
  visits: integer("visits").notNull().default(0),
  correct: boolean("correct"),
}, (t) => [primaryKey({ columns: [t.attemptId, t.position] })]);

export type Family = typeof families.$inferSelect;
export type FamilyMember = typeof familyMembers.$inferSelect;
export type Quiz = typeof quizzes.$inferSelect;
export type Question = typeof questions.$inferSelect;
export type Attempt = typeof attempts.$inferSelect;
export type AttemptAnswer = typeof attemptAnswers.$inferSelect;

/* ---------- spelling ---------- */

export const spellingLists = pgTable("spelling_lists", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerFamilyId: uuid("owner_family_id").references(() => families.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  createdBy: text("created_by").notNull(),
  archived: boolean("archived").notNull().default(false),
  assignedTo: jsonb("assigned_to").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const spellingWords = pgTable("spelling_words", {
  id: uuid("id").primaryKey().defaultRandom(),
  listId: uuid("list_id").notNull().references(() => spellingLists.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  word: text("word").notNull(),
  sentence: text("sentence").notNull().default(""),
  meaning: text("meaning").notNull().default(""),
  // indexes of the letters Missing Letters blanks out (the tricky parts)
  tricky: jsonb("tricky").$type<number[]>().notNull().default(sql`'[]'::jsonb`),
}, (t) => [index("spelling_words_list_idx").on(t.listId)]);

export const spellingSessions = pgTable("spelling_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerFamilyId: uuid("owner_family_id").references(() => families.id, { onDelete: "cascade" }),
  listId: uuid("list_id").references(() => spellingLists.id, { onDelete: "set null" }),
  listTitle: text("list_title").notNull(),
  studentId: text("student_id").notNull(),
  studentName: text("student_name").notNull().default(""),
  game: text("game", { enum: ["builder", "missing"] }).notNull(),
  status: text("status", { enum: ["in_progress", "done"] }).notNull().default("in_progress"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  awayMs: integer("away_ms").notNull().default(0),
  awayCount: integer("away_count").notNull().default(0),
  idleMs: integer("idle_ms").notNull().default(0),
  total: integer("total").notNull(),
}, (t) => [index("spelling_sessions_student_idx").on(t.studentId), index("spelling_sessions_list_idx").on(t.listId)]);

export const spellingResults = pgTable("spelling_results", {
  sessionId: uuid("session_id").notNull().references(() => spellingSessions.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  wordId: uuid("word_id").references(() => spellingWords.id, { onDelete: "set null" }),
  word: text("word").notNull(),
  firstTry: boolean("first_try").notNull(),
  mistakes: integer("mistakes").notNull().default(0),
  hints: integer("hints").notNull().default(0),
  // what she got wrong: in Word Builder the letters so far plus the wrong tile ("nes…"); in Missing Letters the whole word as typed
  wrong: jsonb("wrong").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  ms: integer("ms").notNull().default(0),
}, (t) => [primaryKey({ columns: [t.sessionId, t.position] })]);

export type SpellingList = typeof spellingLists.$inferSelect;
export type SpellingWord = typeof spellingWords.$inferSelect;
export type SpellingSession = typeof spellingSessions.$inferSelect;
export type SpellingResult = typeof spellingResults.$inferSelect;

/** A child's class schedule, one row per class per school year. Parents and the child can both edit it. */
export const classes = pgTable("classes", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerFamilyId: uuid("owner_family_id").notNull().references(() => families.id, { onDelete: "cascade" }),
  // Clerk user id of the child
  studentId: text("student_id").notNull(),
  // e.g. "2026-27"
  schoolYear: text("school_year").notNull(),
  name: text("name").notNull(),
  teacher: text("teacher").notNull().default(""),
  // full year, or a fall or spring semester
  term: text("term", { enum: ["year", "fall", "spring"] }).notNull().default("year"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("classes_student_idx").on(t.ownerFamilyId, t.studentId, t.schoolYear)]);

// ---------- study plans ----------

export type TestStatus = "mapping" | "review" | "active" | "paused" | "done";

/** A test a student is preparing for: the date, the materials, and a plan of short sessions. */
export const tests = pgTable("tests", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerFamilyId: uuid("owner_family_id").notNull().references(() => families.id, { onDelete: "cascade" }),
  studentId: text("student_id").notNull(),
  classId: uuid("class_id"),
  title: text("title").notNull(),
  subject: text("subject").notNull().default(""),
  teacher: text("teacher").notNull().default(""),
  // YYYY-MM-DD, US Eastern
  testDate: text("test_date").notNull(),
  // mixed | multiple_choice | short_answer | essay | vocab
  format: text("format").notNull().default("mixed"),
  status: text("status", { enum: ["mapping", "review", "active", "paused", "done"] }).notNull().default("mapping"),
  mapError: text("map_error").notNull().default(""),
  // days of the week she can study (0 = Sunday)
  weekdays: jsonb("weekdays").$type<number[]>().notNull().default(sql`'[0,1,2,3,4,5,6]'::jsonb`),
  offDays: jsonb("off_days").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  sessionsPerDay: integer("sessions_per_day").notNull().default(1),
  parentNote: text("parent_note").notNull().default(""),
  parentNoteAt: timestamp("parent_note_at", { withTimezone: true }),
  // soft approval: the plan runs right away; a parent marks it reviewed
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  grade: integer("grade"),
  gradeStatus: text("grade_status", { enum: ["none", "pending", "approved"] }).notNull().default("none"),
  finalReadiness: integer("final_readiness"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("tests_student_idx").on(t.ownerFamilyId, t.studentId)]);
export type Test = typeof tests.$inferSelect;

/** Notes, guides and slides for a test. Uploads are kept in the database; Drive files are read from Drive. */
export const testMaterials = pgTable("test_materials", {
  id: uuid("id").primaryKey().defaultRandom(),
  testId: uuid("test_id").notNull().references(() => tests.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  source: text("source", { enum: ["upload", "drive"] }).notNull(),
  mediaType: text("media_type").notNull().default(""),
  data: text("data").notNull().default(""),
  driveId: text("drive_id"),
  resourceKey: text("resource_key"),
  bytes: integer("bytes").notNull().default(0),
  addedBy: text("added_by").notNull(),
  // when it was read into the topic map (null = added since)
  mappedAt: timestamp("mapped_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("test_materials_test_idx").on(t.testId)]);

export const testTopics = pgTable("test_topics", {
  id: uuid("id").primaryKey().defaultRandom(),
  testId: uuid("test_id").notNull().references(() => tests.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  title: text("title").notNull(),
  summary: text("summary").notNull().default(""),
  // 1 (small) to 5 (big)
  weight: integer("weight").notNull().default(3),
  keyPoints: jsonb("key_points").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  // whether the topic has steps or events that go in order
  ordered: boolean("ordered").notNull().default(false),
  flag: text("flag", { enum: ["focus", "skip"] }),
  learnedAt: timestamp("learned_at", { withTimezone: true }),
}, (t) => [index("test_topics_test_idx").on(t.testId)]);
export type TestTopic = typeof testTopics.$inferSelect;

/** Flashcards with simple spaced repetition (Leitner boxes). */
export const flashcards = pgTable("flashcards", {
  id: uuid("id").primaryKey().defaultRandom(),
  testId: uuid("test_id").notNull().references(() => tests.id, { onDelete: "cascade" }),
  topicId: uuid("topic_id").notNull().references(() => testTopics.id, { onDelete: "cascade" }),
  front: text("front").notNull(),
  back: text("back").notNull(),
  box: integer("box").notNull().default(0),
  // YYYY-MM-DD when it's next due; null = not introduced yet
  due: text("due"),
  reviews: integer("reviews").notNull().default(0),
  misses: integer("misses").notNull().default(0),
}, (t) => [index("flashcards_test_idx").on(t.testId)]);
export type Flashcard = typeof flashcards.$inferSelect;

export type SessionKind = "learn" | "mixed" | "practice" | "review";
/** One ~20-minute session on the plan. */
export const studySessions = pgTable("study_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  testId: uuid("test_id").notNull().references(() => tests.id, { onDelete: "cascade" }),
  day: text("day").notNull(),
  slot: integer("slot").notNull().default(0),
  kind: text("kind", { enum: ["learn", "mixed", "practice", "review"] }).notNull(),
  topicIds: jsonb("topic_ids").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  status: text("status", { enum: ["planned", "done", "missed"] }).notNull().default("planned"),
  // extra practice: the finished session this redoes (new questions, same topics). Not part of the plan.
  redoOf: uuid("redo_of"),
  // for a missed session: the day its work moved to
  movedTo: text("moved_to"),
  content: jsonb("content"),
  startedAt: timestamp("started_at", { withTimezone: true }),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  activeMs: integer("active_ms").notNull().default(0),
  idleMs: integer("idle_ms").notNull().default(0),
  awayMs: integer("away_ms").notNull().default(0),
  pieces: integer("pieces").notNull().default(0),
  rushed: integer("rushed").notNull().default(0),
  answered: integer("answered").notNull().default(0),
  score: integer("score"),
  total: integer("total"),
  confidence: integer("confidence"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("study_sessions_test_idx").on(t.testId, t.day)]);
export type StudySession = typeof studySessions.$inferSelect;

/** Every graded answer in a plan, by topic: the evidence behind readiness and sticking points. */
export const topicResults = pgTable("topic_results", {
  id: uuid("id").primaryKey().defaultRandom(),
  testId: uuid("test_id").notNull().references(() => tests.id, { onDelete: "cascade" }),
  topicId: uuid("topic_id"),
  sessionId: uuid("session_id"),
  // card | match | fill | order | short | quiz | check | practice
  source: text("source").notNull(),
  itemKey: text("item_key").notNull().default(""),
  prompt: text("prompt").notNull().default(""),
  answer: text("answer").notNull().default(""),
  correct: boolean("correct").notNull(),
  ms: integer("ms").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("topic_results_test_idx").on(t.testId, t.topicId)]);

/** How a teacher writes tests, built by Claude from past tests with answers. One per teacher name per family. */
export const teacherProfiles = pgTable("teacher_profiles", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerFamilyId: uuid("owner_family_id").notNull().references(() => families.id, { onDelete: "cascade" }),
  teacher: text("teacher").notNull(),
  profile: jsonb("profile").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  sampleCount: integer("sample_count").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("teacher_profiles_name_idx").on(t.ownerFamilyId, t.teacher)]);

export const teacherSamples = pgTable("teacher_samples", {
  id: uuid("id").primaryKey().defaultRandom(),
  profileId: uuid("profile_id").notNull().references(() => teacherProfiles.id, { onDelete: "cascade" }),
  studentId: text("student_id").notNull(),
  name: text("name").notNull(),
  graded: boolean("graded").notNull().default(false),
  extracted: jsonb("extracted").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A parent's email choices. No row = both on. */
export const notifyPrefs = pgTable("notify_prefs", {
  userId: text("user_id").primaryKey(),
  alerts: boolean("alerts").notNull().default(true),
  digest: boolean("digest").notNull().default(true),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Alerts already sent, so each goes out once. */
export const alertLog = pgTable("alert_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  testId: uuid("test_id").notNull(),
  kind: text("kind").notNull(),
  key: text("key").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("alert_log_once_idx").on(t.testId, t.kind, t.key)]);

/** Browser notification subscriptions for study reminders. */
export const pushSubs = pgTable("push_subscriptions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id").notNull(),
  endpoint: text("endpoint").notNull().unique(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
