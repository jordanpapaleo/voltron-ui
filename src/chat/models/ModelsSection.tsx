// Settings › Models: whether the agents the app drives (Claude Code, and
// Codex for OpenAI models) are installed and signed in, the model
// connections, and the model new chats start on. Ported from Forge's
// ModelsTab; Forge's stores became the backend's shared model sources, so a
// sign-in or a saved connection updates every model picker.
import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { MenuButton } from "../../chrome/MenuButton";
import type { ChatBackend } from "../backend";
import { modelSources, useModelOptions } from "../model-options";
import { CLAUDE_DEFAULT, choiceKey } from "../models";
import type { ClaudeStatus } from "../types";
import { ConnectionsCard } from "./ConnectionsCard";
import type { ErrorReporter } from "./connections";

export interface ModelsSectionProps {
  backend: ChatBackend;
  /** Names the app in "<app> never sees your token". */
  appName?: string;
  /** The choice key (`runtime|model|connection`) new chats start on. */
  defaultModel?: string | null;
  /** Shows the "Default for new chats" picker; called with the chosen key. */
  onDefaultModelChange?: (key: string) => void;
  /** Under the picker (Forge: "A workspace can use its own default…"). */
  defaultModelNote?: ReactNode;
  /** A failed check, sign-in or save; show it to the user. */
  onError?: ErrorReporter;
}

const logError: ErrorReporter = (message, error) => console.error(message, error);

function plural(plan: string) {
  return `${plan.charAt(0).toUpperCase()}${plan.slice(1)} plan`;
}

function Status({ tone, text }: { tone: "success" | "warning" | "error"; text: string }) {
  const dot = { success: "bg-success", warning: "bg-warning", error: "bg-error" }[tone];
  return (
    <div className="flex items-center gap-2 font-medium">
      <span aria-hidden="true" className={`h-2 w-2 rounded-full ${dot}`} />
      <span>{text}</span>
    </div>
  );
}

function Checking() {
  return (
    <span role="status" className="loading loading-spinner loading-sm" aria-label="Checking" />
  );
}

function Summary({ s }: { s: ClaudeStatus }) {
  if (!s.installed) {
    return (
      <div className="flex flex-col gap-1">
        <Status tone="error" text="Claude Code not found" />
        <p className="text-[12px] vt-muted">
          Install Claude Code, then run <code>claude</code> once in a terminal to sign in.
        </p>
      </div>
    );
  }
  if (!s.loggedIn) {
    return (
      <div className="flex flex-col gap-1">
        <Status tone="warning" text="Not signed in" />
        <p className="text-[12px] vt-muted">
          Run <code>claude auth login</code> in a terminal, then Recheck.
        </p>
      </div>
    );
  }
  const parts = [
    "Signed in",
    s.authMethod === "claude.ai" && s.plan
      ? plural(s.plan)
      : s.authMethod === "claude.ai"
        ? null
        : "API key",
    s.email,
  ].filter(Boolean);
  return <Status tone="success" text={parts.join(" · ")} />;
}

function ClaudeCard({
  backend,
  appName,
  report,
}: {
  backend: ChatBackend;
  appName: string;
  report: (message: string, error?: unknown) => void;
}) {
  const [status, setStatus] = useState<ClaudeStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const check = useCallback(async () => {
    setChecking(true);
    try {
      const agents = await backend.agentsStatus();
      setStatus(agents.claude);
      // The same check answers for Codex; keep the pickers current.
      modelSources(backend).update({ codex: agents.codex });
    } catch (e) {
      report("Couldn't check Claude Code", e);
    } finally {
      setChecking(false);
    }
  }, [backend, report]);
  useEffect(() => {
    void check();
  }, [check]);

  return (
    <section
      aria-label="Claude Code"
      className="flex flex-col gap-3 rounded-lg border vt-border p-4"
    >
      <div className="flex items-center justify-between">
        <span className="font-semibold">Claude Code</span>
        <button type="button" className="btn btn-xs" disabled={checking} onClick={check}>
          Recheck
        </button>
      </div>
      {status ? <Summary s={status} /> : <Checking />}
      {status?.installed && (
        <p className="text-[12px] vt-muted">
          Version {status.version ?? "unknown"} · <code>{status.path}</code>
        </p>
      )}
      <p className="text-[12px] vt-muted">
        {appName} runs your Claude Code and uses its login. {appName} never sees your token.
      </p>
    </section>
  );
}

