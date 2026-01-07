export {};

const MODAL_ID = "claude-blocker-modal";
const TOAST_ID = "claude-blocker-toast";
const DEFAULT_DOMAINS = ["x.com", "youtube.com"];

// Prompt suggestion
interface PromptSuggestion {
  text: string;
}

// State shape from service worker
interface PublicState {
  serverConnected: boolean;
  sessions: number;
  working: number;
  waitingForInput: number;
  blocked: boolean;
  bypassActive: boolean;
  suggestions?: PromptSuggestion[];
  questions?: string[];
  lastPrompt?: string;
  sessionId?: string;
}

// Track current state so we can re-render if modal gets removed
let lastKnownState: PublicState | null = null;
let shouldBeBlocked = false;
let blockedDomains: string[] = [];
let toastDismissed = false;
let currentSessionId: string | null = null;

// Load domains from storage
function loadDomains(): Promise<string[]> {
  return new Promise((resolve) => {
    chrome.storage.sync.get(["blockedDomains"], (result) => {
      if (result.blockedDomains && Array.isArray(result.blockedDomains)) {
        resolve(result.blockedDomains);
      } else {
        resolve(DEFAULT_DOMAINS);
      }
    });
  });
}

function isBlockedDomain(): boolean {
  const hostname = window.location.hostname.replace(/^www\./, "");
  return blockedDomains.some((d) => hostname === d || hostname.endsWith(`.${d}`));
}

function getModal(): HTMLElement | null {
  return document.getElementById(MODAL_ID);
}

function getShadow(): ShadowRoot | null {
  return getModal()?.shadowRoot ?? null;
}

function createModal(): void {
  if (getModal()) return;

  const container = document.createElement("div");
  container.id = MODAL_ID;
  const shadow = container.attachShadow({ mode: "open" });

  // Use inline styles with bulletproof Arial font (won't change when page loads custom fonts)
  shadow.innerHTML = `
    <div style="all:initial;position:fixed;top:0;left:0;right:0;bottom:0;width:100vw;height:100vh;background:rgba(0,0,0,0.85);backdrop-filter:blur(8px);display:flex;align-items:center;justify-content:center;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5;z-index:2147483647;-webkit-font-smoothing:antialiased;">
      <div style="all:initial;background:#1a1a1a;border:1px solid #333;border-radius:16px;padding:40px;max-width:480px;text-align:center;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5;-webkit-font-smoothing:antialiased;">
        <svg style="width:64px;height:64px;margin-bottom:24px;" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <rect x="3" y="11" width="18" height="11" rx="2" fill="#FFD700" stroke="#B8860B" stroke-width="1"/>
          <path d="M7 11V7a5 5 0 0 1 10 0v4" stroke="#888" stroke-width="2" fill="none"/>
        </svg>
        <div style="color:#fff;font-size:24px;font-weight:bold;margin:0 0 16px;line-height:1.2;">Time to Work</div>
        <div id="message" style="color:#888;font-size:16px;line-height:1.5;margin:0 0 24px;font-weight:normal;">Loading...</div>
        <div style="display:inline-flex;align-items:center;gap:8px;padding:8px 16px;background:#2a2a2a;border-radius:20px;font-size:14px;color:#666;line-height:1;">
          <span id="dot" style="width:8px;height:8px;border-radius:50%;background:#666;flex-shrink:0;"></span>
          <span id="status" style="color:#666;font-size:14px;font-family:Arial,Helvetica,sans-serif;">...</span>
        </div>
        <div id="hint" style="margin-top:24px;font-size:13px;color:#555;line-height:1.4;font-family:Arial,Helvetica,sans-serif;"></div>
        <button id="bypass-btn" style="all:initial;margin-top:24px;padding:12px 24px;background:#333;border:1px solid #444;border-radius:8px;color:#888;font-family:Arial,Helvetica,sans-serif;font-size:13px;cursor:pointer;transition:all 0.2s;">
          Give me 5 minutes (1x per day)
        </button>
      </div>
    </div>
  `;

  // Wire up bypass button
  const bypassBtn = shadow.getElementById("bypass-btn");
  if (bypassBtn) {
    // Check if already used today
    chrome.runtime.sendMessage({ type: "GET_BYPASS_STATUS" }, (status) => {
      if (status?.usedToday) {
        bypassBtn.textContent = "Bypass already used today";
        (bypassBtn as HTMLButtonElement).disabled = true;
        bypassBtn.style.opacity = "0.5";
        bypassBtn.style.cursor = "not-allowed";
      }
    });

    bypassBtn.addEventListener("click", () => {
      chrome.runtime.sendMessage({ type: "ACTIVATE_BYPASS" }, (response) => {
        if (response?.success) {
          removeModal();
        } else if (response?.reason) {
          bypassBtn.textContent = response.reason;
          (bypassBtn as HTMLButtonElement).disabled = true;
          bypassBtn.style.opacity = "0.5";
          bypassBtn.style.cursor = "not-allowed";
        }
      });
    });

    // Hover effect
    bypassBtn.addEventListener("mouseenter", () => {
      if (!(bypassBtn as HTMLButtonElement).disabled) {
        bypassBtn.style.background = "#444";
        bypassBtn.style.color = "#aaa";
      }
    });
    bypassBtn.addEventListener("mouseleave", () => {
      bypassBtn.style.background = "#333";
      bypassBtn.style.color = "#888";
    });
  }

  // Add questions container placeholder
  const questionsContainer = document.createElement("div");
  questionsContainer.id = "questions-container";
  shadow.appendChild(questionsContainer);

  // Add suggestions container placeholder
  const suggestionsContainer = document.createElement("div");
  suggestionsContainer.id = "suggestions-container";
  shadow.appendChild(suggestionsContainer);

  // Add custom prompt container
  const customPromptContainer = document.createElement("div");
  customPromptContainer.id = "custom-prompt-container";
  shadow.appendChild(customPromptContainer);

  // Mount to documentElement (html) instead of body - more resilient to React hydration
  document.documentElement.appendChild(container);
}

