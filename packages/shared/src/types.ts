// Hook event payload (from Claude Code)
export interface HookPayload {
  session_id: string;
  hook_event_name:
    | "UserPromptSubmit"
    | "PreToolUse"
    | "Stop"
    | "SessionStart"
    | "SessionEnd"
    | "PromptEnhancement";
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  cwd?: string;
  transcript_path?: string;
  user_message?: string;
  assistant_response?: string;
}

// Prompt history entry
export interface PromptHistoryEntry {
  prompt: string;
  output: string;
  timestamp: Date;
}

// Session state tracked by server
export interface Session {
  id: string;
  status: "idle" | "working" | "waiting_for_input";
  lastActivity: Date;
  waitingForInputSince?: Date;
  cwd?: string;
  promptHistory: PromptHistoryEntry[];
  lastPrompt?: string;
  lastOutput?: string;
  lastQuestions?: string[];
}

// Prompt suggestion
export interface PromptSuggestion {
  text: string;
}

// WebSocket messages from server to extension
export type ServerMessage =
  | {
      type: "state";
      blocked: boolean;
      sessions: number;
      working: number;
      waitingForInput: number;
      suggestions?: PromptSuggestion[];
      questions?: string[];
      lastPrompt?: string;
      sessionId?: string;
    }
  | { type: "pong" };

// WebSocket messages from extension to server
export type ClientMessage =
  | { type: "ping" }
  | { type: "subscribe" }
  | { type: "prompt_selected"; sessionId: string; prompt: string };

// Extension storage schema
export interface ExtensionState {
  blockedDomains: string[];
  lastBypassDate: string | null; // ISO date string, e.g. "2025-01-15"
  bypassUntil: number | null; // timestamp when current bypass expires
}

// Default blocked domains
export const DEFAULT_BLOCKED_DOMAINS = ["x.com", "twitter.com"];

// Server configuration
export const DEFAULT_PORT = 8765;
export const SESSION_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes
export const KEEPALIVE_INTERVAL_MS = 20 * 1000; // 20 seconds
