// Per-chat conversation state built from chat events: stored history on load,
// then live events from the backend. One store per backend, shared by every
// view of a chat, so two views of one chat always agree. Ported from Forge's
// chat store (Zustand there; `useSyncExternalStore` here).
import { useSyncExternalStore } from "react";
import type { ChatBackend } from "./backend";
import { applyEvent, type Turn } from "./turns";
import type { AccessRequest, Attachment, Chat, ChatEvent, SendOptions, StoredEvent } from "./types";

/** What the session reported at start: the `sessionStarted` event's fields we keep. */
export type SessionInfo = Pick<
  Extract<ChatEvent, { type: "sessionStarted" }>,
  "model" | "skills" | "mcpServers" | "runtimeVersion" | "slashCommands"
>;

export interface ChatState {
  /** The chat's record (title, agent, folders…); undefined until loaded. */
  chat?: Chat;
  turns: Turn[];
  lastSeq: number;
  session?: SessionInfo;
  /** False until stored history is loaded; live events wait in `buffer`. */
  loaded: boolean;
  buffer: StoredEvent[];
  /** The agent's folder requests still waiting for an answer. */
  access: AccessRequest[];
}

export interface ChatStoreState {
  chats: Record<string, ChatState>;
}

export interface ChatStore {
  getState(): ChatStoreState;
  subscribe(listener: () => void): () => void;
  /**
   * Loads a chat's record, history and waiting access requests, and follows
   * its live events. Safe to call repeatedly; later calls share the first.
   */
  load(chatId: string): Promise<void>;
  /** Applies one event (the store calls it for live events; exposed for adapters and tests). */
  receive(chatId: string, event: StoredEvent): void;
  send(
    chatId: string,
    text: string,
    attachments: Attachment[],
    options: SendOptions,
  ): Promise<void>;
  stop(chatId: string): Promise<void>;
  steer(chatId: string, text: string): Promise<void>;
  rename(chatId: string, title: string): Promise<void>;
  /** Deletes the chat in the engine and forgets it here. */
  remove(chatId: string): Promise<void>;
  setRuntime(chatId: string, runtime: string): Promise<Chat>;
  setExtra(chatId: string, extra: Record<string, unknown>): Promise<Chat>;
  setFolders(chatId: string, primary: string | null, folders: string[]): Promise<Chat>;
  respondAccess(chatId: string, requestId: string, allow: boolean): Promise<void>;
  /** Applies a chat record (e.g. from the app's own list). */
  upsertChat(chat: Chat): void;
  /** Records the model a send used, so reopening the chat offers it (the engine saves it too). */
  rememberChoice(chatId: string, model: string | null, connection: string | null): void;
  /** Stops following the backend's events. */
  dispose(): void;
}

const EMPTY_STATE: ChatState = { turns: [], lastSeq: 0, loaded: false, buffer: [], access: [] };

function withSession(state: ChatState, stored: StoredEvent): ChatState {
  const e = stored.event;
  if (e.type !== "sessionStarted") return state;
  return {
    ...state,
    session: {
      model: e.model,
      skills: e.skills,
      mcpServers: e.mcpServers,
      runtimeVersion: e.runtimeVersion,
      slashCommands: e.slashCommands ?? [],
    },
  };
}

const isDelta = (s: StoredEvent) =>
  s.event.type === "textDelta" || s.event.type === "thinkingDelta";

/** The running turn without its streamed text or thinking (its finalizer is in already). */
function clearLive(turns: Turn[], field: "liveText" | "liveThinking"): Turn[] {
  const i = turns.findIndex((t) => t.status === "running");
  if (i < 0 || !turns[i][field]) return turns;
  const next = [...turns];
  next[i] = { ...turns[i], [field]: "" };
  return next;
}

