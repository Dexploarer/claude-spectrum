import type { Session, HookPayload, ServerMessage } from "./types.js";
import { SESSION_TIMEOUT_MS, USER_INPUT_TOOLS } from "./types.js";
import { generateSuggestions } from "./suggestions.js";
import { detectQuestions } from "./questions.js";

type StateChangeCallback = (message: ServerMessage) => void;

class SessionState {
  private sessions: Map<string, Session> = new Map();
  private listeners: Set<StateChangeCallback> = new Set();
  private cleanupInterval: NodeJS.Timeout | null = null;

  constructor() {
    // Start cleanup interval for stale sessions
    this.cleanupInterval = setInterval(() => {
      this.cleanupStaleSessions();
    }, 30_000); // Check every 30 seconds
  }

  subscribe(callback: StateChangeCallback): () => void {
    this.listeners.add(callback);
    // Immediately send current state to new subscriber
    callback(this.getStateMessage());
    return () => this.listeners.delete(callback);
  }

  private broadcast(): void {
    const message = this.getStateMessage();
    
    // Try to generate suggestions and include questions if there's a recently idle session with history
    // This is purely additive - if suggestions fail to generate, the normal state is still broadcast
    let messageToSend = message;
    
    for (const [sessionId, session] of this.sessions) {
      // Only generate suggestions for idle sessions that have prompt history
      if (session.status === "idle" && session.lastPrompt && session.lastOutput && session.promptHistory.length > 0) {
        try {
          const suggestions = generateSuggestions(
            session.promptHistory,
            session.lastPrompt,
            session.lastOutput
          );
          
          if (suggestions.length > 0 || session.lastQuestions) {
            const stateUpdate: any = {
              ...message,
              sessionId,
            };
            
            if (suggestions.length > 0) {
              stateUpdate.suggestions = suggestions;
            }
            
            if (session.lastQuestions && session.lastQuestions.length > 0) {
              stateUpdate.questions = session.lastQuestions;
            }
            
            if (session.lastPrompt) {
              stateUpdate.lastPrompt = session.lastPrompt;
            }
            
            messageToSend = stateUpdate as ServerMessage;
            // Only send for one session per broadcast
            break;
          }
        } catch {
          // If suggestion generation fails, just broadcast normal state
          // This ensures the app always works even if suggestions break
        }
      }
    }
    
    for (const listener of this.listeners) {
      listener(messageToSend);
    }
  }

  private getStateMessage(): ServerMessage {
    const sessions = Array.from(this.sessions.values());
    const working = sessions.filter((s) => s.status === "working").length;
    const waitingForInput = sessions.filter(
      (s) => s.status === "waiting_for_input"
    ).length;
    return {
      type: "state",
      blocked: working === 0,
      sessions: sessions.length,
      working,
      waitingForInput,
    };
  }

