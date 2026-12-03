// @vitest-environment node
import { EventEmitter } from "node:events";
import { resolve } from "node:path";
import voltronDevReload from "../vite-plugin.js";

/** The plugin's configureServer, called with a fake server. */
const configure = (server: unknown) =>
  (voltronDevReload().configureServer as (s: unknown) => void)(server);

function fakeServer() {
  const watcher = Object.assign(new EventEmitter(), { add: vi.fn() });
  return {
    watcher,
    moduleGraph: { invalidateAll: vi.fn() },
    ws: { send: vi.fn() },
  };
}

it("is a dev-server-only plugin", () => {
  const plugin = voltronDevReload();
  expect(plugin.name).toBe("voltron-ui-dev-reload");
  expect(plugin.apply).toBe("serve");
});

it("watches Voltron's stylesheet and fully reloads the app when it changes", () => {
  const server = fakeServer();
  configure(server);
  const css = resolve(process.cwd(), "dist/voltron.css");
  expect(server.watcher.add).toHaveBeenCalledWith(css);
  server.watcher.emit("change", "/somewhere/else.css");
  expect(server.ws.send).not.toHaveBeenCalled();
  server.watcher.emit("change", css);
  expect(server.moduleGraph.invalidateAll).toHaveBeenCalled();
  expect(server.ws.send).toHaveBeenCalledWith({ type: "full-reload" });
});
