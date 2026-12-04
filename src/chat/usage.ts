/** Token and cost totals for a chat (the Usage tab). */
import type { Turn } from "./turns";

export interface UsageSummary {
  contextUsed: number;
  contextWindow: number;
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  total: number;
  costUsd: number;
}

/** Totals over every finished turn; context from the last finished one. */
export function summarizeUsage(turns: Turn[]): UsageSummary | null {
  const finished = turns.filter((t) => t.usage);
  if (finished.length === 0) return null;
  // Crash/quit placeholders report no window; use the last real measurement.
  const measured = finished.filter((t) => (t.usage?.contextWindow ?? 0) > 0);
  const last = (measured.at(-1) ?? finished[finished.length - 1]).usage as NonNullable<
    Turn["usage"]
  >;
  const sum = (pick: (u: NonNullable<Turn["usage"]>) => number | undefined) =>
    finished.reduce((n, t) => n + (pick(t.usage as NonNullable<Turn["usage"]>) ?? 0), 0);
  const input = sum((u) => u.requestInputTokens);
  const cacheRead = sum((u) => u.cacheReadTokens);
  const cacheWrite = sum((u) => u.cacheWriteTokens);
  const output = sum((u) => u.outputTokens);
  return {
    contextUsed: last.inputTokens,
    contextWindow: last.contextWindow,
    input,
    cacheRead,
    cacheWrite,
    output,
    total: input + cacheRead + cacheWrite + output,
    costUsd: Math.round(sum((u) => u.costUsd) * 1e6) / 1e6,
  };
}

export const formatTokens = (n: number) => n.toLocaleString("en-US");
export const formatCost = (usd: number) => `$${usd.toFixed(4)}`;

/** Share of the context window in use, 0–100. */
export function contextPercent(u: { contextUsed: number; contextWindow: number }): number {
  if (!u.contextWindow) return 0;
  return Math.max(0, Math.min(100, Math.round((u.contextUsed / u.contextWindow) * 100)));
}
