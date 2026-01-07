# Prompt Suggestions Feature

## Overview

The Prompt Suggestions feature generates 3 contextual suggestions based on the user's previous prompts and Claude's responses. When Claude Code finishes a task and enters idle state, the blocking modal displays 3 suggestions that the user can select to continue their work. Claude Code then enhances the selected prompt with context before beginning work.

## How It Works

### 1. **Prompt History Tracking**

When Claude Code works on a task:
- The server receives a `UserPromptSubmit` hook with the user's prompt
- Claude processes and generates output
- When Claude stops (`Stop` hook), the prompt and output are stored in session history
- History is limited to the last 20 entries per session to avoid memory bloat

### 2. **Suggestion Generation**

When a session becomes idle, the server generates 3 suggestions based on:

- **Suggestion 1: Follow-up** - Based on keywords from the last prompt, suggests natural next steps
- **Suggestion 2: Variation** - Proposes refinements or additional features to the previous work
- **Suggestion 3: Pattern-based** - Identifies common task patterns in history and suggests continuing that workflow

The suggestions are generated using keyword extraction and contextual analysis from:
- The previous prompt
- Historical patterns in similar prompts
- Frequency analysis of common keywords

### 3. **Prompt Enhancement via Hook**

When the user selects a suggestion:
1. The suggestion text is sent to the server
2. The server stores it for Claude Code to retrieve
3. Claude Code calls the `PromptEnhancement` hook (before beginning work)
4. Claude Code retrieves enhancement context via `/enhancement/:sessionId` endpoint
5. Claude Code uses this context to enhance the prompt with:
   - Context from the previous output
   - Instructions to continue from the previous state
   - Links to relevant previous work
6. Claude Code begins working on the enhanced prompt

### 4. **User Selection Flow**

When the user clicks a suggestion:
1. The suggestion text is sent to the server via WebSocket
2. The server stores it for Claude Code to retrieve
3. The extension unblocks the site
4. Claude Code polls the `/prompt/:sessionId` endpoint and retrieves the suggestion
5. Claude Code calls the `PromptEnhancement` hook with the suggestion
6. Claude Code fetches enhancement context and enhances the prompt
7. The prompt is automatically injected and Claude begins working

## Data Flow

```
┌─────────────────┐
│   Claude Code   │
│   (terminal)    │
└────────┬────────┘
         │
         │ UserPromptSubmit, PreToolUse, Stop hooks
         │ (includes user_message and assistant_response)
         │
         v
┌─────────────────────────┐
│  Blocker Server         │
│ - Tracks history        │
│ - Generates suggestions │
│ - Stores selected prompt│
│ - Provides context via  │
│   /enhancement endpoint │
└────────┬────────────────┘
         │
         │ WebSocket: state + suggestions
         │
         v
┌──────────────────────────┐
│  Chrome Extension        │
│ - Shows suggestion modal │
│ - User selects suggestion│
└────────┬─────────────────┘
         │
         │ WebSocket: prompt_selected
         │
         v
┌────────────────────────────────────────┐
│  Claude Code PromptEnhancement Hook    │
│ - Polls /prompt/:sessionId for prompt  │
│ - Calls GET /enhancement/:sessionId    │
│ - Enhances prompt with context         │
│ - Begins working on enhanced prompt    │
└────────────────────────────────────────┘
```

## API Reference

### Server Events

#### Hook Payload (from Claude Code)
```typescript
interface HookPayload {
  session_id: string;
  hook_event_name: "UserPromptSubmit" | "PreToolUse" | "Stop" | "SessionStart" | "SessionEnd" | "PromptEnhancement";
  user_message?: string;        // The user's prompt (on UserPromptSubmit)
  assistant_response?: string;  // Claude's response (on Stop)
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  cwd?: string;
  transcript_path?: string;
}
```

### WebSocket Messages

#### State with Suggestions (server → extension)
```typescript
{
  type: "state";
  blocked: boolean;
  sessions: number;
  working: number;
  waitingForInput: number;
  suggestions?: PromptSuggestion[];
  sessionId?: string;
}

interface PromptSuggestion {
  text: string;  // Display text (not enhanced yet)
}
```

#### Prompt Selected (extension → server)
```typescript
{
  type: "prompt_selected";
  sessionId: string;
  prompt: string;  // The suggestion text (not yet enhanced)
}
```

### HTTP Endpoints

#### Get Selected Prompt
```
GET /prompt/:sessionId
```

Response:
```json
{
  "prompt": "Continue with testing",
  "sessionId": "session-123"
}
```

#### Get Enhancement Context
```
GET /enhancement/:sessionId
```

Response:
```json
{
  "lastOutput": "Successfully implemented the authentication system...",
  "history": [
    {
      "prompt": "Create a user authentication system",
      "output": "Implemented JWT-based auth with refresh tokens..."
    },
    {
      "prompt": "Add password reset functionality",
      "output": "Added secure password reset via email tokens..."
    }
  ]
}
```

## Integration with Claude Code

To integrate the prompt suggestions feature with Claude Code, you need to:

### 1. **Capture User Message in Hook**

Update the hook to include the user's prompt:

