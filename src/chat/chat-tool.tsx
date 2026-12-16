// The Chat tool: each tab is one chat. A new tab creates a chat; its id is
// saved on the tab (`data.chatId`), so a remounted or restored tab reopens the
// same chat. The tab is titled after the chat. Settings › Models comes with it.
import { useEffect, useRef, useState } from "react";
import type { ChatData, ErrorReporter } from "../common/types";
import { Dock } from "../dock/Dock";
import type { DockTab } from "../dock/model";
import type { ToolContext, ToolDefinition } from "../tools/tool";
import type { ChatBackend } from "./backend";
import { ChatView, type ChatViewProps } from "./ChatView";
import { useModelOptions } from "./model-options";
import { resolveChoice } from "./models";
import { ModelsSection } from "./models/ModelsSection";
import { type ChatStore, useChat } from "./store";
import type { Chat } from "./types";

/** Where the Chat tool keeps its settings (the model new chats start on). */
export const CHAT_SETTINGS_KEY = "voltron.chat";

export interface ChatToolOptions {
  backend: ChatBackend;
  /** Shared by every view of the backend's chats (`createChatStore(backend)`). */
  store: ChatStore;
  /** Groups this app's chats (Forge: the workspace). */
  scope: string;
  /** The primary folder of new chats; none when omitted. */
  defaultFolder?: string;
  /**
   * The agent new chats run on. Default: the agent of the first model default
   * (`view.modelDefaults`, then the one saved in Settings › Models), else
   * "claude-code".
   */
  runtime?: string;
  label?: string;
  /** Tool id; default "chat". */
  id?: string;
  /** Names the app in Settings › Models ("<app> never sees your token"). */
  appName?: string;
  /** Something failed; show it to the user. Default console.error. */
  onError?: ErrorReporter;
  /** "Sign in with ChatGPT…" in a model picker (e.g. open Settings › Models). */
  onSignIn?: () => void;
  /** More ChatView props (slots, placeholder, model defaults before the saved one). */
  view?: Omit<Partial<ChatViewProps>, "chatId" | "backend" | "store" | "modelOptions">;
}

const logError: ErrorReporter = (message, error) => console.error(message, error);

function savedDefaultModel(): string | null {
  try {
    const raw = JSON.parse(localStorage.getItem(CHAT_SETTINGS_KEY) ?? "null");
    return typeof raw?.defaultModel === "string" ? raw.defaultModel : null;
  } catch {
    return null;
  }
}

function ModelsSettings({
  backend,
  appName,
  onError,
}: {
  backend: ChatBackend;
  appName?: string;
  onError: ErrorReporter;
}) {
  const [defaultModel, setDefaultModel] = useState(savedDefaultModel);
  return (
    <ModelsSection
      backend={backend}
      appName={appName}
      onError={onError}
      defaultModel={defaultModel}
      onDefaultModelChange={(key) => {
        localStorage.setItem(CHAT_SETTINGS_KEY, JSON.stringify({ defaultModel: key }));
        setDefaultModel(key);
      }}
      defaultModelNote="A chat keeps the model it last used."
    />
  );
}

function ChatSession({
  tab,
  context,
  options,
  create,
}: {
  tab: DockTab;
  context: ToolContext;
  options: ChatToolOptions;
  create: (tabId: string) => Promise<Chat>;
}) {
  const { backend, store, view = {}, onError = logError, onSignIn } = options;
  const data = (tab.data ?? {}) as ChatData;
  const chatId = data.chatId;
  const report = useRef(onError);
  report.current = onError;
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const modelOptions = useModelOptions(backend, {
    onSignIn,
    onError: (m, e) => report.current(m, e),
  });
  const title = useChat(store, chatId ?? "")?.chat?.title;

  // A tab without a chat creates one (shared across remounts while in flight).
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per missing chat or retry
  useEffect(() => {
    if (chatId) return;
    let live = true;
    setFailed(false);
    create(tab.id)
      .then((chat) => {
        store.upsertChat(chat);
        context.setData({ chatId: chat.id, title: chat.title });
      })
      .catch((e) => {
        if (!live) return;
        setFailed(true);
        report.current("Couldn't start a chat", e);
      });
    return () => {
      live = false;
    };
  }, [chatId, attempt]);

  // The tab follows the chat's title (it's saved, so the strip shows it at once).
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the title changes
  useEffect(() => {
    if (chatId && title && title !== data.title) context.setData({ chatId, title });
  }, [chatId, title]);

  if (!chatId) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 text-sm vt-muted">
        {failed ? (
          <>
            <span>Couldn't start a chat.</span>
            <button type="button" className="btn btn-xs" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </button>
          </>
        ) : (
          <span>Starting a chat…</span>
        )}
      </div>
    );
  }
  const saved = savedDefaultModel();
  return (
    <ChatView
      {...view}
      chatId={chatId}
      backend={backend}
      store={store}
      modelOptions={modelOptions}
      modelDefaults={[...(view.modelDefaults ?? []), saved]}
      onError={(m, e) => report.current(m, e)}
      onDeleted={(id) => {
        view.onDeleted?.(id);
        // The tab stays and starts a fresh chat.
        context.setData({});
      }}
    />
  );
}

/** The Chat tool for a Dock: "+" → Chat opens another chat. */
export function chatTool(options: ChatToolOptions): ToolDefinition {
  const {
    backend,
    scope,
    defaultFolder,
    runtime,
    label = "Chat",
    id = "chat",
    appName,
    onError = logError,
  } = options;
  const creating = new Map<string, Promise<Chat>>();
  const create = (tabId: string) => {
    let pending = creating.get(tabId);
    if (!pending) {
      pending = backend.chatCreate({
        scope,
        // The composer starts on the same resolved choice (see ChatSession).
        runtime:
          runtime ??
          resolveChoice(undefined, ...(options.view?.modelDefaults ?? []), savedDefaultModel())
            .runtime,
        ...(defaultFolder !== undefined && { primary: defaultFolder }),
      });
      creating.set(tabId, pending);
      const done = () => {
        creating.delete(tabId);
      };
      pending.then(done, done);
    }
    return pending;
  };
  return {
    id,
    label,
    multiple: true,
    settings: {
      id: "models",
      label: "Models",
      render: () => <ModelsSettings backend={backend} appName={appName} onError={onError} />,
    },
    render: (tab, context) => {
      const data = (tab.data ?? {}) as ChatData;
      return (
        <Dock.Tab title={data.title ?? label}>
          <ChatSession tab={tab} context={context} options={options} create={create} />
        </Dock.Tab>
      );
    },
  };
}
