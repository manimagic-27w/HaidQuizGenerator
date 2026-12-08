/** Labels shared by pages and API routes (no server imports, so client components can use them). */

export const FORMATS: Record<string, string> = {
  mixed: "Mixed", multiple_choice: "Multiple choice", short_answer: "Short answer", essay: "Essay", vocab: "Vocabulary",
};

export const KIND_LABEL: Record<string, string> = {
  learn: "Learn", mixed: "Mixed practice", practice: "Practice test", review: "Light review",
};
