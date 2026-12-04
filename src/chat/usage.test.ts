import type { Turn } from "./turns";
import { contextPercent, formatCost, formatTokens, summarizeUsage } from "./usage";

const turn = (usage?: Partial<NonNullable<Turn["usage"]>>): Turn => ({
  status: "done",
  liveThinking: "",
  text: "",
  liveText: "",
  steps: [],
  usage: usage && {
    inputTokens: 0,
    contextWindow: 1_000_000,
    requestInputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    costUsd: 0,
    ...usage,
  },
});

it("sums tokens and cost over turns and takes context from the last finished turn", () => {
  const s = summarizeUsage([
    turn({
      inputTokens: 50_000,
      requestInputTokens: 10,
      cacheReadTokens: 40_000,
      cacheWriteTokens: 9_000,
      outputTokens: 500,
      costUsd: 0.5,
    }),
    turn(),
    turn({
      inputTokens: 172_412,
      requestInputTokens: 5,
      cacheReadTokens: 160_000,
      cacheWriteTokens: 12_000,
      outputTokens: 300,
      costUsd: 0.25,
    }),
    { ...turn(), status: "running" },
  ]);
  expect(s).toEqual({
    contextUsed: 172_412,
    contextWindow: 1_000_000,
    input: 15,
    cacheRead: 200_000,
    cacheWrite: 21_000,
    output: 800,
    total: 221_815,
    costUsd: 0.75,
  });
});

it("turns from before cache tracking count as zero", () => {
  const old = turn({ inputTokens: 100, outputTokens: 5, costUsd: 0.1 });
  old.usage = { inputTokens: 100, contextWindow: 200_000 } as NonNullable<Turn["usage"]>;
  const s = summarizeUsage([old]);
  expect(s?.cacheRead).toBe(0);
  expect(s?.output).toBe(0);
});

it("no finished turns means no summary", () => {
  expect(summarizeUsage([])).toBeNull();
});

it("formats numbers and cost", () => {
  expect(formatTokens(25_289_099)).toBe("25,289,099");
  expect(formatCost(16.04719)).toBe("$16.0472");
});

it("context comes from the last turn that reported a window (not a crash placeholder)", () => {
  const s = summarizeUsage([
    turn({ inputTokens: 150_000, contextWindow: 1_000_000 }),
    turn({ inputTokens: 0, contextWindow: 0 }),
  ]);
  expect(s?.contextUsed).toBe(150_000);
  expect(s?.contextWindow).toBe(1_000_000);
});

it("contextPercent is clamped to 0–100", () => {
  expect(contextPercent({ contextUsed: 2_000_000, contextWindow: 1_000_000 })).toBe(100);
  expect(contextPercent({ contextUsed: 5, contextWindow: 0 })).toBe(0);
});
