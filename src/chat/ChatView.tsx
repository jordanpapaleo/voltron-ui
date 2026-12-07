// A chat: session line and folders, turns, access requests, running bar and
// composer. Renders only from the chat store. Ported from Forge; Forge-only
// pieces (its panels, git, review, PR bar) come in through slots.
import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ContextMenuItem } from "../chrome/ContextMenu";
import { AccessCard } from "./AccessCard";
import { AgentTurn } from "./AgentTurn";
import type { ChatBackend } from "./backend";
import { ChatMenu } from "./ChatMenu";
import { Composer } from "./Composer";
import { ContextBar } from "./ContextBar";
import type { ModelOption } from "./model-options";
import { resolveChoice, toSendOptions } from "./models";
import { slashItems } from "./slash";
import { type ChatStore, useChat } from "./store";
import type { Step, Turn } from "./turns";
import type { AgentsConfig, Attachment, Chat, SendOptions } from "./types";
import { UserBubble } from "./UserBubble";
import { contextPercent, summarizeUsage } from "./usage";

const EMPTY: Turn[] = [];

function runningLabel(turn: Turn | undefined) {
  const step = [...(turn?.steps ?? [])].reverse().find((s) => s.status === "running");
  if (!step) return "Working";
  if (step.kind === "Terminal") return "Running a command";
  if (step.kind === "Browser") return "Testing in the browser";
  if (step.kind === "Edited" || step.kind === "Created") return "Editing files";
  if (step.kind === "Read") return "Reading";
  return `Using ${step.toolName}`;
}

export interface ChatViewProps {
  chatId: string;
  backend: ChatBackend;
  /** Shared by every view of the backend's chats (`createChatStore(backend)`). */
  store: ChatStore;
  /** The model picker's options (`useModelOptions(backend)`). */
  modelOptions: ModelOption[];
  /**
   * Choice keys (`runtime|model|connection`) a chat with no saved model starts
   * on, first match for its agent wins (Forge: the workspace's, then the app's).
   */
  modelDefaults?: (string | null | undefined)[];
  /** The primary folder's branch, shown under the box; null outside git. */
  branch?: string | null;
  /** The composer's hint. */
  placeholder?: string;
  /** Beside the chat menu in the header. */
  headerActions?: ReactNode;
  /** The app's chat menu items (after Skills & MCP servers). */
  menuItems?: (chat: Chat) => ContextMenuItem[];
  /** The app's actions on a step row (Forge: "Open" a command in its Terminal). */
  turnActions?: (step: Step) => ReactNode;
  /** Above the composer (Forge: the PR bar). */
  beforeComposer?: ReactNode;
  /** The context meter was clicked (Forge: opens the Usage tab). */
  onContextClick?: () => void;
  /** The chat was deleted from its menu. */
  onDeleted?: (chatId: string) => void;
  /** Something failed (load, send, stop, attach…); show it to the user. */
  onError?: (message: string, error?: unknown) => void;
}

const logError = (message: string, error?: unknown) => console.error(message, error);

