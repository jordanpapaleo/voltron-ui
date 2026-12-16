// @vitest-environment node
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import voltronDevReload, { VOLTRON_DEDUPE } from "../vite-plugin.js";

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

it("runs in dev and build (its stylesheet watch only exists on the dev server)", () => {
  const plugin = voltronDevReload();
  expect(plugin.name).toBe("voltron-ui-dev-reload");
  expect("apply" in plugin).toBe(false);
});

describe("one copy of each shared package", () => {
  const peers = Object.keys(
    JSON.parse(readFileSync(resolve(process.cwd(), "package.json"), "utf8")).peerDependencies,
  );

  it("plugin config includes every peerDependency in resolve.dedupe for build", () => {
    const config = voltronDevReload().config({}, { command: "build", mode: "production" });
    expect(config.resolve.dedupe).toEqual(expect.arrayContaining(peers));
    // ProseMirror comes in through @tiptap/pm, but the editor needs one copy too.
    expect(config.resolve.dedupe).toEqual(
      expect.arrayContaining(["prosemirror-model", "prosemirror-state", "prosemirror-view"]),
    );
  });

  it("and for serve; the list is exported for apps that configure it themselves", () => {
    const config = voltronDevReload().config({}, { command: "serve", mode: "development" });
    expect(config.resolve.dedupe).toEqual(VOLTRON_DEDUPE);
    expect(VOLTRON_DEDUPE).toEqual(expect.arrayContaining(peers));
  });

  it("includes prosemirror-markdown, whose serializer state the editor builds on, once", () => {
    // The markdown editor constructs prosemirror-markdown's MarkdownSerializerState
    // itself, so it is a peer: the app and tiptap-markdown must share that copy.
    expect(peers).toContain("prosemirror-markdown");
    expect(VOLTRON_DEDUPE.filter((name) => name === "prosemirror-markdown")).toHaveLength(1);
    expect(new Set(VOLTRON_DEDUPE).size).toBe(VOLTRON_DEDUPE.length);
  });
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
