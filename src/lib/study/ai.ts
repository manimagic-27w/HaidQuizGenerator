import Anthropic from "@anthropic-ai/sdk";
import { StudyGuideError } from "@/lib/generate";

/** Every Claude call for study plans. Each one asks for a single tool call and falls back to JSON in text. */

const model = () => process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5";

async function callTool<T>(tool: Anthropic.Tool, content: Anthropic.ContentBlockParam[], maxTokens: number): Promise<T> {
  const client = new Anthropic();
  const msg = await client.messages.create({
    model: model(), max_tokens: maxTokens, tools: [tool], tool_choice: { type: "auto" },
    messages: [{ role: "user", content }],
  });
  const use = msg.content.find((b) => b.type === "tool_use") as Anthropic.ToolUseBlock | undefined;
  let raw: unknown = use?.input;
  if (!raw) {
    const text = msg.content.filter((b) => b.type === "text").map((b) => (b as Anthropic.TextBlock).text).join("\n");
    const s = text.indexOf("{"), e = text.lastIndexOf("}");
    if (s >= 0 && e > s) { try { raw = JSON.parse(text.slice(s, e + 1)); } catch { /* below */ } }
  }
  if (!raw) throw new StudyGuideError(msg.stop_reason === "max_tokens" ? "Claude's answer was cut off. Try fewer materials." : "Claude didn't answer in the expected form. Try again.");
  return raw as T;
}

const str = (v: unknown, max = 2000) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? v as T[] : []);

export type ProfileSummary = {
  summary?: string; formatMix?: string; length?: string; recallVsApplication?: string; wordingHabits?: string[];
  distractors?: string; sources?: string; vocabulary?: string; examples?: string[]; costlyTypes?: string[];
};

function profileText(p: ProfileSummary | null | undefined) {
  if (!p || !p.summary) return "";
  return `<teacher_style>
This teacher's real tests look like this. Match the style:
${p.summary}
- Format mix: ${p.formatMix || "unknown"}
- Length and points: ${p.length || "unknown"}
- Recall vs. application: ${p.recallVsApplication || "unknown"}
- Wording habits: ${(p.wordingHabits || []).join("; ") || "none noted"}
- Wrong answer choices: ${p.distractors || "unknown"}
- Where questions come from: ${p.sources || "unknown"}
- Vocabulary: ${p.vocabulary || "unknown"}
${p.costlyTypes?.length ? `- Question types that cost this student points before: ${p.costlyTypes.join("; ")}. Include more of these.` : ""}
${p.examples?.length ? `Style examples (real questions; imitate the style, never copy them):\n${p.examples.slice(0, 4).map((e) => `  * ${e}`).join("\n")}` : ""}
</teacher_style>`;
}

// ---------- topic map ----------

export type MapTopic = { title: string; summary: string; weight: number; keyPoints: string[]; ordered: boolean; cards: { front: string; back: string }[] };

const mapTool: Anthropic.Tool = {
  name: "save_topic_map",
  description: "Save the topic map and flashcards for the test.",
  input_schema: {
    type: "object",
    properties: {
      subject: { type: "string" },
      not_study_material: { type: "string", description: "Only when the files are not class material: one sentence why." },
      topics: {
        type: "array",
        items: {
          type: "object",
          properties: {
            title: { type: "string", description: "Short topic name, 2-6 words" },
            summary: { type: "string", description: "2-4 sentences covering what to know" },
            weight: { type: "integer", minimum: 1, maximum: 5, description: "How big/important: how much material covers it, raised if the study guide flags it" },
            key_points: { type: "array", items: { type: "string" }, description: "Every testable term (with definition), fact, person, date, formula and process step" },
            ordered: { type: "boolean", description: "True if the topic has events or steps that go in a set order" },
            cards: {
              type: "array",
              items: { type: "object", properties: { front: { type: "string" }, back: { type: "string" } }, required: ["front", "back"] },
              description: "Flashcards: term → definition, or question → short answer",
            },
          },
          required: ["title", "summary", "weight", "key_points", "ordered", "cards"],
        },
      },
    },
    required: ["subject", "topics"],
  },
};

