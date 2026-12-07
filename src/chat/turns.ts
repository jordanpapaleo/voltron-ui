/**
 * Folds chat events into turns. The same reducer runs over stored
 * history and live events, so a reloaded chat looks like the live one.
 *
 * Agent events go to the earliest unfinished turn. A message sent while the
 * agent works becomes a "pending" turn (shown as queued): it starts when the
 * running turn finishes, or joins it if the agent takes it mid-turn
 * (`messageSteered`).
 */
import type { Attachment, ChatEvent, StepKind, StepStatus } from "./types";

type EventOf<T extends ChatEvent["type"]> = Extract<ChatEvent, { type: T }>;

/** Token and cost totals of a finished turn: its `turnFinished` event's numbers. */
export type TurnUsage = Omit<EventOf<"turnFinished">, "type" | "stopped">;

/** A turn's error: its `runtimeError` event's message and retryability. */
export type TurnError = Pick<EventOf<"runtimeError">, "message" | "retryable">;

export interface Step {
  id: string;
  kind: StepKind;
  target: string;
  toolName: string;
  status: StepStatus | "running";
  linesAdded: number;
  linesRemoved: number;
  output: string;
}

export interface Turn {
  user?: { text: string; queued: boolean; attachments: Attachment[]; at?: string };
  status: "pending" | "running" | "done";
  thinking?: { text: string; durationMs: number };
  liveThinking: string;
  text: string;
  liveText: string;
  steps: Step[];
  /** What the turn shows: its own error, then any "couldn't save chat history" notice. */
  error?: TurnError;
  /** The turn's own error (the last one the agent or engine reported). */
  ownError?: TurnError;
  /** The engine's live-only notice that history isn't being saved. */
  historyNotice?: string;
  usage?: TurnUsage;
  stopped?: boolean;
  /** Messages sent while it ran that the agent took into this turn. */
  steers?: { text: string; attachments: Attachment[] }[];
}

function newTurn(user: Turn["user"], status: Turn["status"]): Turn {
  return { user, status, liveThinking: "", text: "", liveText: "", steps: [] };
}

function joinText(a: string, b: string) {
  return a ? `${a}\n\n${b}` : b;
}

/** Leads the engine's live-only notice that a chat event couldn't be saved
 * (Rust `supervisor::HISTORY_NOT_SAVED`; keep in sync). */
export const HISTORY_NOT_SAVED = "Couldn't save chat history";

/**
 * A turn's error fields after `e`. The engine's "couldn't save chat history"
 * notice is kept apart from the turn's own error, so neither replaces the
 * other in any order: the turn shows its own error, then the notice, and the
 * own error decides Retry.
 */
function withError(t: Turn, e: TurnError): Pick<Turn, "error" | "ownError" | "historyNotice"> {
  const notice = e.message.startsWith(HISTORY_NOT_SAVED);
  const ownError = notice ? t.ownError : { message: e.message, retryable: e.retryable };
  const historyNotice = notice ? e.message : t.historyNotice;
  const message = [ownError?.message, historyNotice].filter(Boolean).join("\n\n");
  return {
    ownError,
    historyNotice,
    error: { message, retryable: ownError?.retryable ?? false },
  };
}

export function applyEvent(turns: Turn[], e: ChatEvent, at?: string): Turn[] {
  if (e.type === "sessionStarted") return turns;
  if (e.type === "userMessage") {
    const user = { text: e.text, queued: e.queued, attachments: e.attachments, at };
    const busy = turns.some((t) => t.status !== "done");
    return [...turns, newTurn(user, e.queued && busy ? "pending" : "running")];
  }
  if (e.type === "messageSteered") {
    // The first waiting message joined the running turn.
    const queued = turns.findIndex((t) => t.status === "pending");
    const running = turns.findIndex((t) => t.status === "running");
    if (queued < 0 || running < 0) return turns;
    const user = turns[queued].user;
    const steer = { text: user?.text ?? "", attachments: user?.attachments ?? [] };
    const next = turns.filter((_, i) => i !== queued);
    const at = running < queued ? running : running - 1;
    next[at] = { ...next[at], steers: [...(next[at].steers ?? []), steer] };
    return next;
  }
  let index = turns.findIndex((t) => t.status === "running");
  if (index < 0) index = turns.findIndex((t) => t.status === "pending");
  if (index < 0 && e.type === "runtimeError") {
    if (turns.length === 0) {
      return [{ ...newTurn(undefined, "done"), ...withError(newTurn(undefined, "done"), e) }];
    }
    index = turns.length - 1;
  }
  if (index < 0) return turns;
  const next = [...turns];
  const t: Turn = {
    ...next[index],
    status: next[index].status === "pending" ? "running" : next[index].status,
  };
  if (t.user?.queued && t.status === "running") t.user = { ...t.user, queued: false };
  switch (e.type) {
    case "textDelta":
      t.liveText += e.text;
      break;
    case "textDone":
      t.text = joinText(t.text, e.text);
      t.liveText = "";
      break;
    case "thinkingDelta":
      t.liveThinking += e.text;
      break;
    case "thinkingDone":
      t.thinking = { text: e.text, durationMs: Number(e.durationMs) };
      t.liveThinking = "";
      break;
    case "stepStarted":
      t.steps = [
        ...t.steps,
        {
          id: e.stepId,
          kind: e.kind,
          target: e.target,
          toolName: e.toolName,
          status: "running",
          linesAdded: 0,
          linesRemoved: 0,
          output: "",
        },
      ];
      break;
    case "stepFinished":
      t.steps = t.steps.map((s) =>
        s.id === e.stepId
          ? {
              ...s,
              status: e.status,
              linesAdded: e.linesAdded,
              linesRemoved: e.linesRemoved,
              output: e.outputExcerpt,
            }
          : s,
      );
      break;
    case "turnFinished":
      t.status = "done";
      t.stopped = e.stopped;
      t.usage = {
        inputTokens: Number(e.inputTokens),
        contextWindow: Number(e.contextWindow),
        requestInputTokens: Number(e.requestInputTokens ?? 0),
        cacheReadTokens: Number(e.cacheReadTokens ?? 0),
        cacheWriteTokens: Number(e.cacheWriteTokens ?? 0),
        outputTokens: Number(e.outputTokens),
        costUsd: Number(e.costUsd),
      };
      t.liveText = "";
      t.liveThinking = "";
      next[index] = t;
      // The next queued message starts now.
      return next.map((x, i) =>
        i > index &&
        x.status === "pending" &&
        !next.slice(index + 1, i).some((y) => y.status === "pending")
          ? { ...x, status: "running", user: x.user && { ...x.user, queued: false } }
          : x,
      );
    case "runtimeError":
      Object.assign(t, withError(t, e));
      break;
  }
  next[index] = t;
  return next;
}

export function reduceEvents(events: ChatEvent[], start: Turn[] = []): Turn[] {
  return events.reduce((turns, e) => applyEvent(turns, e), start);
}
