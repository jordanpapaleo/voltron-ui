// Usage: a chat's context window and token/cost totals, and Compact.
// Ported from Forge's Usage tab.
import { useEffect, useMemo, useRef } from "react";
import { resolveChoice, toSendOptions } from "./models";
import { type ChatStore, useChat } from "./store";
import type { Turn } from "./turns";
import type { SendOptions } from "./types";
import { contextPercent, formatCost, formatTokens, summarizeUsage } from "./usage";

type ErrorReporter = (message: string, error?: unknown) => void;

export interface UsageViewProps {
  store: ChatStore;
  chatId: string;
  onError?: ErrorReporter;
  /** Options for the `/compact` send; default the chat's own model, in agent mode. */
  sendOptions?: (chatId: string) => SendOptions;
}

const EMPTY: Turn[] = [];
const logError: ErrorReporter = (message, error) => console.error(message, error);

function Row({
  label,
  value,
  strong,
  indent,
}: {
  label: string;
  value: string;
  strong?: boolean;
  indent?: boolean;
}) {
  return (
    <div
      className={`flex items-center justify-between py-1 ${indent ? "pl-4 vt-muted" : ""} ${strong ? "font-semibold" : ""}`}
    >
      <span>{label}</span>
      <span className="font-mono">{value}</span>
    </div>
  );
}

export function UsageView({ store, chatId, onError = logError, sendOptions }: UsageViewProps) {
  const state = useChat(store, chatId);
  const turns = state?.turns ?? EMPTY;
  const report = useRef(onError);
  report.current = onError;
  useEffect(() => {
    store.load(chatId).catch((e) => report.current("Couldn't load the chat", e));
  }, [store, chatId]);
  const u = useMemo(() => summarizeUsage(turns), [turns]);
  if (!u) return <p className="p-4 text-[12px] vt-muted">No turns yet</p>;
  const pct = contextPercent(u);
  const running = turns.some((t) => t.status !== "done");

  /** Asks the chat's agent to summarize the conversation so far (`/compact`). */
  const compact = () => {
    const options = sendOptions?.(chatId) ?? toSendOptions(resolveChoice(state?.chat), "agent");
    store
      .send(chatId, "/compact", [], options)
      .catch((e) => report.current("Couldn't compact the conversation", e));
  };

  return (
    <div className="flex flex-col gap-4 overflow-y-auto p-4 text-[13px]">
      <section className="rounded-lg border vt-border p-4">
        <div className="mb-2 flex items-baseline justify-between">
          <h3 className="font-semibold">Context window</h3>
          <span className="text-[12px] vt-muted">
            {pct}% used ({100 - pct}% left)
          </span>
        </div>
        <progress
          className="progress progress-primary w-full"
          aria-label="Context window"
          value={pct}
          max={100}
        />
        <div className="mt-1 text-right font-mono text-[12px] vt-muted">
          {formatTokens(u.contextUsed)} / {formatTokens(u.contextWindow)}
        </div>
        <div className="mt-3 flex items-center gap-3">
          <button type="button" className="btn btn-xs" disabled={running} onClick={compact}>
            Compact conversation
          </button>
          <span className="text-[11px] vt-muted">
            The agent replaces the conversation so far with a summary, freeing context. It can't be
            undone.
          </span>
        </div>
      </section>
      <section className="rounded-lg border vt-border p-4">
        <h3 className="mb-2 font-semibold">Token usage</h3>
        <Row label="Input" value={formatTokens(u.input)} />
        <Row label="Cache hit" value={formatTokens(u.cacheRead)} indent />
        <Row label="Cache write" value={formatTokens(u.cacheWrite)} indent />
        <Row label="Output" value={formatTokens(u.output)} />
        <div className="my-1 border-t vt-border" />
        <Row label="Total" value={formatTokens(u.total)} strong />
        <div className="my-1 border-t vt-border" />
        <Row label="Total cost" value={formatCost(u.costUsd)} strong />
        <p className="mt-2 text-[11px] vt-muted">
          Cost is what Claude Code reports; on a subscription it's an estimate, not a charge.
        </p>
      </section>
    </div>
  );
}
