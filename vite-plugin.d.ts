// Typed structurally (no import from "vite") so an app's own Vite types accept
// it even when the library is linked with its own copy of Vite.

interface DevServerLike {
  watcher: {
    add(path: string): unknown;
    on(event: "change", listener: (file: string) => void): unknown;
  };
  moduleGraph: { invalidateAll(): void };
  ws: { send(payload: { type: "full-reload" }): void };
}

/** Packages an app must resolve to one copy (Voltron's peers, plus ProseMirror). */
export const VOLTRON_DEDUPE: string[];

/**
 * Dev and build: `resolve.dedupe` with `VOLTRON_DEDUPE`. Dev only: reloads the
 * app when Voltron UI's built stylesheet changes.
 */
export default function voltronDevReload(): {
  name: string;
  config(
    config?: unknown,
    env?: { command: "build" | "serve"; mode: string },
  ): { resolve: { dedupe: string[] } };
  configureServer(server: DevServerLike): void;
};