export async function buildTopicMap(blocks: Anthropic.ContentBlockParam[], o: { title: string; subject: string; format: string; note?: string }) {
  const prompt = `An 8th-grade student is preparing for a test: "${o.title}"${o.subject ? ` (${o.subject})` : ""}. Expected format: ${o.format.replace("_", " ")}.
The attached files are her class materials: notes, study guides and slides.${o.note ? `\nHer note: "${o.note}"` : ""}

Read all of them and build a topic map that every study session will be generated from. Deliver it in one call to save_topic_map.
- 4 to 12 topics, in the order the material teaches them. Merge tiny ones; split huge ones.
- key_points must hold everything a test question could ask about, since the files won't be read again.
- weight 1-5: how much material covers the topic; raise it when a study guide says it's on the test or emphasizes it.
- 4 to 12 flashcards per topic, short enough to read at a glance. Use her materials' own wording for definitions.
- Skip anything you can't read clearly. Use only what's in the materials.
If the files are not class material, set not_study_material and leave topics empty.`;
  type Raw = { subject?: string; not_study_material?: string; topics?: { title?: string; summary?: string; weight?: number; key_points?: string[]; ordered?: boolean; cards?: { front?: string; back?: string }[] }[] };
  const raw = await callTool<Raw>(mapTool, [...blocks, { type: "text", text: prompt }], 20000); // above ~21k the SDK requires streaming
  if (raw.not_study_material && !raw.topics?.length) throw new StudyGuideError(`Those files don't look like class material: ${raw.not_study_material}`);
  const topics: MapTopic[] = arr<NonNullable<Raw["topics"]>[number]>(raw.topics).map((t) => ({
    title: str(t.title, 80), summary: str(t.summary, 1200), weight: Math.max(1, Math.min(5, Math.round(Number(t.weight) || 3))),
    keyPoints: arr<string>(t.key_points).map((k) => str(k, 400)).filter(Boolean).slice(0, 60), ordered: !!t.ordered,
    cards: arr<{ front?: string; back?: string }>(t.cards).map((c) => ({ front: str(c.front, 300), back: str(c.back, 500) })).filter((c) => c.front && c.back).slice(0, 20),
  })).filter((t) => t.title).slice(0, 16);
  if (!topics.length) throw new StudyGuideError("Claude couldn't find topics in those files. Check they're readable and try again.");
  return { subject: str(raw.subject, 40), topics };
}

// ---------- session content ----------

export type MCQ = { q: string; choices: string[]; answer: number; explain: string; topicId: string };
export type Worksheet =
  | { type: "match"; topicId: string; pairs: { left: string; right: string }[] }
  | { type: "fill"; topicId: string; items: { before: string; answer: string; after: string; accept: string[] }[]; bank: string[] }
  | { type: "order"; topicId: string; prompt: string; steps: string[] }
  | { type: "short"; topicId: string; items: { prompt: string; expected: string }[] };
export type SessionContent = { worksheets: Worksheet[]; quiz: MCQ[]; check: MCQ[] };

export type TopicForAI = { id: string; title: string; summary: string; keyPoints: string[]; ordered: boolean; misses?: string[] };

const mcqSchema = {
  type: "object",
  properties: {
    question: { type: "string" }, choices: { type: "array", items: { type: "string" }, minItems: 4, maxItems: 4 },
    correct_index: { type: "integer", minimum: 0, maximum: 3 }, explanation: { type: "string" }, topic: { type: "string", description: "Topic id from the list" },
  },
  required: ["question", "choices", "correct_index", "explanation", "topic"],
};
const sessionTool: Anthropic.Tool = {
  name: "save_session",
  description: "Save the exercises for one study session.",
  input_schema: {
    type: "object",
    properties: {
      match: { type: "object", properties: { topic: { type: "string" }, pairs: { type: "array", items: { type: "object", properties: { term: { type: "string" }, meaning: { type: "string" } }, required: ["term", "meaning"] } } } },
      fill: { type: "object", properties: { topic: { type: "string" }, sentences: { type: "array", items: { type: "object", properties: { before: { type: "string" }, answer: { type: "string" }, after: { type: "string" }, also_accept: { type: "array", items: { type: "string" } } }, required: ["before", "answer", "after"] } } } },
      order: { type: "object", properties: { topic: { type: "string" }, prompt: { type: "string" }, steps_in_order: { type: "array", items: { type: "string" } } } },
      short: { type: "object", properties: { topic: { type: "string" }, items: { type: "array", items: { type: "object", properties: { prompt: { type: "string" }, expected: { type: "string", description: "What a full-credit answer includes" } }, required: ["prompt", "expected"] } } } },
      quiz: { type: "array", items: mcqSchema },
      check: { type: "array", items: mcqSchema },
    },
    required: ["quiz", "check"],
  },
};

