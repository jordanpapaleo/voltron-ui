// The chat's engine in a Tauri app: Voltron's Rust plugin
// (`tauri-plugin-voltron-chat`). One listener per window event for the whole
// backend, started at once; views subscribe by chat id.
//
// No event is lost between a chat's history and its live stream: the store
// subscribes first and then reads history, and every history read here waits
// until the window listeners are registered. So whatever the engine emits
// after the read is heard, and whatever it emitted before is in the read.
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { ChatBackend } from "./backend";
import { type ChatClient, createChatClient } from "./client";
import type { AccessRequest, Chat, StoredEvent } from "./types";

const PLUGIN = "plugin:voltron-chat|";
export const CHAT_EVENT = "voltron-chat://event";
export const CHAT_UPDATED = "voltron-chat://updated";
export const CHAT_ACCESS = "voltron-chat://access";
export const CHAT_ACCESS_RESOLVED = "voltron-chat://access-resolved";

/** App services the chat needs; each defaults to Tauri's dialog / opener plugin. */
export interface TauriChatServices {
  /** Default: `@tauri-apps/plugin-dialog`'s folder picker (`dialog:allow-open`). */
  pickFolder?: () => Promise<string | null>;
  /** Default: `@tauri-apps/plugin-opener`'s `openUrl` (`opener:allow-open-url`). */
  openUrl?: (url: string) => Promise<void>;
  /** Default: `@tauri-apps/plugin-dialog`'s OK / Cancel box (`dialog:allow-message`). */
  confirm?: (message: string) => Promise<boolean>;
}

/** The plugin rejects with a plain string; the UI wants an Error. */
function asError(e: unknown): Error {
  return e instanceof Error ? e : new Error(String(e));
}

function call<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
  return invoke<T>(`${PLUGIN}${command}`, args).catch((e) => {
    throw asError(e);
  });
}

export function tauriChatBackend(services: TauriChatServices = {}): ChatBackend {
  const events = new Map<string, Set<(event: StoredEvent) => void>>();
  const updated = new Set<(chat: Chat) => void>();
  const access = new Set<(chatId: string, request: AccessRequest) => void>();
  const resolved = new Set<(chatId: string, requestId: string) => void>();

  let ready: Promise<void> | null = null;
  const listening = (): Promise<void> => {
    ready ??= (async () => {
      const results = await Promise.allSettled([
        listen<{ chatId: string; event: StoredEvent }>(CHAT_EVENT, ({ payload }) => {
          for (const l of events.get(payload.chatId) ?? []) l(payload.event);
        }),
        listen<{ chat: Chat }>(CHAT_UPDATED, ({ payload }) => {
          for (const l of updated) l(payload.chat);
        }),
        listen<{ chatId: string; request: AccessRequest }>(CHAT_ACCESS, ({ payload }) => {
          for (const l of access) l(payload.chatId, payload.request);
        }),
        listen<{ chatId: string; requestId: string }>(CHAT_ACCESS_RESOLVED, ({ payload }) => {
          for (const l of resolved) l(payload.chatId, payload.requestId);
        }),
      ]);
      const failed = results.find((r) => r.status === "rejected");
      if (failed) {
        // Drop the ones that did start, so a retry doesn't hear events twice.
        for (const r of results) if (r.status === "fulfilled") r.value();
        ready = null;
        throw asError(failed.reason);
      }
    })();
    return ready;
  };
  // Start now, so the listeners are usually up before the first chat opens.
  listening().catch(() => {});

  /** A read the live stream continues from: only once the listeners are up. */
  const read = async <T>(command: string, args: Record<string, unknown>) => {
    await listening();
    return call<T>(command, args);
  };

  const subscribe = <T>(set: Set<T>, listener: T) => {
    set.add(listener);
    listening().catch(() => {});
    return () => {
      set.delete(listener);
    };
  };

  return {
    chatCreate: ({ scope, runtime, primary, folders }) =>
      call("chat_create", { scope, runtime, primary: primary ?? null, folders: folders ?? [] }),
    chatList: (scope) => call("chat_list", { scope }),
    chatGet: (id) => read("chat_get", { id }),
    chatRename: (id, title) => call("chat_rename", { id, title }),
    chatDelete: (id) => call("chat_delete", { id }),
    chatEvents: (id, after) => read("chat_events", { id, after: after ?? 0 }),
    chatSend: (id, text, attachments, opts) => call("chat_send", { id, text, attachments, opts }),
    chatStop: (id) => call("chat_stop", { id }),
    chatSteer: (id, text) => call("chat_steer", { id, text }),
    chatSetRuntime: (id, runtime) => call("chat_set_runtime", { id, runtime }),
    chatSetExtra: (id, extra) => call("chat_set_extra", { id, extra }),
    chatFoldersSet: (id, primary, folders) => call("chat_folders_set", { id, primary, folders }),
    chatPendingAccess: (id) => read("chat_pending_access", { id }),
    accessRespond: (chatId, requestId, allow) =>
      call("access_respond", { id: chatId, request: requestId, allow }),
    attachmentSave: ({ name, bytes, chatId }) =>
      call("attachment_save", { name, bytes, chatId: chatId ?? null }),
    agentsStatus: () => call("agents_status"),
    codexLoginStart: () => call("codex_login_start"),
    codexLoginCancel: () => call("codex_login_cancel"),
    codexLoginUrl: () => call("codex_login_url"),
    connectionsList: () => call("connections_list"),
    connectionSave: (connection, key) => call("connection_save", { connection, key: key ?? null }),
    connectionDelete: (id) => call("connection_delete", { id }),
    connectionTest: (draft) => call("connection_test", { draft }),
    agentsConfig: () => call("agents_config"),
    agentsReload: () => call("agents_reload"),

    onEvent(chatId, listener) {
      let set = events.get(chatId);
      if (!set) {
        set = new Set();
        events.set(chatId, set);
      }
      const off = subscribe(set, listener);
      const mine = set;
      return () => {
        off();
        if (mine.size === 0 && events.get(chatId) === mine) events.delete(chatId);
      };
    },
    onUpdated: (listener) => subscribe(updated, listener),
    onAccess: (listener) => subscribe(access, listener),
    onAccessResolved: (listener) => subscribe(resolved, listener),

    pickFolder:
      services.pickFolder ??
      (async () => {
        const picked = await invoke<string | string[] | null>("plugin:dialog|open", {
          options: { directory: true, multiple: false },
        });
        return Array.isArray(picked) ? (picked[0] ?? null) : picked;
      }),
    openUrl:
      services.openUrl ??
      (async (url) => {
        await invoke("plugin:opener|open_url", { url });
      }),
    confirm:
      services.confirm ??
      (async (message) =>
        (await invoke<string>("plugin:dialog|message", {
          message,
          kind: "warning",
          buttons: "OkCancel",
        })) === "Ok"),
    fileUrl: (path) => convertFileSrc(path),
  };
}

/**
 * An app's chat engine (this plugin) and shared store, made on first use:
 * `export const chats = tauriChatClient()`, then `chats.backend()`,
 * `chats.store()`, and `chats.reset()` between tests.
 */
export function tauriChatClient(services: TauriChatServices = {}): ChatClient {
  return createChatClient(() => tauriChatBackend(services));
}
