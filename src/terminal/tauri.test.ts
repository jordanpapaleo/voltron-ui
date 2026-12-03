const { invoke, listeners } = vi.hoisted(() => ({
  invoke: vi.fn(),
  listeners: new Map<string, (event: { payload: unknown }) => void>(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, cb: (event: { payload: unknown }) => void) => {
    listeners.set(name, cb);
    return () => listeners.delete(name);
  }),
}));

import { tauriTerminalBackend } from "./tauri";

beforeEach(() => {
  invoke.mockReset();
  listeners.clear();
});

it("opens sessions through the plugin", async () => {
  invoke.mockResolvedValue({ id: "a", title: "zsh", scope: "app", running: true });
  const backend = tauriTerminalBackend();
  expect(await backend.open({ scope: "app", cwd: "/w" })).toEqual({ id: "a", title: "zsh" });
  expect(invoke).toHaveBeenCalledWith("plugin:voltron-terminal|open", {
    scope: "app",
    cwd: "/w",
    command: null,
  });
});

it("passes writes, resizes, closes and buffer reads to the plugin", async () => {
  invoke.mockResolvedValue("buf");
  const backend = tauriTerminalBackend();
  await backend.write("a", "ls\r");
  await backend.resize("a", 100, 30);
  await backend.close("a");
  expect(await backend.buffer("a")).toBe("buf");
  expect(invoke.mock.calls).toEqual([
    ["plugin:voltron-terminal|write", { id: "a", data: "ls\r" }],
    ["plugin:voltron-terminal|resize", { id: "a", cols: 100, rows: 30 }],
    ["plugin:voltron-terminal|close", { id: "a" }],
    ["plugin:voltron-terminal|buffer", { id: "a" }],
  ]);
});

it("a session exists while the plugin lists it as running in that scope", async () => {
  invoke.mockResolvedValue([
    { id: "a", running: true },
    { id: "b", running: false },
  ]);
  const backend = tauriTerminalBackend();
  expect(await backend.exists("a", "app")).toBe(true);
  expect(await backend.exists("b", "app")).toBe(false);
  expect(await backend.exists("z", "app")).toBe(false);
  expect(invoke).toHaveBeenCalledWith("plugin:voltron-terminal|list", { scope: "app" });
});

it("routes output events to that session's listeners, and exit events to all", async () => {
  const backend = tauriTerminalBackend();
  const a = vi.fn();
  const b = vi.fn();
  const exit = vi.fn();
  const stopA = backend.onOutput("a", a);
  backend.onOutput("b", b);
  backend.onExit(exit);
  await vi.waitFor(() => expect(listeners.size).toBe(2));
  listeners.get("voltron-terminal://output")?.({ payload: { id: "a", data: "hi" } });
  expect(a).toHaveBeenCalledWith("hi");
  expect(b).not.toHaveBeenCalled();
  stopA();
  listeners.get("voltron-terminal://output")?.({ payload: { id: "a", data: "again" } });
  expect(a).toHaveBeenCalledTimes(1);
  listeners.get("voltron-terminal://exit")?.({ payload: { id: "b", code: 0 } });
  expect(exit).toHaveBeenCalledWith("b", 0);
});