export async function writeSession(o: {
  kind: string; title: string; format: string; topics: TopicForAI[]; earlier: TopicForAI[];
  worksheets: ("match" | "fill" | "order" | "short")[]; quizCount: number; profile: ProfileSummary | null;
}): Promise<SessionContent> {
  const topicText = (t: TopicForAI) => `<topic id="${t.id}" title="${t.title}">
${t.summary}
Key points:
${t.keyPoints.map((k) => `- ${k}`).join("\n")}${t.misses?.length ? `\nShe has missed these before (test the same ideas from a new angle):\n${t.misses.map((m) => `! ${m}`).join("\n")}` : ""}
</topic>`;
  const want: string[] = [];
  if (o.worksheets.includes("match")) want.push("- match: 6 term/meaning pairs from one topic (short meanings, all distinct).");
  if (o.worksheets.includes("fill")) want.push("- fill: 5 sentences with one key word or short phrase blanked (answer 1-3 words); give also_accept for spelling variants or synonyms.");
  if (o.worksheets.includes("order")) want.push("- order: one set of 4-6 events or steps from a topic that has a set order, listed in the correct order, with a one-line prompt.");
  if (o.worksheets.includes("short")) want.push("- short: 2 short-answer prompts (answerable in 1-2 sentences) with what a full-credit answer includes.");
  const prompt = `You are writing one ~20-minute study session for an 8th grader preparing for "${o.title}" (format: ${o.format.replace("_", " ")}). Session type: ${o.kind}.

Topics for this session:
${o.topics.map(topicText).join("\n")}
${o.earlier.length ? `\nTopics she studied earlier (for the quick check):\n${o.earlier.map((t) => `<topic id="${t.id}" title="${t.title}">${t.keyPoints.slice(0, 12).join(" | ")}</topic>`).join("\n")}` : ""}
${profileText(o.profile)}

Call save_session once with:
${want.join("\n")}
- quiz: ${o.quizCount} multiple-choice questions on this session's topics, spread across them.
- check: ${o.earlier.length ? "3 multiple-choice questions on the earlier topics" : "an empty list"}.
Rules: use only the key points above; 4 choices, one clearly correct, plausible wrong choices; never "All/None of the above" unless the teacher style uses them; 8th-grade wording; one-sentence explanations. Set each item's topic to the topic id.`;
  type RawMCQ = { question?: string; choices?: string[]; correct_index?: number; explanation?: string; topic?: string };
  type Raw = {
    match?: { topic?: string; pairs?: { term?: string; meaning?: string }[] };
    fill?: { topic?: string; sentences?: { before?: string; answer?: string; after?: string; also_accept?: string[] }[] };
    order?: { topic?: string; prompt?: string; steps_in_order?: string[] };
    short?: { topic?: string; items?: { prompt?: string; expected?: string }[] };
    quiz?: RawMCQ[]; check?: RawMCQ[];
  };
  const raw = await callTool<Raw>(sessionTool, [{ type: "text", text: prompt }], 12000);
  const ids = new Set([...o.topics, ...o.earlier].map((t) => t.id));
  const tid = (v: unknown, fallback: string) => (typeof v === "string" && ids.has(v) ? v : fallback);
  const first = o.topics[0]?.id || o.earlier[0]?.id || "";
  const mcqs = (list: RawMCQ[] | undefined, fb: string): MCQ[] => arr<RawMCQ>(list).map((m) => ({
    q: str(m.question, 600), choices: arr<string>(m.choices).map((c) => str(c, 300)).slice(0, 4),
    answer: Number(m.correct_index), explain: str(m.explanation, 600), topicId: tid(m.topic, fb),
  })).filter((m) => m.q && m.choices.length === 4 && m.choices.every(Boolean) && m.answer >= 0 && m.answer <= 3);

  const worksheets: Worksheet[] = [];
  const pairs = arr<{ term?: string; meaning?: string }>(raw.match?.pairs).map((p) => ({ left: str(p.term, 120), right: str(p.meaning, 240) })).filter((p) => p.left && p.right);
  if (o.worksheets.includes("match") && pairs.length >= 3) worksheets.push({ type: "match", topicId: tid(raw.match?.topic, first), pairs: pairs.slice(0, 8) });
  const fills = arr<{ before?: string; answer?: string; after?: string; also_accept?: string[] }>(raw.fill?.sentences)
    .map((f) => ({ before: str(f.before, 400), answer: str(f.answer, 60), after: str(f.after, 400), accept: arr<string>(f.also_accept).map((a) => str(a, 60)).filter(Boolean) }))
    .filter((f) => f.answer && (f.before || f.after));
  if (o.worksheets.includes("fill") && fills.length >= 2) {
    const bank = [...fills.map((f) => f.answer)].sort(() => Math.random() - 0.5);
    worksheets.push({ type: "fill", topicId: tid(raw.fill?.topic, first), items: fills.slice(0, 6), bank });
  }
  const steps = arr<string>(raw.order?.steps_in_order).map((s) => str(s, 200)).filter(Boolean);
  if (o.worksheets.includes("order") && steps.length >= 3) worksheets.push({ type: "order", topicId: tid(raw.order?.topic, first), prompt: str(raw.order?.prompt, 200) || "Put these in order.", steps: steps.slice(0, 7) });
  const shorts = arr<{ prompt?: string; expected?: string }>(raw.short?.items).map((s) => ({ prompt: str(s.prompt, 400), expected: str(s.expected, 600) })).filter((s) => s.prompt && s.expected);
  if (o.worksheets.includes("short") && shorts.length) worksheets.push({ type: "short", topicId: tid(raw.short?.topic, first), items: shorts.slice(0, 3) });

  const quiz = mcqs(raw.quiz, first);
  if (!quiz.length && !worksheets.length) throw new StudyGuideError("The session came back empty. Try again.");
  return { worksheets, quiz, check: mcqs(raw.check, o.earlier[0]?.id || first).slice(0, 3) };
}