function apply(state: ChatState, stored: StoredEvent): ChatState {
  if (stored.seq > 0 && stored.seq <= state.lastSeq) {
    // A finalizer already applied from history: any streamed text still
    // showing is its deltas (deltas aren't stored, so they replayed live).
    const type = stored.event.type;
    if (type !== "textDone" && type !== "thinkingDone") return state;
    const turns = clearLive(state.turns, type === "textDone" ? "liveText" : "liveThinking");
    return turns === state.turns ? state : { ...state, turns };
  }
  return withSession(
    {
      ...state,
      turns: applyEvent(state.turns, stored.event, stored.at || new Date().toISOString()),
      lastSeq: stored.seq > 0 ? stored.seq : state.lastSeq,
    },
    stored,
  );
}

/**
 * The buffered live events to apply after history (whose last seq is
 * `historySeq`). Deltas aren't stored (seq 0), so drop those whose segment
 * history already finalized: any before a buffered event history holds, and
 * a leading run that adds up to history's last text or thinking exactly.
 */
function liveSince(history: StoredEvent[], buffer: StoredEvent[], historySeq: number) {
  let watermark = -1;
  buffer.forEach((s, i) => {
    if (s.seq > 0 && s.seq <= historySeq) watermark = i;
  });
  const after = buffer.slice(watermark + 1);
  const end = after.findIndex((s) => s.seq > 0);
  const leading = end < 0 ? after : after.slice(0, end);
  const last = history.at(-1)?.event;
  const finalized = (type: "textDelta" | "thinkingDelta") => {
    const done = type === "textDelta" ? "textDone" : "thinkingDone";
    if (last?.type !== done) return false;
    const text = leading.map((s) => (s.event.type === type ? s.event.text : "")).join("");
    return text !== "" && text === last.text;
  };
  const drop = new Set(
    leading.filter(
      (s) =>
        (s.event.type === "textDelta" && finalized("textDelta")) ||
        (s.event.type === "thinkingDelta" && finalized("thinkingDelta")),
    ),
  );
  return buffer.filter((s, i) => (i > watermark || !isDelta(s)) && !drop.has(s));
}

