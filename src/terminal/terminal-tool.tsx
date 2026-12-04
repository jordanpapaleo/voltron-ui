// The Terminal tool: each tab is one session (a login shell, or a command).
// The session id is saved on the tab, so a remounted tab reattaches; after an
// app restart a tab whose session is gone starts a fresh shell.
import { useEffect, useState } from "react";
import { Dock } from "../dock/Dock";
import type { DockTab } from "../dock/model";
import type { ToolContext, ToolDefinition } from "../tools/tool";
import type { TerminalBackend } from "./backend";
import { applyTerminalSettings, TerminalSettingsSection } from "./settings";
import { TerminalView } from "./TerminalView";

interface TerminalData {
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
  /** Several tabs at once; default true. */
  multiple?: boolean;
}

function TerminalSession({
  tab,
  context,
  backend,
  scope,
  cwd,
  command,
}: { tab: DockTab; context: ToolContext } & Omit<
  TerminalToolOptions,
  "label" | "id" | "multiple"
>) {
  const data = (tab.data ?? {}) as TerminalData;
  const run = data.command ?? command;
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [exited, setExited] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: (re)attach once per mount or restart
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (attempt === 0 && data.sessionId && (await backend.exists(data.sessionId, scope))) {
        if (!cancelled) setSessionId(data.sessionId);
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
      setExited(false);
      setSessionId(opened.id);
    })().catch(() => setExited(true));
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  useEffect(
    () =>
      backend.onExit((id) => {
        if (id === sessionId) setExited(true);
      }),
    [backend, sessionId],
  );

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {sessionId && <TerminalView key={sessionId} backend={backend} sessionId={sessionId} />}
      {exited && (
        <div className="absolute right-2 bottom-2 flex items-center gap-2 rounded-md border vt-border bg-base-100 px-3 py-1.5 text-xs shadow">
          <span>Process exited</span>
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
  multiple = true,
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