// ---------- practice test ----------

const practiceTool: Anthropic.Tool = {
  name: "save_practice_test",
  description: "Save the practice test.",
  input_schema: { type: "object", properties: { questions: { type: "array", items: mcqSchema } }, required: ["questions"] },
};

export async function writePracticeTest(o: { title: string; topics: (TopicForAI & { weight: number })[]; count: number; profile: ProfileSummary | null }): Promise<MCQ[]> {
  const prompt = `Write a full-length practice test for an 8th grader preparing for "${o.title}". It should feel like the real test.

${o.topics.map((t) => `<topic id="${t.id}" title="${t.title}" weight="${t.weight}">
${t.summary}
${t.keyPoints.map((k) => `- ${k}`).join("\n")}${t.misses?.length ? `\nShe has missed: ${t.misses.join(" | ")}` : ""}
</topic>`).join("\n")}
${profileText(o.profile)}

Call save_practice_test with exactly ${o.count} multiple-choice questions. Spread them by topic weight, cover every topic, and include a fair share on what she has missed. 4 choices, one clearly correct; one-sentence explanations; set topic to the topic id.`;
  const raw = await callTool<{ questions?: { question?: string; choices?: string[]; correct_index?: number; explanation?: string; topic?: string }[] }>(practiceTool, [{ type: "text", text: prompt }], 16000);
  const ids = new Set(o.topics.map((t) => t.id));
  const out = arr<{ question?: string; choices?: string[]; correct_index?: number; explanation?: string; topic?: string }>(raw.questions).map((m) => ({
    q: str(m.question, 600), choices: arr<string>(m.choices).map((c) => str(c, 300)).slice(0, 4), answer: Number(m.correct_index),
    explain: str(m.explanation, 600), topicId: typeof m.topic === "string" && ids.has(m.topic) ? m.topic : o.topics[0].id,
  })).filter((m) => m.q && m.choices.length === 4 && m.choices.every(Boolean) && m.answer >= 0 && m.answer <= 3);
  if (out.length < 5) throw new StudyGuideError("The practice test came back incomplete. Try again.");
  return out;
}

// ---------- short answer grading ----------