export function ChatView({
  chatId,
  backend,
  store,
  modelOptions,
  modelDefaults = [],
  branch = null,
  placeholder,
  headerActions,
  menuItems,
  turnActions,
  beforeComposer,
  onContextClick,
  onDeleted,
  onError = logError,
}: ChatViewProps) {
  const state = useChat(store, chatId);
  const record = state?.chat;
  const turns = state?.turns ?? EMPTY;
  const running = turns.find((t) => t.status === "running");
  const endRef = useRef<HTMLDivElement>(null);
  const lastOptions = useRef<SendOptions | null>(null);
  const report = useRef(onError);
  report.current = onError;
  const fail = (what: string) => (e: unknown) => report.current(what, e);

  useEffect(() => {
    store.load(chatId).catch((e) => report.current("Couldn't load the chat", e));
  }, [chatId, store]);

  const userCount = turns.filter((t) => t.user).length;
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll when a new message arrives
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [userCount]);

  // ⌃C stops the running agent, but only from inside this chat (a hidden Dock
  // tab or another part of the app never sees it) and never over a copy.
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (!running || !e.ctrlKey || e.metaKey || e.altKey || e.key.toLowerCase() !== "c") return;
    // A hidden chat (a background Dock tab) never stops, even if focus stayed in it.
    if (e.defaultPrevented || e.currentTarget.closest("[hidden]")) return;
    // Text selected in this chat: let the copy happen.
    const selection = window.getSelection();
    if (
      selection?.toString() &&
      selection.anchorNode &&
      e.currentTarget.contains(selection.anchorNode)
    )
      return;
    e.preventDefault();
    store.stop(chatId).catch((err) => report.current("Couldn't stop the agent", err));
  }

  function switchRuntime(runtime: string) {
    store.setRuntime(chatId, runtime).catch(fail("Couldn't switch the model family"));
  }

  // The model to start on: the chat's last one, else the app's defaults.
  const initialChoice = resolveChoice(record, ...modelDefaults);

  /** Rejects when the send fails (after reporting it), so the composer can restore the draft. */
  function doSend(text: string, attachments: Attachment[], options: SendOptions) {
    lastOptions.current = options;
    // Remember the choice now (the engine saves it too), so reopening the
    // chat offers the same model.
    store.rememberChoice(chatId, options.model, options.connection);
    return store.send(chatId, text, attachments, options).catch((e) => {
      report.current("Couldn't send", e);
      throw e;
    });
  }

  // Retry resends the failed turn's own message. It is offered only on the
  // latest turn, so the chat's current options are that turn's.
  const retryNow = useRef<(turn: Turn) => void>(() => {});
  retryNow.current = (turn) => {
    if (!turn.user) return;
    doSend(
      turn.user.text,
      turn.user.attachments,
      lastOptions.current ?? toSendOptions(initialChoice, "agent"),
    ).catch(() => {});
  };
  const retryTurn = useCallback((turn: Turn) => retryNow.current(turn), []);
  let latest = turns.length - 1;
  while (latest >= 0 && turns[latest].status === "pending") latest -= 1;

  function addFolder() {
    if (!record) return;
    backend
      .pickFolder()
      .then((path) => {
        if (!path || path === record.primaryFolder || record.folders.includes(path)) return;
        return store.setFolders(chatId, record.primaryFolder, [...record.folders, path]);
      })
      .catch(fail("Couldn't add the folder"));
  }

  function removeFolder(folder: string) {
    if (!record) return;
    store
      .setFolders(
        chatId,
        record.primaryFolder,
        record.folders.filter((f) => f !== folder),
      )
      .catch(fail("Couldn't remove the folder"));
  }

  // Stable, so finished turns (memoized) don't re-render while one streams.
  const openUrl = useCallback(
    (url: string) => {
      backend.openUrl(url).catch((e) => report.current("Couldn't open the link", e));
    },
    [backend],
  );

  const summary = summarizeUsage(turns);
  const contextPct = summary?.contextWindow ? contextPercent(summary) : null;
  const session = state?.session;
  // Before the session reports its commands, offer the user's ~/.agents ones.
  const [agents, setAgents] = useState<AgentsConfig | null>(null);
  useEffect(() => {
    if (session) return;
    backend
      .agentsConfig()
      .then(setAgents)
      .catch(() => {});
  }, [session, backend]);
  const slash = useMemo(() => slashItems(session, agents), [session, agents]);

  return (
    // A click in the transcript focuses the chat (tabIndex -1), so ⌃C works there too.
    // biome-ignore lint/a11y/noStaticElementInteractions: ⌃C from anywhere inside the chat
    <div tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none" onKeyDown={onKeyDown}>
      <div className="flex shrink-0 flex-col gap-1 border-b vt-border px-6 py-1">
        <div className="flex items-center gap-2 text-[11px] vt-muted">
          <span className="min-w-0 flex-1 truncate" title={session?.skills.join(", ")}>
            {session
              ? `Claude Code · ${session.model} · ${session.skills.length} skills · ${session.mcpServers.length} MCP`
              : "Claude Code"}
          </span>
          {headerActions}
          <ChatMenu
            chatId={chatId}
            store={store}
            backend={backend}
            menuItems={menuItems}
            onDeleted={onDeleted}
            onError={(m, e) => report.current(m, e)}
          />
        </div>
        {record && <ContextBar chat={record} onAdd={addFolder} onRemove={removeFolder} />}
      </div>
      <div
        className="min-h-0 flex-1 overflow-y-auto"
        style={{ fontSize: "var(--chat-font-size, 14px)" }}
      >
        <div className="flex flex-col gap-6 px-6 py-6">
          {turns.length === 0 && state?.loaded && (
            <p className="py-16 text-center vt-muted">What should we work on?</p>
          )}
          {turns.map((t, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: turns are append-only
            <div key={i} className="flex flex-col gap-3">
              {t.user && <UserBubble user={t.user} fileUrl={backend.fileUrl} />}
              {t.steers?.map((m, j) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: steers are append-only
                <div key={j} className="flex flex-col items-end gap-1">
                  <span className="text-[11px] vt-muted">Added mid-turn</span>
                  <UserBubble user={{ ...m, queued: false }} fileUrl={backend.fileUrl} />
                </div>
              ))}
              {t.status !== "pending" && (
                <AgentTurn
                  turn={t}
                  onRetry={i === latest && t.user ? retryTurn : undefined}
                  openUrl={openUrl}
                  turnActions={turnActions}
                />
              )}
            </div>
          ))}
          {state?.access.map((request) => (
            <AccessCard
              key={request.id}
              request={request}
              onAnswer={(allow) => store.respondAccess(chatId, request.id, allow)}
            />
          ))}
          <div ref={endRef} />
        </div>
      </div>
      <div className="w-full shrink-0 px-6 pb-4">
        {beforeComposer}
        {running && (
          <div className="mb-2 flex items-center gap-2 text-[12px] vt-muted">
            <span aria-hidden="true" className="loading loading-spinner h-3 w-3 text-primary" />
            <span className="flex-1">{runningLabel(running)}</span>
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              onClick={() => {
                store.stop(chatId).catch(fail("Couldn't stop the agent"));
              }}
            >
              Stop ⌃C
            </button>
          </div>
        )}
        <Composer
          key={chatId}
          backend={backend}
          chatId={chatId}
          modelOptions={modelOptions}
          onError={(m, e) => report.current(m, e)}
          contextPercent={contextPct}
          onSend={doSend}
          slashItems={slash}
          runtime={record?.runtime === "codex" ? "codex" : "claude-code"}
          locked={turns.length > 0 || Boolean(record?.runtimeSessionId)}
          initialChoice={initialChoice}
          branch={branch}
          onContextClick={onContextClick}
          onRuntimeChange={switchRuntime}
          placeholder={placeholder}
        />
      </div>
    </div>
  );
}