function removeModal(): void {
  getModal()?.remove();
}

function getToast(): HTMLElement | null {
  return document.getElementById(TOAST_ID);
}

function showToast(): void {
  if (getToast() || toastDismissed) return;

  const container = document.createElement("div");
  container.id = TOAST_ID;
  const shadow = container.attachShadow({ mode: "open" });

  shadow.innerHTML = `
    <div style="all:initial;position:fixed;bottom:24px;right:24px;background:#1a1a1a;border:1px solid #333;border-radius:12px;padding:16px 20px;font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#fff;z-index:2147483647;display:flex;align-items:center;gap:12px;box-shadow:0 4px 12px rgba(0,0,0,0.3);-webkit-font-smoothing:antialiased;">
      <span style="font-size:18px;">💬</span>
      <span>Claude has a question for you!</span>
      <button id="dismiss" style="all:initial;margin-left:8px;padding:4px 8px;background:#333;border:none;border-radius:6px;color:#888;font-family:Arial,Helvetica,sans-serif;font-size:12px;cursor:pointer;">Dismiss</button>
    </div>
  `;

  const dismissBtn = shadow.getElementById("dismiss");
  dismissBtn?.addEventListener("click", () => {
    toastDismissed = true;
    removeToast();
  });

  document.documentElement.appendChild(container);
}

function removeToast(): void {
  getToast()?.remove();
}

// Watch for our modal being removed by the page and re-add it
function setupMutationObserver(): void {
  const observer = new MutationObserver(() => {
    if (shouldBeBlocked && !getModal()) {
      // Modal was removed but should exist - re-create it
      createModal();
      if (lastKnownState) {
        renderState(lastKnownState);
      }
    }
  });

  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
}

