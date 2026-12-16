// An app's chat engine and store, made on first use, and the folder its new
// chats start in. Every app had its own copy of both; each still chooses its
// engine (default Voltron's Tauri plugin) and its folder policy.
import { useEffect, useState } from "react";
import type { ChatBackend } from "./backend";
import { type ChatStore, createChatStore } from "./store";

export interface ChatClient {
  /** The app's chat engine. */
  backend(): ChatBackend;
  /** The app's shared chat store (every view of a chat reads it). */
  store(): ChatStore;
  /** Tests: drop the engine and store, as an app restart would. */
  reset(): void;
}

/** A lazily made backend and store for one app (`createChatClient(() => tauriChatBackend())`). */
export function createChatClient(makeBackend: () => ChatBackend): ChatClient {
  let backend: ChatBackend | null = null;
  let store: ChatStore | null = null;
  const client: ChatClient = {
    backend() {
      backend ??= makeBackend();
      return backend;
    },
    store() {
      store ??= createChatStore(client.backend());
      return store;
    },
    reset() {
      store?.dispose();
      store = null;
      backend = null;
    },
  };
  return client;
}

export interface FolderLookup {
  /** The folder; undefined when the lookup failed (reported once). */
  get(): Promise<string | undefined>;
  /** Tests: forget the cached answer. */
  reset(): void;
}

/**
 * The folder new chats start in, looked up once. The app supplies the lookup,
 * so its folder policy stays explicit (e.g. its own chat folder in app data).
 * A failure is reported once through `onError` and leaves chats with no folder.
 */
export function createFolderLookup(
  lookup: () => Promise<string>,
  onError: (message: string, error?: unknown) => void,
  failureMessage: string,
): FolderLookup {
  let pending: Promise<string | undefined> | null = null;
  return {
    get() {
      pending ??= lookup().catch((e) => {
        try {
          onError(failureMessage, e);
        } catch {
          // A broken reporter mustn't turn "no folder" into a failed lookup.
        }
        return undefined;
      });
      return pending;
    },
    reset() {
      pending = null;
    },
  };
}

/**
 * The looked-up folder: `null` until the lookup settles (so Chat never starts
 * before it has one), then the folder or undefined. Disabled, it stays `null`.
 */
export function useChatFolder(folder: FolderLookup, enabled = true): string | undefined | null {
  const [value, setValue] = useState<string | undefined | null>(null);
  useEffect(() => {
    // Another lookup, or switched off: unknown again until it settles.
    setValue(null);
    if (!enabled) return;
    let live = true;
    folder.get().then((f) => {
      if (live) setValue(f);
    });
    return () => {
      live = false;
    };
  }, [folder, enabled]);
  return value;
}