export function createChatStore(backend: ChatBackend): ChatStore {
  let state: ChatStoreState = { chats: {} };
  const listeners = new Set<() => void>();
  const loading = new Map<string, Promise<void>>();
  const followed = new Map<string, () => void>();
  /** Access requests resolved while their chat was loading. */
  const tombstones = new Map<string, Set<string>>();
  const bury = (chatId: string, requestId: string) => {
    if (!loading.has(chatId)) return;
    const set = tombstones.get(chatId) ?? new Set<string>();
    set.add(requestId);
    tombstones.set(chatId, set);
  };
  let globalOff: (() => void) | null = null;

  const get = (chatId: string) => state.chats[chatId];
  const setChat = (chatId: string, next: ChatState) => {
    state = { chats: { ...state.chats, [chatId]: next } };
    for (const l of listeners) l();
  };
  const update = (chatId: string, fn: (s: ChatState) => ChatState) =>
    setChat(chatId, fn(get(chatId) ?? { ...EMPTY_STATE }));
  const applyChat = (chat: Chat) => {
    update(chat.id, (s) => ({ ...s, chat }));
    return chat;
  };
  const addAccess = (chatId: string, request: AccessRequest) => {
    const current = get(chatId);
    if (!current || current.access.some((r) => r.id === request.id)) return;
    setChat(chatId, { ...current, access: [...current.access, request] });
  };
  const dropAccess = (chatId: string, keep: (r: AccessRequest) => boolean) => {
    const current = get(chatId);
    if (!current || current.access.every(keep)) return;
    setChat(chatId, { ...current, access: current.access.filter(keep) });
  };

  function listenGlobally() {
    if (globalOff) return;
    const offUpdated = backend.onUpdated((chat) => {
      if (get(chat.id)) applyChat(chat);
    });
    const offAccess = backend.onAccess(addAccess);
    const offResolved = backend.onAccessResolved((chatId, requestId) => {
      bury(chatId, requestId);
      dropAccess(chatId, (r) => r.id !== requestId);
    });
    globalOff = () => {
      offUpdated();
      offAccess();
      offResolved();
    };
  }

  const store: ChatStore = {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    receive(chatId, stored) {
      const current = get(chatId) ?? { ...EMPTY_STATE };
      let next = current.loaded
        ? apply(current, stored)
        : { ...current, buffer: [...current.buffer, stored] };
      // A request can't outlive its turn: the engine denies the rest.
      if (stored.event.type === "turnFinished" && next.access.length > 0) {
        next = { ...next, access: [] };
      }
      setChat(chatId, next);
    },
    load(chatId) {
      if (get(chatId)?.loaded) return Promise.resolve();
      const pending = loading.get(chatId);
      if (pending) return pending;
      listenGlobally();
      if (!get(chatId)) setChat(chatId, { ...EMPTY_STATE });
      // Follow live events first; they wait in the buffer until history is in.
      if (!followed.has(chatId)) {
        followed.set(
          chatId,
          backend.onEvent(chatId, (e) => store.receive(chatId, e)),
        );
      }
      const run = (async () => {
        const [chat, events, access] = await Promise.all([
          backend.chatGet(chatId),
          backend.chatEvents(chatId),
          // Not optional: it is the only way a waiting card comes back after a
          // reload. A failure fails the load, which stays retryable.
          backend.chatPendingAccess(chatId),
        ]);
        const current = get(chatId) ?? { ...EMPTY_STATE };
        let next: ChatState = { ...EMPTY_STATE, chat, loaded: true };
        for (const s of events) next = apply(next, s);
        // Live events that arrived before or during the load, minus duplicates.
        for (const s of liveSince(events, current.buffer, next.lastSeq)) next = apply(next, s);
        // Requests resolved while loading stay gone, even if the snapshot predates that.
        const gone = tombstones.get(chatId) ?? new Set<string>();
        const seen = new Set(access.map((r) => r.id));
        next.access = [...access, ...current.access.filter((r) => !seen.has(r.id))].filter(
          (r) => !gone.has(r.id),
        );
        setChat(chatId, next);
      })().finally(() => {
        loading.delete(chatId);
        tombstones.delete(chatId);
      });
      loading.set(chatId, run);
      return run;
    },
    async send(chatId, text, attachments, options) {
      await backend.chatSend(chatId, text, attachments, options);
    },
    async stop(chatId) {
      await backend.chatStop(chatId);
    },
    async steer(chatId, text) {
      await backend.chatSteer(chatId, text);
    },
    async rename(chatId, title) {
      await backend.chatRename(chatId, title);
      const chat = get(chatId)?.chat;
      if (chat) applyChat({ ...chat, title });
    },
    async remove(chatId) {
      await backend.chatDelete(chatId);
      followed.get(chatId)?.();
      followed.delete(chatId);
      const { [chatId]: _gone, ...rest } = state.chats;
      state = { chats: rest };
      for (const l of listeners) l();
    },
    async setRuntime(chatId, runtime) {
      return applyChat(await backend.chatSetRuntime(chatId, runtime));
    },
    async setExtra(chatId, extra) {
      return applyChat(await backend.chatSetExtra(chatId, extra));
    },
    async setFolders(chatId, primary, folders) {
      return applyChat(await backend.chatFoldersSet(chatId, primary, folders));
    },
    async respondAccess(chatId, requestId, allow) {
      await backend.accessRespond(chatId, requestId, allow);
      bury(chatId, requestId);
      const current = get(chatId);
      if (current) {
        setChat(chatId, { ...current, access: current.access.filter((r) => r.id !== requestId) });
      }
    },
    upsertChat: (chat) => {
      applyChat(chat);
    },
    rememberChoice(chatId, model, connection) {
      const chat = get(chatId)?.chat;
      if (chat && (chat.model !== model || chat.connection !== connection)) {
        applyChat({ ...chat, model, connection });
      }
    },
    dispose() {
      for (const off of followed.values()) off();
      followed.clear();
      globalOff?.();
      globalOff = null;
    },
  };
  return store;
}

/** One chat's state from the store; re-renders when it changes. */
export function useChat(store: ChatStore, chatId: string): ChatState | undefined {
  return useSyncExternalStore(store.subscribe, () => store.getState().chats[chatId]);
}