function setDotColor(dot: HTMLElement, color: "green" | "red" | "gray"): void {
  const colors = {
    green: "background:#22c55e;box-shadow:0 0 8px #22c55e;",
    red: "background:#ef4444;box-shadow:0 0 8px #ef4444;",
    gray: "background:#666;box-shadow:none;",
  };
  dot.style.cssText = `width:8px;height:8px;border-radius:50%;flex-shrink:0;${colors[color]}`;
}

function renderSuggestions(
  suggestions: PromptSuggestion[],
  sessionId: string
): void {
  const shadow = getShadow();
  if (!shadow) return;

  const container = shadow.getElementById("suggestions-container");
  if (!container) return;

  // Clear previous content
  container.innerHTML = "";

  if (suggestions.length === 0) {
    return;
  }

  container.style.cssText =
    "margin-top:24px;display:flex;flex-direction:column;gap:12px;";

  suggestions.forEach((suggestion, index) => {
    const btn = document.createElement("button");
    btn.style.cssText =
      "all:initial;width:100%;padding:12px 16px;background:#2a2a2a;border:1px solid #444;border-radius:8px;color:#aaa;font-family:Arial,Helvetica,sans-serif;font-size:13px;cursor:pointer;transition:all 0.2s;text-align:left;line-height:1.4;";
    btn.textContent = `${index + 1}. ${suggestion.text}`;

    btn.addEventListener("mouseenter", () => {
      btn.style.background = "#333";
      btn.style.borderColor = "#555";
      btn.style.color = "#fff";
    });

    btn.addEventListener("mouseleave", () => {
      btn.style.background = "#2a2a2a";
      btn.style.borderColor = "#444";
      btn.style.color = "#aaa";
    });

    btn.addEventListener("click", () => {
      // Populate the custom input field with suggestion
      if ((window as any).__populatePromptInput) {
        (window as any).__populatePromptInput(suggestion.text);
      }
    });

    container.appendChild(btn);
  });
}

function renderQuestions(questions: string[]): void {
  const shadow = getShadow();
  if (!shadow) return;

  const container = shadow.getElementById("questions-container");
  if (!container) return;

  // Clear previous content
  container.innerHTML = "";

  if (!questions || questions.length === 0) {
    return;
  }

  container.style.cssText = "margin-bottom:24px;";

  const title = document.createElement("div");
  title.style.cssText =
    "color:#888;font-size:12px;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:12px;font-weight:600;";
  title.textContent = "Claude asked:";
  container.appendChild(title);

  questions.forEach((question) => {
    const card = document.createElement("div");
    card.style.cssText =
      "background:#2a2a2a;border:1px solid #444;border-radius:8px;padding:12px 16px;margin-bottom:8px;color:#bbb;font-size:13px;line-height:1.5;";
    card.textContent = question;
    container.appendChild(card);
  });
}

function buildT3ChatPrompt(
  lastPrompt: string | undefined,
  questions: string[] | undefined
): string {
  let prompt = `You are helping a developer get clarity on a Claude Code task.

App Context: Claude Blocker - A productivity tool that blocks distracting websites when Claude Code is not actively working

Current Task:
${lastPrompt || "No task information available"}`;

  if (questions && questions.length > 0) {
    prompt += "\n\nClaude Asked:\n";
    questions.forEach((q) => {
      prompt += `• ${q}\n`;
    });
  }

  prompt +=
    "\n\nPlease help me gain clarity on the next steps and best approach.";

  return prompt;
}

function openT3Chat(
  lastPrompt: string | undefined,
  questions: string[] | undefined
): void {
  const prompt = buildT3ChatPrompt(lastPrompt, questions);
  const encodedPrompt = encodeURIComponent(prompt);
  const url = `https://t3.chat/?prompt=${encodedPrompt}`;
  window.open(url, "_blank");
}

