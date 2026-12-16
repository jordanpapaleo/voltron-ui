import { reduceEvents } from "./turns";
import type { ChatEvent } from "./types";

// The engine's live-only notice when the chat store can't save (Rust's
// HISTORY_NOT_SAVED). It must never hide a turn's own error.
const notice: ChatEvent = {
  type: "runtimeError",
  message: "Couldn't save chat history: database or disk is full",
  retryable: false,
};
const user: ChatEvent = { type: "userMessage", text: "hi", queued: false, attachments: [] };
const real: ChatEvent = {
  type: "runtimeError",
  message: "Claude Code exited with code 1.",
  retryable: true,
};
const done: ChatEvent = {
  type: "turnFinished",
  inputTokens: 0,
  outputTokens: 0,
  contextWindow: 0,
  costUsd: 0,
  stopped: false,
  requestInputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

describe("the unsaved-history notice", () => {
  it("is added after a turn's real error, which keeps its retry", () => {
    const [turn] = reduceEvents([user, real, done, notice]);
    expect(turn.error).toEqual({
      message: `${real.type === "runtimeError" && real.message}\n\n${notice.type === "runtimeError" && notice.message}`,
      retryable: true,
    });
  });

  it("stays when the real error comes after it, shown after the real error", () => {
    const [turn] = reduceEvents([user, notice, real, done]);
    expect(turn.error).toEqual({
      message: `Claude Code exited with code 1.\n\n${(notice as { message: string }).message}`,
      retryable: true,
    });
  });

  it("is the turn's error when there is no other", () => {
    const [turn] = reduceEvents([user, notice, done]);
    expect(turn.error).toEqual({
      message: (notice as { message: string }).message,
      retryable: false,
    });
  });

  it("leaves ordinary errors replacing each other as before", () => {
    const [turn] = reduceEvents([user, { ...real, message: "first" }, real, done]);
    expect(turn.error?.message).toBe("Claude Code exited with code 1.");
  });

  it("keeps the notice when a later real error replaces the first", () => {
    const later: ChatEvent = { type: "runtimeError", message: "second", retryable: false };
    for (const events of [
      [user, real, notice, later, done],
      [user, notice, real, later, done],
    ]) {
      const [turn] = reduceEvents(events);
      expect(turn.error).toEqual({
        message: `second\n\n${(notice as { message: string }).message}`,
        retryable: false,
      });
    }
  });

  it("shows a repeated notice once", () => {
    const [turn] = reduceEvents([user, notice, real, notice, done]);
    expect(turn.error?.message.match(/Couldn't save chat history/g)).toHaveLength(1);
  });
});
