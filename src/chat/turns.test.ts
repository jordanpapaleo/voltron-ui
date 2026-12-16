import { applyEvent, reduceEvents, type Turn } from "./turns";
import type { ChatEvent } from "./types";

const user = (text: string, queued = false): ChatEvent => ({
  type: "userMessage",
  text,
  queued,
  attachments: [],
});
const turnDone = (over: Partial<Extract<ChatEvent, { type: "turnFinished" }>> = {}): ChatEvent => ({
  type: "turnFinished",
  inputTokens: 38000,
  outputTokens: 10,
  contextWindow: 100000,
  costUsd: 0.01,
  stopped: false,
  requestInputTokens: 8,
  cacheReadTokens: 100,
  cacheWriteTokens: 20,
  ...over,
});

it("deltas then TextDone give one text and clear the live text", () => {
  const turns = reduceEvents([
    user("hi"),
    { type: "textDelta", text: "Hel" },
    { type: "textDelta", text: "lo" },
  ]);
  expect(turns[0].liveText).toBe("Hello");
  const done = applyEvent(turns, { type: "textDone", text: "Hello" });
  expect(done[0].text).toBe("Hello");
  expect(done[0].liveText).toBe("");
});

it("pairs step start and finish into one step with status and line counts", () => {
  const turns = reduceEvents([
    user("edit"),
    { type: "stepStarted", stepId: "s1", kind: "Edited", target: "a.ts", toolName: "Edit" },
    {
      type: "stepFinished",
      stepId: "s1",
      status: "Done",
      linesAdded: 3,
      linesRemoved: 1,
      outputExcerpt: "",
    },
  ]);
  expect(turns[0].steps).toEqual([
    {
      id: "s1",
      kind: "Edited",
      target: "a.ts",
      toolName: "Edit",
      status: "Done",
      linesAdded: 3,
      linesRemoved: 1,
      output: "",
    },
  ]);
});

it("a queued message waits, keeps agent events on the running turn, then starts", () => {
  let turns = reduceEvents([
    user("first"),
    { type: "textDelta", text: "working" },
    user("second", true),
  ]);
  expect(turns.map((t) => t.status)).toEqual(["running", "pending"]);
  expect(turns[1].user?.queued).toBe(true);
  turns = applyEvent(turns, { type: "textDone", text: "working" });
  expect(turns[0].text).toBe("working");
  expect(turns[1].text).toBe("");
  turns = applyEvent(turns, turnDone());
  expect(turns.map((t) => t.status)).toEqual(["done", "running"]);
  expect(turns[1].user?.queued).toBe(false);
});

it("TurnFinished stops running and records usage; stopped turns are marked", () => {
  const turns = reduceEvents([user("x"), turnDone({ stopped: true })]);
  expect(turns[0].status).toBe("done");
  expect(turns[0].stopped).toBe(true);
  expect(turns[0].usage).toEqual({
    inputTokens: 38000,
    contextWindow: 100000,
    requestInputTokens: 8,
    cacheReadTokens: 100,
    cacheWriteTokens: 20,
    outputTokens: 10,
    costUsd: 0.01,
  });
});

it("a runtime error with no running turn attaches to the last turn", () => {
  const turns = reduceEvents([
    user("x"),
    turnDone(),
    { type: "runtimeError", message: "Claude Code isn't installed.", retryable: true },
  ]);
  expect(turns[0].error).toEqual({ message: "Claude Code isn't installed.", retryable: true });
});

it("thinking done records text and duration", () => {
  const turns = reduceEvents([user("x"), { type: "thinkingDone", text: "hmm", durationMs: 4200 }]);
  expect(turns[0].thinking).toEqual({ text: "hmm", durationMs: 4200 });
});

it("replaying stored events matches live events (deltas aside)", () => {
  const live: ChatEvent[] = [
    user("a"),
    { type: "textDelta", text: "ok" },
    { type: "textDone", text: "ok" },
    turnDone(),
  ];
  const stored = live.filter((e) => e.type !== "textDelta");
  const strip = (ts: Turn[]) => ts.map(({ liveText: _l, ...rest }) => rest);
  expect(strip(reduceEvents(stored))).toEqual(strip(reduceEvents(live)));
});

it("a crash ends the turn, and a retry's reply lands on the retry", () => {
  const turns = reduceEvents([
    user("build"),
    { type: "stepStarted", stepId: "s", kind: "Terminal", target: "make", toolName: "Bash" },
    {
      type: "stepFinished",
      stepId: "s",
      status: "Failed",
      linesAdded: 0,
      linesRemoved: 0,
      outputExcerpt: "",
    },
    { type: "runtimeError", message: "Claude Code exited with code 1.", retryable: true },
    turnDone(),
    user("try again"),
    { type: "textDone", text: "reply to try again" },
    turnDone(),
  ]);
  expect(turns.map((t) => [t.user?.text, t.status, t.text])).toEqual([
    ["build", "done", ""],
    ["try again", "done", "reply to try again"],
  ]);
  expect(turns[0].error?.message).toMatch(/exited/);
});

it("an error with no turns yet still shows (Claude not installed on a new chat)", () => {
  const turns = reduceEvents([
    { type: "runtimeError", message: "Claude Code isn't installed.", retryable: true },
  ]);
  expect(turns).toHaveLength(1);
  expect(turns[0].error?.message).toMatch(/isn't installed/);
  expect(turns[0].status).toBe("done");
});

it("a steered message leaves the queue and joins the running turn", () => {
  let turns = reduceEvents([
    user("first"),
    { type: "textDelta", text: "working" },
    user("also do B", true),
  ]);
  turns = applyEvent(turns, { type: "messageSteered" }, "2026-12-03T01:00:00Z");
  expect(turns).toHaveLength(1);
  expect(turns[0].status).toBe("running");
  expect(turns[0].steers).toEqual([{ text: "also do B", attachments: [] }]);
  turns = applyEvent(turns, { type: "textDone", text: "did A and B" });
  turns = applyEvent(turns, turnDone());
  expect(turns.map((t) => t.status)).toEqual(["done"]);
  expect(turns[0].text).toBe("did A and B");
});

it("with two queued, a steer takes the first and the second still waits", () => {
  let turns = reduceEvents([user("first"), user("one", true), user("two", true)]);
  turns = applyEvent(turns, { type: "messageSteered" });
  expect(turns.map((t) => t.user?.text)).toEqual(["first", "two"]);
  expect(turns[0].steers?.map((s) => s.text)).toEqual(["one"]);
  expect(turns[1].status).toBe("pending");
});

it("finished turns keep identity across deltas", () => {
  const turns = reduceEvents([
    user("one"),
    { type: "textDone", text: "First" },
    turnDone(),
    user("two"),
    { type: "textDelta", text: "Sec" },
  ]);
  const next = applyEvent(turns, { type: "textDelta", text: "ond" });
  expect(next).not.toBe(turns);
  expect(next[0]).toBe(turns[0]);
  expect(next[1]).not.toBe(turns[1]);
  const finished = applyEvent(next, turnDone());
  expect(finished[0]).toBe(turns[0]);
});
