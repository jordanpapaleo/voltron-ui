// Settings › Models › Connections: model providers beyond the Claude and
// ChatGPT logins (gateways, OpenRouter, xAI, local servers, …). Each runs in
// the agent that speaks its API: Claude Code or Codex. Ported from Forge; the
// list is the backend's shared model sources, so saving updates every picker.
// An app's built-in connections are marked and can't be edited; one that's
// unreachable shows why here, and its models leave the pickers until it's back.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ChatBackend } from "../backend";
import { agentFor, modelSources } from "../model-options";
import { ConnectionForm } from "./ConnectionForm";
import { connectionActions, type ErrorReporter } from "./connections";

const logError: ErrorReporter = (message, error) => console.error(message, error);

export function ConnectionsCard({
  backend,
  onError = logError,
}: {
  backend: ChatBackend;
  /** A failed load, test, save or delete; show it to the user. */
  onError?: ErrorReporter;
}) {
  const source = modelSources(backend);
  const { views, checks } = useSyncExternalStore(source.subscribe, source.getState);
  const report = useRef(onError);
  report.current = onError;
  const actions = useMemo(
    () => connectionActions(backend, (m, e) => report.current(m, e)),
    [backend],
  );
  /** "new", a connection id, or null. */
  const [editing, setEditing] = useState<string | null>(null);
  useEffect(() => {
    void source.load({ onError: (m, e) => report.current(m, e) });
  }, [source]);

  return (
    <section
      aria-label="Connections"
      className="flex flex-col gap-3 rounded-lg border vt-border p-4"
    >
      <div className="flex items-center justify-between">
        <span className="font-semibold">Connections</span>
        {editing === null && (
          <button
            type="button"
            className="btn btn-xs btn-primary"
            onClick={() => setEditing("new")}
          >
            Add connection
          </button>
        )}
      </div>
      {views.length > 0 && (
        <ul className="flex flex-col gap-2">
          {views.map((v) => {
            const c = v.connection;
            const check = checks[c.id];
            return (
              <li key={c.id} aria-label={c.name} className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{c.name}</span>
                  {v.builtin && <span className="text-[12px] vt-muted">Built in</span>}
                  <span className="text-[12px] vt-muted">via {agentFor(c.style)}</span>
                  <span className="ml-auto flex items-center gap-2 text-[12px]">
                    {!check ? (
                      <span className="vt-muted">Checking…</span>
                    ) : check.reachable ? (
                      <>
                        <span aria-hidden="true" className="h-2 w-2 rounded-full bg-success" />
                        {`Reachable · ${check.models.length} models`}
                      </>
                    ) : (
                      <>
                        <span aria-hidden="true" className="h-2 w-2 rounded-full bg-error" />
                        {check.error}
                      </>
                    )}
                  </span>
                  {editing === null && !v.builtin && (
                    <button type="button" className="btn btn-xs" onClick={() => setEditing(c.id)}>
                      Edit
                    </button>
                  )}
                </div>
                {editing === c.id && (
                  <ConnectionForm actions={actions} editing={v} onDone={() => setEditing(null)} />
                )}
              </li>
            );
          })}
        </ul>
      )}
      {editing === "new" && <ConnectionForm actions={actions} onDone={() => setEditing(null)} />}
      <p className="text-[12px] vt-muted">
        Use models from other providers: an AI gateway, OpenRouter, xAI, Hugging Face, or a model
        running on this Mac. Endpoints speaking the Anthropic API run in Claude chats; OpenAI
        Responses API endpoints run in OpenAI chats. Models not made for an agent may use its tools
        less reliably.
      </p>
    </section>
  );
}