function renderCustomPromptInput(): void {
  const shadow = getShadow();
  if (!shadow) return;

  const container = shadow.getElementById("custom-prompt-container");
  if (!container) return;

  container.style.cssText = "margin-top:24px;";

  const label = document.createElement("div");
  label.style.cssText =
    "color:#888;font-size:12px;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:8px;font-weight:600;";
  label.textContent = "Or enter custom prompt:";
  container.appendChild(label);

  const wrapper = document.createElement("div");
  wrapper.style.cssText = "position:relative;";

  const input = document.createElement("textarea");
  input.id = "custom-prompt-input";
  input.placeholder = "Type your own prompt here...";
  input.style.cssText =
    "width:100%;padding:10px 12px;background:#2a2a2a;border:1px solid #444;border-radius:8px;color:#aaa;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.4;resize:none;height:80px;box-sizing:border-box;";
  input.maxLength = 500;

  const counter = document.createElement("div");
  counter.id = "char-counter";
  counter.style.cssText =
    "position:absolute;bottom:8px;right:12px;color:#666;font-size:11px;";
  counter.textContent = "0/500";

  // Update counter as user types
  input.addEventListener("input", () => {
    const len = input.value.length;
    counter.textContent = `${len}/500`;
    // Color change based on usage
    if (len > 400) {
      counter.style.color = "#ff6b6b";
    } else if (len > 250) {
      counter.style.color = "#ffa94d";
    } else {
      counter.style.color = "#666";
    }
  });

  // Populate input when suggestion is clicked
  (window as any).__populatePromptInput = (text: string) => {
    input.value = text;
    const event = new Event("input", { bubbles: true });
    input.dispatchEvent(event);
    input.focus();
  };

  wrapper.appendChild(input);
  wrapper.appendChild(counter);
  container.appendChild(wrapper);

  const submitBtn = document.createElement("button");
  submitBtn.id = "start-working-btn";
  submitBtn.textContent = "Start Working";
  submitBtn.style.cssText =
    "all:initial;width:100%;margin-top:12px;padding:12px 24px;background:#333;border:1px solid #444;border-radius:8px;color:#aaa;font-family:Arial,Helvetica,sans-serif;font-size:13px;cursor:pointer;transition:all 0.2s;font-weight:600;";

  submitBtn.addEventListener("mouseenter", () => {
    submitBtn.style.background = "#444";
    submitBtn.style.borderColor = "#555";
    submitBtn.style.color = "#fff";
  });

  submitBtn.addEventListener("mouseleave", () => {
    submitBtn.style.background = "#333";
    submitBtn.style.borderColor = "#444";
    submitBtn.style.color = "#aaa";
  });

  submitBtn.addEventListener("click", () => {
    const customPrompt = input.value.trim();
    if (!customPrompt) {
      return;
    }

    if (currentSessionId) {
      chrome.runtime.sendMessage(
        {
          type: "PROMPT_SELECTED",
          sessionId: currentSessionId,
          prompt: customPrompt,
        },
        (response) => {
          if (response?.success) {
            removeModal();
          }
        }
      );
    }
  });

  container.appendChild(submitBtn);

  // Add T3 Chat clarity link
  const clarityLink = document.createElement("a");
  clarityLink.href = "#";
  clarityLink.style.cssText =
    "display:block;text-align:center;margin-top:16px;color:#666;font-size:12px;text-decoration:none;transition:color 0.2s;cursor:pointer;";
  clarityLink.textContent = "Get clarity with T3 Chat";

  clarityLink.addEventListener("mouseenter", () => {
    clarityLink.style.color = "#aaa";
  });

  clarityLink.addEventListener("mouseleave", () => {
    clarityLink.style.color = "#666";
  });

  clarityLink.addEventListener("click", (e) => {
    e.preventDefault();
    if (lastKnownState) {
      openT3Chat(lastKnownState.lastPrompt, lastKnownState.questions);
    }
  });

  container.appendChild(clarityLink);
}

