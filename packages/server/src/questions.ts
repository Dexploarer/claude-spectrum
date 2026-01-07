/**
 * Question detection and extraction utilities
 * Detects when Claude asks questions and extracts the question text
 */

/**
 * Extract question from AskUserQuestion tool input
 * The tool input typically contains a "question" field
 */
export function extractQuestionFromToolInput(
  toolInput: Record<string, unknown> | undefined
): string | null {
  if (!toolInput) {
    return null;
  }

  // Try common field names for question text
  const questionFields = ["question", "prompt", "text", "content", "message"];

  for (const field of questionFields) {
    const value = toolInput[field];
    if (typeof value === "string" && value.length > 0) {
      return value;
    }
  }

  return null;
}

/**
 * Parse questions from response text using heuristics
 * Looks for patterns that indicate questions
 */
export function parseQuestionsFromText(text: string): string[] {
  if (!text || text.length === 0) {
    return [];
  }

  const questions: string[] = [];

  // Split by common sentence delimiters
  const sentences = text.split(/[.!?\n]+/).filter((s) => s.trim().length > 0);

  for (const sentence of sentences) {
    const trimmed = sentence.trim();

    // Check if it's a question (ends with ? or contains question markers)
    if (
      trimmed.endsWith("?") ||
      trimmed.toLowerCase().startsWith("what ") ||
      trimmed.toLowerCase().startsWith("which ") ||
      trimmed.toLowerCase().startsWith("would you ") ||
      trimmed.toLowerCase().startsWith("do you ") ||
      trimmed.toLowerCase().startsWith("can you ") ||
      trimmed.toLowerCase().startsWith("could you ") ||
      trimmed.toLowerCase().startsWith("should ") ||
      trimmed.toLowerCase().startsWith("would ")
    ) {
      // Ensure it's not too long and looks like a real question
      if (trimmed.length > 5 && trimmed.length < 500) {
        // Remove trailing punctuation for cleaner display
        const clean = trimmed.replace(/[?!.]+$/, "").trim();
        if (!questions.includes(clean)) {
          questions.push(clean);
        }
      }
    }
  }

  return questions;
}

/**
 * Main function to detect questions from various sources
 * Priority: tool_input > response text
 */
export function detectQuestions(
  toolName: string | undefined,
  toolInput: Record<string, unknown> | undefined,
  responseText: string | undefined
): string[] {
  const questions: string[] = [];

  // If this is an AskUserQuestion tool, try to extract the question
  if (
    toolName &&
    (toolName === "AskUserQuestion" ||
      toolName === "ask_user" ||
      toolName === "ask_human")
  ) {
    const extracted = extractQuestionFromToolInput(toolInput);
    if (extracted) {
      questions.push(extracted);
    }
  }

  // If we didn't find a question from tool input, try parsing response text
  if (questions.length === 0 && responseText) {
    const parsed = parseQuestionsFromText(responseText);
    questions.push(...parsed);
  }

  // Return unique questions, max 5
  return Array.from(new Set(questions)).slice(0, 5);
}
