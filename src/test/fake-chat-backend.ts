// An in-memory ChatBackend for tests. Calls are recorded under the plugin's
// command names; `handle` overrides a method; `emit*` fire window events.
import type { ChatBackend } from "../chat/backend";
import type { AccessRequest, Chat, ChatEvent, StoredEvent } from "../chat/types";

export function chatFixture(over: Partial<Chat> = {}): Chat {
  return {
    id: "c1",
    scope: "w1",
    title: "Fix the login",
    runtime: "claude-code",
    runtimeSessionId: null,
    model: null,
    connection: null,
    status: "idle",
    primaryFolder: "/code/app",
    folders: [],
    updatedAt: "2026-12-03T09:00:00Z",
    extra: {},
    ...over,
  };
}

export const stored = (seq: number, event: ChatEvent, at = ""): StoredEvent => ({
  seq,
  at,
  event,
});

export const userMsg = (text: string, seq: number, queued = false) =>
  stored(seq, { type: "userMessage", text, queued, attachments: [] });

export const turnDone = (seq: number) =>
  stored(seq, {
    type: "turnFinished",
    inputTokens: 1,
    outputTokens: 1,
    contextWindow: 10,
    costUsd: 0,
    stopped: false,
    requestInputTokens: 1,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  });

export interface FakeChatBackend extends ChatBackend {
  calls: { cmd: string; args: Record<string, unknown> }[];
  chats: Record<string, Chat>;
  events: Record<string, StoredEvent[]>;
  pending: Record<string, AccessRequest[]>;
  handle<K extends keyof ChatBackend>(name: K, impl: ChatBackend[K]): void;
  emit(chatId: string, event: StoredEvent): void;
  emitUpdated(chat: Chat): void;
  emitAccess(chatId: string, request: AccessRequest): void;
  emitAccessResolved(chatId: string, requestId: string): void;
  listenerCount(chatId: string): number;
}