function renderState(state: PublicState): void {
  const shadow = getShadow();
  if (!shadow) return;

  const message = shadow.getElementById("message");
  const dot = shadow.getElementById("dot");
  const status = shadow.getElementById("status");
  const hint = shadow.getElementById("hint");
  if (!message || !dot || !status || !hint) return;

  if (!state.serverConnected) {
    message.textContent = "Server offline. Start the blocker server to continue.";
    setDotColor(dot, "red");
    status.textContent = "Server Offline";
    hint.innerHTML = `Run <span style="background:#2a2a2a;padding:2px 8px;border-radius:4px;font-family:ui-monospace,monospace;font-size:12px;">npx claude-blocker</span> to start`;
  } else if (state.sessions === 0) {
    message.textContent = "No Claude Code sessions detected.";
    setDotColor(dot, "green");
    status.textContent = "Waiting for Claude Code";
    hint.textContent = "Open a terminal and start Claude Code";
  } else {
    message.textContent = "Your job finished!";
    setDotColor(dot, "green");
    status.textContent = `${state.sessions} session${state.sessions > 1 ? "s" : ""} idle`;
    hint.textContent = state.suggestions && state.suggestions.length > 0
      ? "Select a suggestion or type a new prompt in Claude Code"
      : "Type a prompt in Claude Code to unblock";
  }

  // Render questions if any were asked
  if (state.questions && state.questions.length > 0) {
    renderQuestions(state.questions);
  }

  // Always render custom prompt input
  if (state.sessionId) {
    currentSessionId = state.sessionId;
    renderCustomPromptInput();
  }

  // Render suggestions if available
  if (state.suggestions && state.suggestions.length > 0 && state.sessionId) {
    renderSuggestions(state.suggestions, state.sessionId);
  }
}

function renderError(): void {
  const shadow = getShadow();
  if (!shadow) return;

  const message = shadow.getElementById("message");
  const dot = shadow.getElementById("dot");
  const status = shadow.getElementById("status");
  const hint = shadow.getElementById("hint");
  if (!message || !dot || !status || !hint) return;

  message.textContent = "Cannot connect to extension.";
  setDotColor(dot, "red");
  status.textContent = "Extension Error";
  hint.textContent = "Try reloading the extension";
}

// Handle state updates from service worker
function handleState(state: PublicState): void {
  lastKnownState = state;

  if (!isBlockedDomain()) {
    shouldBeBlocked = false;
    removeModal();
    removeToast();
    return;
  }

  // Show toast notification when Claude has a question (non-blocking)
  if (state.waitingForInput > 0) {
    showToast();
  } else {
    toastDismissed = false; // Reset so next question can show toast
    removeToast();
  }

  // Show blocking modal when truly idle
  if (state.blocked) {
    shouldBeBlocked = true;
    createModal();
    renderState(state);
  } else {
    shouldBeBlocked = false;
    removeModal();
  }
}

// Request state from service worker
function requestState(): void {
  chrome.runtime.sendMessage({ type: "GET_STATE" }, (response) => {
    if (chrome.runtime.lastError || !response) {
      // Service worker not ready, retry
      setTimeout(requestState, 500);
      createModal();
      renderError();
      return;
    }
    handleState(response);
  });
}

// Listen for broadcasts from service worker
chrome.runtime.onMessage.addListener((message) => {
  if (message.type === "STATE") {
    handleState(message);
  }
  if (message.type === "DOMAINS_UPDATED") {
    blockedDomains = message.domains;
    // Re-evaluate if we should be blocked
    if (lastKnownState) {
      handleState(lastKnownState);
    }
  }
});

// Initialize
async function init(): Promise<void> {
  blockedDomains = await loadDomains();

  if (isBlockedDomain()) {
    setupMutationObserver();
    createModal();
    requestState();
  }
}

init();