function CodexCard({
  backend,
  appName,
  report,
}: {
  backend: ChatBackend;
  appName: string;
  report: (message: string, error?: unknown) => void;
}) {
  const source = modelSources(backend);
  const status = useSyncExternalStore(source.subscribe, source.getState).codex;
  const [checking, setChecking] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [signInUrl, setSignInUrl] = useState<string | null>(null);
  useEffect(() => {
    void source.load({ onError: report });
  }, [source, report]);

  async function recheck() {
    setChecking(true);
    await source.load({ force: true, onError: report });
    setChecking(false);
  }

  async function signIn() {
    setSigningIn(true);
    setSignInUrl(null);
    const poll = setInterval(() => {
      backend
        .codexLoginUrl()
        .then((url) => url && setSignInUrl(url))
        .catch(() => {});
    }, 500);
    try {
      source.update({ codex: await backend.codexLoginStart() });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (message !== "Sign-in cancelled.") report("Couldn't sign in with ChatGPT", e);
    } finally {
      clearInterval(poll);
      setSigningIn(false);
      setSignInUrl(null);
    }
  }

  return (
    <section
      aria-label="OpenAI (Codex)"
      className="flex flex-col gap-3 rounded-lg border vt-border p-4"
    >
      <div className="flex items-center justify-between">
        <span className="font-semibold">OpenAI (Codex)</span>
        <button type="button" className="btn btn-xs" disabled={checking} onClick={recheck}>
          Recheck
        </button>
      </div>
      {!status ? (
        <Checking />
      ) : !status.installed ? (
        <div className="flex flex-col gap-1">
          <Status tone="error" text="Codex CLI not found" />
          <p className="text-[12px] vt-muted">
            Install it with <code>brew install codex</code>, then Recheck.
          </p>
        </div>
      ) : !status.signedIn ? (
        <div className="flex flex-col gap-2">
          <Status tone="warning" text="Not signed in" />
          <button
            type="button"
            className="btn btn-xs btn-primary self-start"
            disabled={signingIn}
            onClick={signIn}
          >
            Sign in with ChatGPT
          </button>
          {signingIn && (
            <div className="flex flex-wrap items-center gap-2 text-[12px] vt-muted">
              <span aria-live="polite">Finish signing in in your browser…</span>
              {signInUrl && (
                <a className="link" href={signInUrl} target="_blank" rel="noreferrer">
                  Open the sign-in page
                </a>
              )}
              <button
                type="button"
                className="btn btn-xs"
                onClick={() => backend.codexLoginCancel().catch(() => {})}
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      ) : (
        <Status
          tone="success"
          text={[
            "Signed in",
            status.plan === "API key" ? "API key" : status.plan && plural(status.plan),
          ]
            .filter(Boolean)
            .join(" · ")}
        />
      )}
      {status?.installed && (
        <p className="text-[12px] vt-muted">
          {`Version ${status.version ?? "unknown"}`}
          {status.signedIn ? ` · ${status.models.length} models` : ""}
        </p>
      )}
      <p className="text-[12px] vt-muted">
        OpenAI models run through your Codex CLI and its ChatGPT sign-in. {appName} never sees your
        token.
      </p>
    </section>
  );
}

function DefaultModel({
  backend,
  value,
  onChange,
  note,
  report,
}: {
  backend: ChatBackend;
  value: string;
  onChange: (key: string) => void;
  note?: ReactNode;
  report: (message: string, error?: unknown) => void;
}) {
  const options = useModelOptions(backend, { onError: report });
  return (
    <>
      <div className="flex items-center gap-2">
        <span>Default for new chats</span>
        <MenuButton<string>
          label="New chats use"
          value={value}
          options={options}
          onChange={onChange}
        />
      </div>
      {note && <p className="text-[12px] vt-muted">{note}</p>}
    </>
  );
}

export function ModelsSection({
  backend,
  appName = "This app",
  defaultModel,
  onDefaultModelChange,
  defaultModelNote,
  onError = logError,
}: ModelsSectionProps) {
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const report = useCallback(
    (message: string, error?: unknown) => onErrorRef.current(message, error),
    [],
  );
  return (
    <div className="flex flex-col gap-4 text-sm">
      <ClaudeCard backend={backend} appName={appName} report={report} />
      <CodexCard backend={backend} appName={appName} report={report} />
      <ConnectionsCard backend={backend} onError={report} />
      {onDefaultModelChange && (
        <DefaultModel
          backend={backend}
          value={defaultModel ?? choiceKey(CLAUDE_DEFAULT)}
          onChange={onDefaultModelChange}
          note={defaultModelNote}
          report={report}
        />
      )}
    </div>
  );
}