  handleHook(payload: HookPayload): void {
    const { session_id, hook_event_name } = payload;

    switch (hook_event_name) {
      case "SessionStart":
        this.sessions.set(session_id, {
          id: session_id,
          status: "idle",
          lastActivity: new Date(),
          cwd: payload.cwd,
          promptHistory: [],
          lastQuestions: [],
        });
        console.log("Claude Code session connected");
        break;

      case "SessionEnd":
        this.sessions.delete(session_id);
        console.log("Claude Code session disconnected");
        break;

      case "UserPromptSubmit":
        this.ensureSession(session_id, payload.cwd);
        const promptSession = this.sessions.get(session_id)!;
        promptSession.status = "working";
        promptSession.waitingForInputSince = undefined;
        promptSession.lastActivity = new Date();
        // Store the prompt
        if (payload.user_message) {
          promptSession.lastPrompt = payload.user_message;
        }
        break;

      case "PreToolUse":
        this.ensureSession(session_id, payload.cwd);
        const toolSession = this.sessions.get(session_id)!;
        // Check if this is a user input tool
        if (payload.tool_name && USER_INPUT_TOOLS.includes(payload.tool_name)) {
          toolSession.status = "waiting_for_input";
          toolSession.waitingForInputSince = new Date();
          // Detect and store questions when Claude asks
          const questions = detectQuestions(
            payload.tool_name,
            payload.tool_input,
            payload.assistant_response
          );
          if (questions.length > 0) {
            toolSession.lastQuestions = questions;
          }
        } else if (toolSession.status === "waiting_for_input") {
          // If waiting for input, only reset after 500ms (to ignore immediate tool calls like Edit)
          const elapsed = Date.now() - (toolSession.waitingForInputSince?.getTime() ?? 0);
          if (elapsed > 500) {
            toolSession.status = "working";
            toolSession.waitingForInputSince = undefined;
          }
        } else {
          toolSession.status = "working";
        }
        toolSession.lastActivity = new Date();
        break;

      case "Stop":
        this.ensureSession(session_id, payload.cwd);
        const idleSession = this.sessions.get(session_id)!;
        if (idleSession.status === "waiting_for_input") {
          // If waiting for input, only reset after 500ms (to ignore immediate Stop after AskUserQuestion)
          const elapsed = Date.now() - (idleSession.waitingForInputSince?.getTime() ?? 0);
          if (elapsed > 500) {
            idleSession.status = "idle";
            idleSession.waitingForInputSince = undefined;
          }
        } else {
          idleSession.status = "idle";
        }
        idleSession.lastActivity = new Date();

        // Store prompt and output in history when work completes (for suggestions feature)
        if (idleSession.lastPrompt && payload.assistant_response) {
          idleSession.lastOutput = payload.assistant_response;
          idleSession.promptHistory.push({
            prompt: idleSession.lastPrompt,
            output: payload.assistant_response,
            timestamp: new Date(),
          });
          // Keep only last 20 entries to avoid memory bloat
          if (idleSession.promptHistory.length > 20) {
            idleSession.promptHistory = idleSession.promptHistory.slice(-20);
          }
        }

        this.broadcast();
        break;
    }

    this.broadcast();
  }

  private ensureSession(sessionId: string, cwd?: string): void {
    if (!this.sessions.has(sessionId)) {
      this.sessions.set(sessionId, {
        id: sessionId,
        status: "idle",
        lastActivity: new Date(),
        cwd,
        promptHistory: [],
        lastQuestions: [],
      });
      console.log("Claude Code session connected");
    }
  }

  private cleanupStaleSessions(): void {
    const now = Date.now();
    let removed = 0;

    for (const [id, session] of this.sessions) {
      if (now - session.lastActivity.getTime() > SESSION_TIMEOUT_MS) {
        this.sessions.delete(id);
        removed++;
      }
    }

    if (removed > 0) {
      this.broadcast();
    }
  }

  getStatus(): { blocked: boolean; sessions: Session[] } {
    const sessions = Array.from(this.sessions.values());
    const working = sessions.filter((s) => s.status === "working").length;
    return {
      blocked: working === 0,
      sessions,
    };
  }

  getSelectedPrompt(sessionId: string): string | null {
    const session = this.sessions.get(sessionId);
    if (!session || !session.lastPrompt) {
      return null;
    }
    // Return the prompt and clear it
    const prompt = session.lastPrompt;
    session.lastPrompt = undefined;
    return prompt;
  }

  getEnhancementContext(
    sessionId: string
  ): {
    lastOutput: string | null;
    history: { prompt: string; output: string }[];
  } | null {
    const session = this.sessions.get(sessionId);
    if (!session) {
      return null;
    }

    return {
      lastOutput: session.lastOutput || null,
      history: session.promptHistory.map((entry) => ({
        prompt: entry.prompt,
        output: entry.output,
      })),
    };
  }

  handlePromptSelected(sessionId: string, prompt: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) {
      console.log(`Session ${sessionId} not found for prompt selection`);
      return;
    }

    // Store the selected prompt so Claude Code can retrieve it if needed
    session.lastPrompt = prompt;

    // Broadcast to all connected clients with the prompt info
    const message: ServerMessage = {
      type: "state",
      blocked: false, // Unblock immediately
      sessions: this.sessions.size,
      working: 0,
      waitingForInput: 0,
      sessionId,
      suggestions: [],
    };

    for (const listener of this.listeners) {
      listener(message);
    }

    console.log(`Prompt selected for session ${sessionId}`);
  }

  destroy(): void {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
    }
    this.sessions.clear();
    this.listeners.clear();
  }
}

export const state = new SessionState();
