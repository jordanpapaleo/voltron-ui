// The Terminal tool: each tab is one session (a login shell, or a command).
// The session id is saved on the tab, so a remounted tab reattaches. After an
// app restart a shell tab whose session is gone starts a fresh shell; a
// command tab never re-runs by itself (it shows "Session ended" and Restart),
// unless its tool is an `autoStart` service.
import { useEffect, useRef, useState } from "react";
import { Dock } from "../dock/Dock";
import type { DockTab } from "../dock/model";
import type { ToolContext, ToolDefinition } from "../tools/tool";
import type { TerminalBackend } from "./backend";
import { applyTerminalSettings, TerminalSettingsSection } from "./settings";
import { TerminalView } from "./TerminalView";

/** What a Terminal tab saves in `DockTab.data` (open one with `{ data: { command } }`). */
export interface TerminalData {
  sessionId?: string;
  title?: string;
  /** Run this instead of a shell (e.g. a dev server). */
  command?: string;
}

export interface TerminalToolOptions {
  backend: TerminalBackend;
  /** Groups this app's sessions (Forge: the workspace). */
  scope: string;
  /** Working directory for new sessions; the engine's default (home) when omitted. */
  cwd?: string;
  label?: string;
  /** Tool id; default "terminal". Give another to offer e.g. a dev server alongside. */
  id?: string;
  /** Run this in every tab of the tool instead of a shell (a tab's own `command` wins). */
  command?: string;
  /**
   * Restart the tool's `command` by itself when a restored tab's session is
   * gone (a service, e.g. a dev server). Default false: the tab waits for
   * Restart. A tab's own one-shot `command` never auto-restarts.
   */
  autoStart?: boolean;
  /** Several tabs at once; default true. */
  multiple?: boolean;
  /** A session couldn't start; show it to the user. Default console.error. */
  onError?: (message: string, error?: unknown) => void;
}

const logError = (message: string, error?: unknown) => console.error(message, error);

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

function TerminalSession({
  tab,
  context,
  backend,
  scope,
  cwd,
  command,
  autoStart = false,
  onError = logError,
}: { tab: DockTab; context: ToolContext } & Omit<
  TerminalToolOptions,
  "label" | "id" | "multiple"
>) {
  const data = (tab.data ?? {}) as TerminalData;
  const run = data.command ?? command;
  const [sessionId, setSessionId] = useState<string | null>(null);
  // Why the tab has no live process: it exited, its session is gone after a
  // restore (a command waits for Restart), or it couldn't start.
  const [status, setStatus] = useState<
    { kind: "exited" } | { kind: "ended" } | { kind: "failed"; message: string } | null
  >(null);
  const [attempt, setAttempt] = useState(0);
  const report = useRef(onError);
  report.current = onError;

  // biome-ignore lint/correctness/useExhaustiveDependencies: (re)attach once per mount or restart
  useEffect(() => {
    let cancelled = false;
    (async () => {
      // A restored tab (loaded from saved state) never re-runs its command by
      // itself: only Restart does, unless the tool is an `autoStart` service.
      // A shell just starts fresh.
      const waitForRestart = run !== undefined && !(data.command === undefined && autoStart);
      if (attempt === 0 && data.sessionId) {
        if (await backend.exists(data.sessionId, scope)) {
          if (!cancelled) setSessionId(data.sessionId);
          return;
        }
        if (waitForRestart) {
          if (!cancelled) setStatus({ kind: "ended" });
          return;
        }
      } else if (attempt === 0 && context.restored && waitForRestart) {
        // Restored without a session: its start failed, or the app quit while starting.
        if (!cancelled) setStatus({ kind: "ended" });
        return;
      }
      const opened = await backend.open({
        scope,
        ...(cwd !== undefined && { cwd }),
        ...(run !== undefined && { command: run }),
      });
      if (cancelled) {
        backend.close(opened.id).catch(() => {});
        return;
      }
      context.setData({
        ...(data.command !== undefined && { command: data.command }),
        sessionId: opened.id,
        ...(opened.title !== undefined && { title: opened.title }),
      });
      setStatus(null);
      setSessionId(opened.id);
    })().catch((e) => {
      if (cancelled) return;
      setStatus({ kind: "failed", message: reason(e) });
      report.current("Couldn't start the terminal", e);
    });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  useEffect(
    () =>
      backend.onExit((id) => {
        if (id === sessionId) setStatus({ kind: "exited" });
      }),
    [backend, sessionId],
  );

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {sessionId && <TerminalView key={sessionId} backend={backend} sessionId={sessionId} />}
      {status && (
        <div className="absolute right-2 bottom-2 flex items-center gap-2 rounded-md border vt-border bg-base-100 px-3 py-1.5 text-xs shadow">
          <span role={status.kind === "failed" ? "alert" : undefined}>
            {status.kind === "exited"
              ? "Process exited"
              : status.kind === "ended"
                ? "Session ended"
                : `Couldn't start: ${status.message}`}
          </span>
          <button type="button" className="btn btn-xs" onClick={() => setAttempt((n) => n + 1)}>
            Restart
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * The Terminal tool for a Dock: "+" → Terminal opens another session. Its
 * Settings section (font, text size) is shared by every terminal tool.
 */
export function terminalTool({
  backend,
  scope,
  cwd,
  label = "Terminal",
  id = "terminal",
  command,
  autoStart,
  multiple = true,
  onError,
}: TerminalToolOptions): ToolDefinition {
  applyTerminalSettings();
  return {
    id,
    label,
    multiple,
    settings: { id: "terminal", label: "Terminal", render: () => <TerminalSettingsSection /> },
    render: (tab, context) => {
      const data = (tab.data ?? {}) as TerminalData;
      return (
        <Dock.Tab title={data.title ?? data.command ?? command ?? label}>
          <TerminalSession
            tab={tab}
            context={context}
            backend={backend}
            scope={scope}
            cwd={cwd}
            command={command}
            autoStart={autoStart}
            onError={onError}
          />
        </Dock.Tab>
      );
    },
    onClose: (tab) => {
      const id = (tab.data as TerminalData | undefined)?.sessionId;
      if (id) backend.close(id).catch(() => {});
    },
  };
}
