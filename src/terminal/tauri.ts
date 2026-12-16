// The Terminal tool's engine in a Tauri app: Voltron's Rust plugin
// (`tauri-plugin-voltron-terminal`). One listener per event for the app;
// views subscribe by session id.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { TerminalBackend, TerminalSnapshot } from "./backend";

const PLUGIN = "plugin:voltron-terminal|";

interface SessionInfo {
  id: string;
  title?: string;
  running?: boolean;
}

export function tauriTerminalBackend(): TerminalBackend {
  const outputs = new Map<string, Set<(data: string, start?: number) => void>>();
  const exits = new Set<(id: string, code: number | null) => void>();
  let listening: Promise<unknown> | null = null;
  const ensureListening = () => {
    listening ??= Promise.all([
      listen<{ id: string; data: string; start?: number }>(
        "voltron-terminal://output",
        ({ payload }) => {
          for (const cb of outputs.get(payload.id) ?? []) cb(payload.data, payload.start);
        },
      ),
      listen<{ id: string; code: number | null }>("voltron-terminal://exit", ({ payload }) => {
        for (const cb of exits) cb(payload.id, payload.code);
      }),
    ]).catch((e) => {
      // Let the next call try again instead of failing forever.
      listening = null;
      throw e;
    });
    return listening;
  };

  return {
    async open({ scope, cwd, command }) {
      await ensureListening();
      const session = await invoke<SessionInfo>(`${PLUGIN}open`, {
        scope,
        cwd: cwd ?? null,
        command: command ?? null,
      });
      return { id: session.id, title: session.title };
    },
    write: (id, data) => invoke(`${PLUGIN}write`, { id, data }),
    resize: (id, cols, rows) => invoke(`${PLUGIN}resize`, { id, cols, rows }),
    close: (id) => invoke(`${PLUGIN}close`, { id }),
    async buffer(id) {
      // Output after the snapshot must reach the views, so listen first.
      await ensureListening();
      const snapshot = await invoke<TerminalSnapshot | string>(`${PLUGIN}buffer`, { id });
      return typeof snapshot === "string" ? { data: snapshot } : snapshot;
    },
    async exists(id, scope) {
      const sessions = await invoke<SessionInfo[]>(`${PLUGIN}list`, { scope });
      return sessions.some((s) => s.id === id && s.running);
    },
    onOutput(id, listener) {
      void ensureListening();
      const set = outputs.get(id) ?? new Set();
      set.add(listener);
      outputs.set(id, set);
      return () => {
        set.delete(listener);
      };
    },
    onExit(listener) {
      void ensureListening();
      exits.add(listener);
      return () => {
        exits.delete(listener);
      };
    },
  };
}
