// What the chat UI needs from a chat engine. The Tauri adapter
// (`@jordanpapaleo/voltron-ui/chat/tauri`) implements it with Voltron's chat
// plugin (`plugin:voltron-chat|<command>`); tests use a fake. Methods mirror
// the plugin's commands; errors reject the promise.
import type {
  AccessRequest,
  AgentsConfig,
  AgentsStatus,
  Attachment,
  Chat,
  CodexStatus,
  Connection,
  ConnectionCheck,
  ConnectionDraft,
  ConnectionView,
  SendOptions,
  StoredEvent,
} from "./types";

export interface NewChat {
  scope: string;
  /** "claude-code" or "codex". */
  runtime: string;
  primary?: string | null;
  folders?: string[];
}

export interface ChatBackend {
  // Chats
  chatCreate(input: NewChat): Promise<Chat>;
  chatList(scope: string): Promise<Chat[]>;
  chatGet(id: string): Promise<Chat>;
  /** Emits no `updated` event; the store applies the title itself. */
  chatRename(id: string, title: string): Promise<void>;
  chatDelete(id: string): Promise<void>;

  // Turns
  /** Stored events with `seq` greater than `after` (default 0: all). */
  chatEvents(id: string, after?: number): Promise<StoredEvent[]>;
  chatSend(
    id: string,
    text: string,
    attachments: Attachment[],
    options: SendOptions,
  ): Promise<void>;
  chatStop(id: string): Promise<void>;
  chatSteer(id: string, text: string): Promise<void>;
  /** Returns the updated chat (no `updated` event). */
  chatSetRuntime(id: string, runtime: string): Promise<Chat>;
  /** Returns the updated chat (no `updated` event). */
  chatSetExtra(id: string, extra: Record<string, unknown>): Promise<Chat>;

  // Folders and access
  chatFoldersSet(id: string, primary: string | null, folders: string[]): Promise<Chat>;
  /** Access requests still waiting for an answer (cards survive a reload). */
  chatPendingAccess(id: string): Promise<AccessRequest[]>;
  accessRespond(chatId: string, requestId: string, allow: boolean): Promise<void>;

  // Files
  /** The media type comes from `name`'s extension, so pass e.g. `image.png`. */
  attachmentSave(input: { name: string; bytes: number[]; chatId?: string }): Promise<Attachment>;

  // Sign-in
  agentsStatus(): Promise<AgentsStatus>;
  /** Runs `codex login`; resolves when sign-in ends (rejects on cancel, failure or timeout). */
  codexLoginStart(): Promise<CodexStatus>;
  codexLoginCancel(): Promise<void>;
  /** The sign-in page, once Codex printed it. */
  codexLoginUrl(): Promise<string | null>;

  // Connections
  connectionsList(): Promise<ConnectionView[]>;
  /** A non-empty key goes to the Keychain; null or omitted keeps the saved one. */
  connectionSave(connection: Connection, key?: string | null): Promise<ConnectionView>;
  connectionDelete(id: string): Promise<void>;
  /** Lists an endpoint's models; never rejects for an unreachable endpoint. */
  connectionTest(draft: ConnectionDraft): Promise<ConnectionCheck>;

  // The user's ~/.agents
  /** Its commands, skills and agents (the `/` menu offers them before the session reports its own). */
  agentsConfig(): Promise<AgentsConfig>;
  /** Ends idle chats so their next message reloads ~/.agents, then scans again. */
  agentsReload(): Promise<AgentsConfig>;

  // Events. Each returns an unsubscribe.
  onEvent(chatId: string, listener: (event: StoredEvent) => void): () => void;
  onUpdated(listener: (chat: Chat) => void): () => void;
  onAccess(listener: (chatId: string, request: AccessRequest) => void): () => void;
  /**
   * An access request was answered: by the user (maybe in another window), or
   * denied by the engine because its turn or agent ended. Its card goes away.
   */
  onAccessResolved(listener: (chatId: string, requestId: string) => void): () => void;

  // App services
  /** A native folder picker; null when cancelled. */
  pickFolder(): Promise<string | null>;
  openUrl(url: string): Promise<void>;
  /** A yes/no question (e.g. before deleting a chat). */
  confirm(message: string): Promise<boolean>;
  /** A URL the webview can load for a local file (attachment previews). */
  fileUrl(path: string): string;
}