```typescript
// In Claude Code's UserPromptSubmit hook
const payload: HookPayload = {
  session_id: sessionId,
  hook_event_name: "UserPromptSubmit",
  user_message: userPrompt,  // Add this - the user's actual prompt text
  cwd: process.cwd(),
  // ... other fields
};
```

### 2. **Capture Assistant Response in Hook**

Update the Stop hook to include the assistant's response:

```typescript
// In Claude Code's Stop hook
const payload: HookPayload = {
  session_id: sessionId,
  hook_event_name: "Stop",
  assistant_response: lastAssistantMessage,  // Add this - Claude's response
  cwd: process.cwd(),
  // ... other fields
};
```

### 3. **Implement PromptEnhancement Hook**

Before starting work on a new prompt, call the PromptEnhancement hook. This allows Claude Code to enhance a suggestion with context:

```typescript
async function enhanceSelectedPrompt(
  sessionId: string,
  suggestedPrompt: string
): Promise<string> {
  // Send the PromptEnhancement hook to notify the server
  await fetch("http://localhost:8765/hook", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      session_id: sessionId,
      hook_event_name: "PromptEnhancement",
      cwd: process.cwd(),
    }),
  });

  // Get enhancement context
  const contextResponse = await fetch(
    `http://localhost:8765/enhancement/${sessionId}`
  );
  const context = await contextResponse.json();

  // Build enhanced prompt with context
  let enhancedPrompt = suggestedPrompt;

  if (context.lastOutput) {
    const contextLines = context.lastOutput.split("\n").slice(0, 3).join("\n");
    enhancedPrompt += `\n\nContext from previous work:\n${contextLines}`;
  }

  if (context.history && context.history.length > 0) {
    enhancedPrompt += "\n\nPrevious work in this session:";
    context.history.slice(-3).forEach((entry: any) => {
      enhancedPrompt += `\n- Task: ${entry.prompt.substring(0, 50)}...`;
    });
  }

  enhancedPrompt += "\n\nContinue from the previous work and build upon it.";

  return enhancedPrompt;
}

// Use it when a suggestion is selected
const selectedPrompt = await getSelectedPrompt(sessionId);
if (selectedPrompt) {
  const enhanced = await enhanceSelectedPrompt(sessionId, selectedPrompt);
  // Auto-inject the enhanced prompt
  input.setValue(enhanced);
  // Or automatically submit it
  submitPrompt(enhanced);
}
```

### 4. **Poll for Selected Prompt**

Before showing the prompt input, Claude Code polls for a selected suggestion:

```typescript
async function getSelectedPrompt(sessionId: string): Promise<string | null> {
  try {
    const response = await fetch(`http://localhost:8765/prompt/${sessionId}`);
    if (response.ok) {
      const data = await response.json();
      return data.prompt;
    }
  } catch (error) {
    console.error("Failed to get selected prompt:", error);
  }
  return null;
}

// Check periodically or on user input ready
const selectedPrompt = await getSelectedPrompt(sessionId);
if (selectedPrompt) {
  // Enhance and inject
  const enhanced = await enhanceSelectedPrompt(sessionId, selectedPrompt);
  input.setValue(enhanced);
}
```

## Configuration

### Storage

Prompt suggestions are generated locally and stored in server memory only:
- History is lost when the server restarts
- History is limited to 20 entries per session
- No external API calls are made
- Enhancement happens client-side (in Claude Code), not on server

### Customization

To customize suggestion generation, edit `packages/server/src/suggestions.ts`:

```typescript
// Adjust keyword count
.slice(0, 5);  // Top 5 keywords

// Adjust history retention
if (idleSession.promptHistory.length > 20) {  // Change 20
  idleSession.promptHistory = idleSession.promptHistory.slice(-20);
}

// Modify suggestion text templates
const followUp = {
  text: `Continue with ${mainKeyword}`,
};
```

To customize enhancement logic in Claude Code, modify the `enhanceSelectedPrompt` function to add:
- Different context lines from output
- Additional context from git history
- Project-specific metadata
- Custom formatting or instructions

## Future Enhancements

- [ ] Persist history to disk for multi-session learning
- [ ] AI-powered suggestions using Claude API
- [ ] User rating of suggestions for training
- [ ] Context-aware suggestions based on project type
- [ ] Integration with git history for file-based suggestions
- [ ] Configurable suggestion count (not just 3)
- [ ] Advanced enhancement options (templates, styles, etc.)

## Troubleshooting

### Suggestions not appearing
1. Check that `user_message` and `assistant_response` are being sent in hooks
2. Verify the session has valid prompt history
3. Check browser console for errors
4. Ensure server is receiving Stop hooks with `assistant_response`

### Prompt not being injected
1. Verify Claude Code is polling `/prompt/:sessionId`
2. Check that the endpoint returns a 200 status with the prompt
3. Ensure the sessionId matches between extension and server
4. Verify Claude Code calls `PromptEnhancement` hook before enhancement

### Enhancement context missing
1. Check `/enhancement/:sessionId` returns valid JSON
2. Verify the session has prompt history
3. Ensure `lastOutput` is being captured in Stop hooks
4. Check Claude Code is fetching the enhancement context endpoint

### Memory issues
1. History is limited to 20 entries per session
2. Server memory is cleared on restart
3. Old sessions are cleaned up after 5 minutes of inactivity
4. Monitor server logs for session cleanup
