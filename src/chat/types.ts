// The chat plugin's JSON shapes (camelCase), as `tauri-plugin-voltron-chat`
// sends them. Ported from Forge's generated bindings.

export type ChatStatus = "idle" | "running" | "needsInput" | "error";

export interface Chat {
  id: string;
  /** The app's grouping (Forge: a workspace id). */
  scope: string;
  title: string;
  runtime: string;
  runtimeSessionId: string | null;
  model: string | null;
  /** The model connection the chat last ran on; null = the agent's own login. */
  connection: string | null;
  status: ChatStatus;
  primaryFolder: string | null;
  folders: string[];
  updatedAt: string;
  /** App-specific data (Forge: `prNumber`, `prUrl`, `prState`). */
  extra: Record<string, unknown> | null;
}

export interface Attachment {
  path: string;
  mediaType: string;
  width: number;
  height: number;
}

export type AgentMode = "agent" | "plan" | "ask";

export interface SendOptions {
  model: string | null;
  mode: AgentMode;
  /** The model connection to run on; null is the agent's own login. */
  connection: string | null;
}

export interface McpServer {
  name: string;
  status: string;
}

export type StepKind = "Read" | "Created" | "Edited" | "Terminal" | "Browser" | "Tool";
export type StepStatus = "Done" | "Failed" | "Stopped";

export type ChatEvent =
  | {
      type: "sessionStarted";
      runtimeSessionId: string;
      model: string;
      skills: string[];
      mcpServers: McpServer[];
      tools: string[];
      runtimeVersion: string;
      /** Commands the session accepts after `/` (built-ins, the user's commands, skills). */
      slashCommands: string[];
    }
  | { type: "userMessage"; text: string; queued: boolean; attachments: Attachment[] }
  | { type: "thinkingDelta"; text: string }
  | { type: "thinkingDone"; text: string; durationMs: number }
  | { type: "textDelta"; text: string }
  | { type: "textDone"; text: string }
  | { type: "stepStarted"; stepId: string; kind: StepKind; target: string; toolName: string }
  | {
      type: "stepFinished";
      stepId: string;
      status: StepStatus;
      linesAdded: number;
      linesRemoved: number;
      outputExcerpt: string;
    }
  | {
      type: "turnFinished";
      inputTokens: number;
      outputTokens: number;
      contextWindow: number;
      costUsd: number;
      stopped: boolean;
      /** Input tokens over every request in the turn (uncached part). */
      requestInputTokens: number;
      cacheReadTokens: number;
      cacheWriteTokens: number;
    }
  | { type: "runtimeError"; message: string; retryable: boolean }
  | { type: "messageSteered" };

export interface StoredEvent {
  /** 0 for live-only events (streaming deltas), which are never stored. */
  seq: number;
  at: string;
  event: ChatEvent;
}

/** The agent asked to use a folder the chat doesn't have. */
export interface AccessRequest {
  id: string;
  /** The real folder Allow grants (symlinks resolved). */
  path: string;
  /** The folder as the agent named it; differs from `path` when it went through a symlink. */
  requested?: string;
  /** Set when the folder `requested` led to changed before Allow: where it led then. */
  changedFrom?: string;
  reason: string;
  /** False when the folder doesn't exist (it can't be allowed). */
  exists: boolean;
}

export interface ClaudeStatus {
  installed: boolean;
  path: string | null;
  version: string | null;
  loggedIn: boolean;
  /** e.g. "claude.ai" (subscription) or "apiKey". */
  authMethod: string | null;
  email: string | null;
  plan: string | null;
  loginExpiresAt: string | null;
}

export interface RuntimeModel {
  id: string;
  label: string;
  isDefault: boolean;
}

export interface CodexStatus {
  installed: boolean;
  version: string | null;
  signedIn: boolean;
  /** ChatGPT plan ("plus", "pro", …) or "API key". Never the email. */
  plan: string | null;
  models: RuntimeModel[];
}

export interface AgentsStatus {
  claude: ClaudeStatus;
  codex: CodexStatus;
}

/** Which API an endpoint speaks, and so which agent runs it. */
export type ApiStyle = "anthropic" | "openai";
export type SignIn = "none" | "apiKey" | "bearer";

export interface ConnectionModel {
  id: string;
  label: string;
  contextWindow: number | null;
}

export interface Connection {
  /** Empty when saving a new connection. */
  id: string;
  name: string;
  style: ApiStyle;
  baseUrl: string;
  signIn: SignIn;
  /** The models to offer; empty means everything the endpoint lists. */
  models: ConnectionModel[];
  preset: string | null;
}

/** What the UI sees: never the key, only whether one is saved. */
export interface ConnectionView {
  connection: Connection;
  hasKey: boolean;
  /** Supplied by the app (e.g. Compass's gateway): listed first, never edited or removed. */
  builtin?: boolean;
}

/** An address to test before saving; without `key` the saved key of `id` is used. */
export interface ConnectionDraft {
  id: string | null;
  style: ApiStyle;
  baseUrl: string;
  signIn: SignIn;
  key: string | null;
}

export interface ConnectionCheck {
  reachable: boolean;
  models: ConnectionModel[];
  error: string | null;
}

/** The user's ~/.agents commands and skills (offered in `/` before a session starts). */
export interface AgentsConfig {
  root: string;
  exists: boolean;
  skills: AgentsItem[];
  agents: AgentsItem[];
  commands: AgentsItem[];
  agentsMd: { path: string; imported: boolean } | null;
}

export interface AgentsItem {
  name: string;
  path: string;
  /** "Forge": loaded through the app's plugin, so its name is namespaced `agents:`. */
  source: "ClaudeLink" | "Forge";
}
