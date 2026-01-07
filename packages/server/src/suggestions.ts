import type { PromptHistoryEntry } from "./types.js";

export interface PromptSuggestion {
  text: string;
}

/**
 * Generates 3 prompt suggestions based on previous prompts and outputs
 * Uses keyword extraction and contextual analysis
 * 
 * Note: Enhancement is done via the PromptEnhancement hook in Claude Code,
 * not here. This function only generates suggestion text.
 */
export function generateSuggestions(
  history: PromptHistoryEntry[],
  lastPrompt: string,
  lastOutput: string
): PromptSuggestion[] {
  if (history.length === 0) {
    // No history - return generic suggestions
    return getGenericSuggestions();
  }

  const suggestions: PromptSuggestion[] = [];

  // Suggestion 1: Follow-up based on last output
  const followUpSuggestion = generateFollowUp(lastPrompt, lastOutput);
  if (followUpSuggestion) {
    suggestions.push(followUpSuggestion);
  }

  // Suggestion 2: Variation of previous prompt
  const variationSuggestion = generateVariation(lastPrompt, history);
  if (variationSuggestion) {
    suggestions.push(variationSuggestion);
  }

  // Suggestion 3: Based on common patterns in history
  const patternSuggestion = generateFromPattern(history);
  if (patternSuggestion) {
    suggestions.push(patternSuggestion);
  }

  // Return up to 3 suggestions
  return suggestions.slice(0, 3);
}

/**
 * Generic suggestions when no history exists
 */
function getGenericSuggestions(): PromptSuggestion[] {
  return [
    {
      text: "Continue working on the previous task",
    },
    {
      text: "Fix any issues from the last execution",
    },
    {
      text: "Add improvements and optimizations",
    },
  ];
}

/**
 * Generate a follow-up prompt based on the last output
 */
function generateFollowUp(
  lastPrompt: string,
  lastOutput: string
): PromptSuggestion | null {
  // Extract key topics from last prompt
  const keywords = extractKeywords(lastPrompt);

  if (keywords.length === 0) {
    return null;
  }

  const mainKeyword = keywords[0];

  return {
    text: `Continue with ${mainKeyword}`,
  };
}

/**
 * Generate a variation of the previous prompt
 */
function generateVariation(
  lastPrompt: string,
  history: PromptHistoryEntry[]
): PromptSuggestion | null {
  const keywords = extractKeywords(lastPrompt);

  if (keywords.length === 0) {
    return null;
  }

  // Find if similar prompts exist in history
  const similarPrompts = history.filter((h) =>
    keywords.some((kw) => h.prompt.toLowerCase().includes(kw.toLowerCase()))
  );

  let variation = lastPrompt;

  // If we have similar prompts, create a variation
  if (similarPrompts.length > 0) {
    const variations = ["with tests", "with documentation", "with optimization"];
    const randomVariation =
      variations[Math.floor(Math.random() * variations.length)];
    variation = `${lastPrompt} ${randomVariation}`;
  } else {
    variation = `Refactor and improve: ${lastPrompt}`;
  }

  return {
    text: variation,
  };
}

/**
 * Generate suggestion based on common patterns in history
 */
function generateFromPattern(
  history: PromptHistoryEntry[]
): PromptSuggestion | null {
  if (history.length < 2) {
    return null;
  }

  // Find the most common action type
  const recentHistory = history.slice(-5); // Last 5 prompts
  const keywords = new Map<string, number>();

  recentHistory.forEach((entry) => {
    extractKeywords(entry.prompt).forEach((kw) => {
      keywords.set(kw, (keywords.get(kw) ?? 0) + 1);
    });
  });

  // Get the most common keyword
  let mostCommonKeyword = "";
  let maxCount = 0;

  keywords.forEach((count, keyword) => {
    if (count > maxCount) {
      maxCount = count;
      mostCommonKeyword = keyword;
    }
  });

  if (!mostCommonKeyword || maxCount < 2) {
    return null;
  }

  return {
    text: `Complete the ${mostCommonKeyword} workflow`,
  };
}

/**
 * Extract keywords from a prompt
 * Filters out common words and extracts meaningful terms
 */
function extractKeywords(text: string): string[] {
  const commonWords = new Set([
    "the",
    "a",
    "an",
    "and",
    "or",
    "but",
    "in",
    "on",
    "at",
    "to",
    "for",
    "is",
    "are",
    "was",
    "were",
    "be",
    "been",
    "being",
    "do",
    "does",
    "did",
    "will",
    "would",
    "should",
    "could",
    "can",
    "have",
    "has",
    "had",
    "with",
    "by",
    "from",
    "as",
    "this",
    "that",
    "these",
    "those",
    "i",
    "you",
    "he",
    "she",
    "it",
    "we",
    "they",
    "what",
    "which",
    "who",
    "when",
    "where",
    "why",
    "how",
  ]);

  const words = text
    .toLowerCase()
    .split(/\s+/)
    .filter(
      (word) =>
        word.length > 3 &&
        !commonWords.has(word) &&
        !word.match(/^[^\w]/) &&
        !word.match(/[^\w]$/)
    )
    .slice(0, 5); // Return top 5 keywords

   return Array.from(new Set(words)); // Remove duplicates
}

