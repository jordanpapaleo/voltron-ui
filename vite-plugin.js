// Dev-only Vite plugin for apps that link Voltron UI from a local checkout.
// Vite doesn't watch node_modules, so changes to Voltron's built stylesheet
// would otherwise never reach a running app. This watches it and reloads.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const CSS = resolve(fileURLToPath(new URL(".", import.meta.url)), "dist/voltron.css");

export default function voltronDevReload() {
  return {
    name: "voltron-ui-dev-reload",
    apply: "serve",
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
