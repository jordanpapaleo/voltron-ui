// Which agent and model a chat runs on — a "choice" — and where it comes
// from: the chat's last one, else the app's defaults in order (Forge: the
// workspace's, then the app's). A choice is saved as the key
// `runtime|model|connectionId`.
import type { Runtime } from "../common/types";
import type { AgentMode, Chat, SendOptions } from "./types";

export type { Runtime };

export interface Choice {
  runtime: Runtime;
  model: string | null;
  connection: string | null;
}

export const CLAUDE_DEFAULT: Choice = { runtime: "claude-code", model: null, connection: null };

export const choiceKey = (c: Choice) => `${c.runtime}|${c.model ?? ""}|${c.connection ?? ""}`;

/** A saved key; a bare runtime (the old `defaultRuntime`) works too. */
export function parseChoice(key: string | null | undefined): Choice | null {
  if (!key) return null;
  const [runtime, model, connection] = key.split("|");
  if (runtime !== "claude-code" && runtime !== "codex") return null;
  return { runtime, model: model || null, connection: connection || null };
}

/** The chat's saved choice, else the first default (a choice key) that fits its agent. */
export function resolveChoice(
  chat: Pick<Chat, "runtime" | "model" | "connection"> | undefined,
  ...defaults: (string | null | undefined)[]
): Choice {
  const runtime = chat?.runtime === "codex" ? "codex" : "claude-code";
  if (chat && (chat.model || chat.connection)) {
    return { runtime, model: chat.model, connection: chat.connection };
  }
  for (const key of defaults) {
    const c = parseChoice(key);
    if (c && (!chat || c.runtime === runtime)) return c;
  }
  return { runtime: chat ? runtime : "claude-code", model: null, connection: null };
}

export function toSendOptions(c: Choice, mode: AgentMode): SendOptions {
  return { model: c.model, mode, connection: c.connection };
}