export function fakeChatBackend(initial: Chat[] = [chatFixture()]): FakeChatBackend {
  const eventListeners = new Map<string, Set<(e: StoredEvent) => void>>();
  const updatedListeners = new Set<(c: Chat) => void>();
  const accessListeners = new Set<(id: string, r: AccessRequest) => void>();
  const resolvedListeners = new Set<(id: string, requestId: string) => void>();
  const chats: Record<string, Chat> = Object.fromEntries(initial.map((c) => [c.id, c]));
  const record = (cmd: string, args: Record<string, unknown> = {}) => {
    fake.calls.push({ cmd, args });
  };
  const known = (id: string) => {
    const c = fake.chats[id];
    if (!c) throw new Error(`Chat not found: ${id}`);
    return c;
  };

  const fake: FakeChatBackend = {
    calls: [],
    chats,
    events: {},
    pending: {},
    handle(name, impl) {
      (fake as unknown as Record<string, unknown>)[name] = impl;
    },
    emit(chatId, event) {
      for (const l of eventListeners.get(chatId) ?? []) l(event);
    },
    emitUpdated(chat) {
      for (const l of updatedListeners) l(chat);
    },
    emitAccess(chatId, request) {
      for (const l of accessListeners) l(chatId, request);
    },
    emitAccessResolved(chatId, requestId) {
      for (const l of resolvedListeners) l(chatId, requestId);
    },
    listenerCount(chatId) {
      return eventListeners.get(chatId)?.size ?? 0;
    },

    async chatCreate(input) {
      record("chat_create", { ...input });
      const chat = chatFixture({
        id: `c${Object.keys(fake.chats).length + 1}`,
        scope: input.scope,
        runtime: input.runtime,
        primaryFolder: input.primary ?? null,
        folders: input.folders ?? [],
        title: "New chat",
      });
      fake.chats[chat.id] = chat;
      return chat;
    },
    async chatList(scope) {
      record("chat_list", { scope });
      return Object.values(fake.chats).filter((c) => c.scope === scope);
    },
    async chatGet(id) {
      record("chat_get", { id });
      return known(id);
    },
    async chatRename(id, title) {
      record("chat_rename", { id, title });
      fake.chats[id] = { ...known(id), title };
    },
    async chatDelete(id) {
      record("chat_delete", { id });
      delete fake.chats[id];
    },
    async chatEvents(id, after) {
      record("chat_events", after === undefined ? { id } : { id, after });
      return (fake.events[id] ?? []).filter((e) => e.seq > (after ?? 0));
    },
    async chatSend(id, text, attachments, opts) {
      record("chat_send", { id, text, attachments, opts });
    },
    async chatStop(id) {
      record("chat_stop", { id });
    },
    async chatSteer(id, text) {
      record("chat_steer", { id, text });
    },
    async chatSetRuntime(id, runtime) {
      record("chat_set_runtime", { id, runtime });
      fake.chats[id] = { ...known(id), runtime };
      return fake.chats[id];
    },
    async chatSetExtra(id, extra) {
      record("chat_set_extra", { id, extra });
      fake.chats[id] = { ...known(id), extra };
      return fake.chats[id];
    },
    async chatFoldersSet(id, primary, folders) {
      record("chat_folders_set", { id, primary, folders });
      fake.chats[id] = { ...known(id), primaryFolder: primary, folders };
      return fake.chats[id];
    },
    async chatPendingAccess(id) {
      record("chat_pending_access", { id });
      return fake.pending[id] ?? [];
    },
    async accessRespond(id, request, allow) {
      record("access_respond", { id, request, allow });
      fake.pending[id] = (fake.pending[id] ?? []).filter((r) => r.id !== request);
    },
    async attachmentSave(input) {
      record("attachment_save", { ...input });
      const ext = input.name.split(".").pop() ?? "";
      const mediaType = ext === "jpg" ? "image/jpeg" : `image/${ext}`;
      return { path: `/data/attachments/${Math.random()}.${ext}`, mediaType, width: 4, height: 4 };
    },
    async agentsStatus() {
      record("agents_status");
      return {
        claude: {
          installed: true,
          path: "/bin/claude",
          version: "2",
          loggedIn: true,
          authMethod: "claude.ai",
          email: null,
          plan: null,
          loginExpiresAt: null,
        },
        codex: { installed: false, version: null, signedIn: false, plan: null, models: [] },
      };
    },
    async codexLoginStart() {
      record("codex_login_start");
      return { installed: true, version: "1", signedIn: true, plan: "plus", models: [] };
    },
    async codexLoginCancel() {
      record("codex_login_cancel");
    },
    async codexLoginUrl() {
      record("codex_login_url");
      return null;
    },
    async connectionsList() {
      record("connections_list");
      return [];
    },
    async connectionSave(connection, key) {
      record("connection_save", { connection, key });
      return { connection, hasKey: Boolean(key) };
    },
    async connectionDelete(id) {
      record("connection_delete", { id });
    },
    async connectionTest(draft) {
      record("connection_test", { draft });
      return { reachable: false, models: [], error: null };
    },
    async agentsConfig() {
      record("agents_config");
      return {
        root: "/home/.agents",
        exists: false,
        skills: [],
        agents: [],
        commands: [],
        agentsMd: null,
      };
    },
    async agentsReload() {
      record("agents_reload");
      return {
        root: "/home/.agents",
        exists: false,
        skills: [],
        agents: [],
        commands: [],
        agentsMd: null,
      };
    },

    onEvent(chatId, listener) {
      let set = eventListeners.get(chatId);
      if (!set) {
        set = new Set();
        eventListeners.set(chatId, set);
      }
      set.add(listener);
      return () => {
        set.delete(listener);
      };
    },
    onUpdated(listener) {
      updatedListeners.add(listener);
      return () => {
        updatedListeners.delete(listener);
      };
    },
    onAccess(listener) {
      accessListeners.add(listener);
      return () => {
        accessListeners.delete(listener);
      };
    },
    onAccessResolved(listener) {
      resolvedListeners.add(listener);
      return () => {
        resolvedListeners.delete(listener);
      };
    },
    async pickFolder() {
      record("pick_folder");
      return null;
    },
    async openUrl(url) {
      record("open_url", { url });
    },
    async confirm(message) {
      record("confirm", { message });
      return true;
    },
    fileUrl: (path) => `asset://localhost${path}`,
  };
  return fake;
}
