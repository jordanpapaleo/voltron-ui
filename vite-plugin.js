// Vite plugin for apps that use Voltron UI.
// - Dev and build: one copy of each package Voltron shares with the app (its
//   peerDependencies, plus ProseMirror), so a linked checkout never brings a
//   second React or TipTap (`resolve.dedupe`).
// - Dev only: Vite doesn't watch node_modules, so changes to Voltron's built
//   stylesheet would otherwise never reach a running app. This watches it and
//   reloads.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
const CSS = resolve(ROOT, "dist/voltron.css");
const PEERS = Object.keys(
  JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8")).peerDependencies ?? {},
);

/**
 * Packages an app must resolve to one copy: Voltron's peers (prosemirror-markdown
 * among them), plus ProseMirror's core via @tiptap/pm.
 */
export const VOLTRON_DEDUPE = [
  ...new Set([
    ...PEERS,
    "prosemirror-model",
    "prosemirror-state",
    "prosemirror-view",
    "prosemirror-transform",
  ]),
];

export default function voltronDevReload() {
  return {
    name: "voltron-ui-dev-reload",
    // Merged with the app's own config, for `vite` and `vite build` alike.
    config() {
      return { resolve: { dedupe: [...VOLTRON_DEDUPE] } };
    },
    // Only the dev server calls this.
    configureServer(server) {
      server.watcher.add(CSS);
      server.watcher.on("change", (file) => {
        if (resolve(file) !== CSS) return;
        server.moduleGraph.invalidateAll();
        server.ws.send({ type: "full-reload" });
      });
    },
  };
}
