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

/** Dev-only: reloads the app when Voltron UI's built stylesheet changes. */
export default function voltronDevReload(): {
  name: string;
  apply: "serve";
  configureServer(server: DevServerLike): void;
};
