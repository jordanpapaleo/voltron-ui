// One agent turn: thought row, prose, steps card, error block. Ported from Forge.
import { createContext, memo, type ReactNode, useContext, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { AngleDownIcon } from "../chrome/icons";
import {
  AngleRightIcon,
  CheckIcon,
  ExclamationTriangleIcon,
  MinusCircleIcon,
  TimesIcon,
} from "./icons";
import type { Step, Turn } from "./turns";

type OpenUrl = (url: string) => void;

// The renderer config is module-level so a re-render doesn't re-parse prose
// with "new" plugins and components; links reach `openUrl` through context.
const OpenUrlContext = createContext<OpenUrl | undefined>(undefined);
const REMARK_PLUGINS = [remarkGfm];
const COMPONENTS: Components = {
  // Images in agent output are shown as links: auto-loading a remote
  // URL could leak data the agent was tricked into putting in it.
  img: function ProseImage({ src, alt }) {
    const openUrl = useContext(OpenUrlContext);
    return (
      <a
        href={typeof src === "string" ? src : undefined}
        onClick={(e) => {
          e.preventDefault();
          if (typeof src === "string") openUrl?.(src);
        }}
      >
        🖼 {alt || "image"}
      </a>
    );
  },
  a: function ProseLink({ href, children }) {
    const openUrl = useContext(OpenUrlContext);
    return (
      <a
        href={href}
        onClick={(e) => {
          e.preventDefault();
          if (href) openUrl?.(href);
        }}
      >
        {children}
      </a>
    );
  },
};

const Prose = memo(function Prose({ text, openUrl }: { text: string; openUrl?: OpenUrl }) {
  return (
    <div className="vt-chat-prose">
      <OpenUrlContext.Provider value={openUrl}>
        <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={COMPONENTS}>
          {text}
        </ReactMarkdown>
      </OpenUrlContext.Provider>
    </div>
  );
});

function StatusIcon({ status }: { status: Step["status"] }) {
  if (status === "running")
    return (
      <span
        role="img"
        aria-label="Running"
        className="loading loading-spinner h-3.5 w-3.5 text-primary"
      />
    );
  if (status === "Failed")
    return (
      <span role="img" aria-label="Failed">
        <TimesIcon className="h-4 w-4 text-error" />
      </span>
    );
  if (status === "Stopped")
    return (
      <span role="img" aria-label="Stopped">
        <MinusCircleIcon className="h-4 w-4 vt-muted" />
      </span>
    );
  return (
    <span role="img" aria-label="Done">
      <CheckIcon className="h-4 w-4 text-success" />
    </span>
  );
}

function StepsCard({
  steps,
  turnActions,
}: {
  steps: Step[];
  turnActions?: (step: Step) => ReactNode;
}) {
  const added = steps.reduce((n, s) => n + s.linesAdded, 0);
  const removed = steps.reduce((n, s) => n + s.linesRemoved, 0);
  return (
    <div className="rounded-lg border vt-border">
      <div className="flex items-center gap-2 border-b vt-border px-3 py-1.5 text-[12px]">
        <span className="font-medium">
          {steps.length} {steps.length === 1 ? "step" : "steps"}
        </span>
        {added > 0 && <span className="text-success">+{added}</span>}
        {removed > 0 && <span className="text-error">−{removed}</span>}
      </div>
      <ul aria-label="Steps" className="flex flex-col py-1 text-[12px]">
        {steps.map((s) => (
          <li key={s.id} className="flex flex-col px-3 py-1">
            <div className="flex items-center gap-2">
              <StatusIcon status={s.status} />
              <span className="w-16 shrink-0 font-medium">
                {s.kind === "Tool" ? s.toolName : s.kind}
              </span>
              <span className="min-w-0 flex-1 truncate font-mono vt-muted" title={s.target}>
                {s.target}
              </span>
              {s.linesAdded > 0 && <span className="text-success">+{s.linesAdded}</span>}
              {s.linesRemoved > 0 && <span className="text-error">−{s.linesRemoved}</span>}
              {turnActions?.(s)}
            </div>
            {s.status === "Failed" && s.output && (
              <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap rounded bg-base-200 p-2 font-mono text-[11px]">
                {s.output}
              </pre>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Memoized: while a chat streams, finished turns (same object) skip rendering. */
export const AgentTurn = memo(function AgentTurn({
  turn,
  onRetry,
  openUrl,
  turnActions,
}: {
  turn: Turn;
  /** Resends this turn's message; without it (a historical failure) there is no Retry. */
  onRetry?: (turn: Turn) => void;
  /** Opens a link from the agent's prose outside the app. */
  openUrl?: OpenUrl;
  /** The app's actions for a step (Forge: "Open" a command in its Terminal). */
  turnActions?: (step: Step) => ReactNode;
}) {
  const [thoughtOpen, setThoughtOpen] = useState(false);
  const seconds = turn.thinking ? Math.max(1, Math.round(turn.thinking.durationMs / 1000)) : 0;
  const prose = turn.liveText
    ? `${turn.text}${turn.text ? "\n\n" : ""}${turn.liveText}`
    : turn.text;
  return (
    <div className="flex flex-col gap-2">
      {turn.thinking && (
        <div>
          <button
            type="button"
            className="flex items-center gap-1 text-[12px] vt-muted hover:text-base-content"
            aria-expanded={thoughtOpen}
            onClick={() => setThoughtOpen(!thoughtOpen)}
          >
            {thoughtOpen ? <AngleDownIcon /> : <AngleRightIcon />}
            Thought for {seconds}s
          </button>
          {thoughtOpen && turn.thinking.text && (
            <p className="mt-1 whitespace-pre-wrap border-l-2 border-base-300 pl-3 text-[12px] vt-muted">
              {turn.thinking.text}
            </p>
          )}
        </div>
      )}
      {prose && <Prose text={prose} openUrl={openUrl} />}
      {turn.steps.length > 0 && <StepsCard steps={turn.steps} turnActions={turnActions} />}
      {turn.stopped && <div className="text-[12px] vt-muted">Stopped</div>}
      {turn.error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-error/40 bg-error/10 p-3 text-[13px]"
        >
          <ExclamationTriangleIcon className="mt-0.5 h-4 w-4 shrink-0 text-error" />
          <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">
            {turn.error.message}
          </span>
          {turn.error.retryable && onRetry && (
            <button type="button" className="btn btn-xs" onClick={() => onRetry(turn)}>
              Retry
            </button>
          )}
        </div>
      )}
    </div>
  );
});