const gradeTool: Anthropic.Tool = {
  name: "grade_answer",
  description: "Grade one short answer.",
  input_schema: {
    type: "object",
    properties: { points: { type: "integer", minimum: 0, maximum: 2, description: "2 full credit, 1 partly right, 0 wrong or blank" }, feedback: { type: "string", description: "1-2 encouraging sentences: what was right and what was missing" } },
    required: ["points", "feedback"],
  },
};

export async function gradeShort(prompt: string, expected: string, answer: string) {
  if (!answer.trim()) return { points: 0, feedback: "No answer yet. Here's what a full answer includes: " + expected };
  const raw = await callTool<{ points?: number; feedback?: string }>(gradeTool, [{ type: "text", text: `Grade an 8th grader's short answer like a fair teacher. Spelling doesn't matter; the ideas do.
Question: ${prompt}
A full-credit answer includes: ${expected}
Her answer: ${answer.slice(0, 1500)}
Call grade_answer.` }], 600);
  return { points: Math.max(0, Math.min(2, Math.round(Number(raw.points) || 0))), feedback: str(raw.feedback, 500) || "Graded." };
}

// ---------- teacher style profiles ----------

const profileTool: Anthropic.Tool = {
  name: "save_teacher_profile",
  description: "Save the updated teacher style profile.",
  input_schema: {
    type: "object",
    properties: {
      not_a_test: { type: "string", description: "Only if the files are not a test or quiz: one sentence why." },
      summary: { type: "string", description: "2-3 sentences on how this teacher writes tests" },
      format_mix: { type: "string", description: "e.g. 60% multiple choice, 20% matching, 20% short answer" },
      length: { type: "string", description: "Typical number of questions and point values" },
      recall_vs_application: { type: "string" },
      wording_habits: { type: "array", items: { type: "string" } },
      distractors: { type: "string", description: "How wrong answer choices are built" },
      sources: { type: "string", description: "Word-for-word from the study guide, or from class notes" },
      vocabulary: { type: "string", description: "How vocabulary is tested" },
      examples: { type: "array", items: { type: "string" }, description: "4-6 representative real questions, as style examples" },
      costly_types: { type: "array", items: { type: "string" }, description: "Graded tests only: question types the student lost points on" },
      question_count: { type: "integer" },
    },
    required: ["summary"],
  },
};

export async function updateTeacherProfile(blocks: Anthropic.ContentBlockParam[], o: { teacher: string; previous: ProfileSummary | null; graded: boolean }) {
  const prompt = `The attached file(s) are a past test or quiz from ${o.teacher}, an 8th-grade teacher, with the correct answers${o.graded ? ", graded and returned to the student (her marks show which questions she lost points on)" : ""}.
${o.previous?.summary ? `Here is the style profile built from earlier tests; update it with this one (keep what still holds, adjust percentages):\n${JSON.stringify(o.previous)}` : "Build a style profile of how this teacher writes tests."}
Describe the style, not the content. Call save_teacher_profile once.${o.graded ? " Fill costly_types with the question types she lost points on (e.g. 'NOT questions', 'short answers'), merged with any earlier ones." : ""}`;
  type Raw = { not_a_test?: string; summary?: string; format_mix?: string; length?: string; recall_vs_application?: string; wording_habits?: string[]; distractors?: string; sources?: string; vocabulary?: string; examples?: string[]; costly_types?: string[]; question_count?: number };
  const raw = await callTool<Raw>(profileTool, [...blocks, { type: "text", text: prompt }], 4000);
  if (raw.not_a_test && !raw.summary) throw new StudyGuideError(`That doesn't look like a test: ${raw.not_a_test}`);
  const profile: ProfileSummary = {
    summary: str(raw.summary, 800), formatMix: str(raw.format_mix, 300), length: str(raw.length, 200), recallVsApplication: str(raw.recall_vs_application, 300),
    wordingHabits: arr<string>(raw.wording_habits).map((w) => str(w, 160)).filter(Boolean).slice(0, 8), distractors: str(raw.distractors, 300),
    sources: str(raw.sources, 300), vocabulary: str(raw.vocabulary, 300), examples: arr<string>(raw.examples).map((e) => str(e, 400)).filter(Boolean).slice(0, 6),
    costlyTypes: arr<string>(raw.costly_types).map((c) => str(c, 120)).filter(Boolean).slice(0, 6),
  };
  return { profile, questionCount: Number(raw.question_count) || null };
}
