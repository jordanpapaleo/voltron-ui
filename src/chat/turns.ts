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
  error?: { message: string; retryable: boolean };
  usage?: {
    /** Context size of the turn's last request. */
    inputTokens: number;
    contextWindow: number;
    /** Uncached input over every request in the turn. */
    requestInputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    outputTokens: number;
    costUsd: number;
  };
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
      return [
        { ...newTurn(undefined, "done"), error: { message: e.message, retryable: e.retryable } },
      ];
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
      t.error = { message: e.message, retryable: e.retryable };
      break;
  }
  next[index] = t;
  return next;
}

export function reduceEvents(events: ChatEvent[], start: Turn[] = []): Turn[] {
  return events.reduce((turns, e) => applyEvent(turns, e), start);
}
