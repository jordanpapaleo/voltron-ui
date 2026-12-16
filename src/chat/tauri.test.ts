const { invoke, listen, listeners, gate } = vi.hoisted(() => {
  const listeners = new Map<string, (event: { payload: unknown }) => void>();
  // While `gate.hold` is set, listen() resolves only when the test calls gate.open().
  const waiting: (() => void)[] = [];
  const gate = {
    hold: false,
    fail: null as unknown,
    open: () => {
      gate.hold = false;
      for (const w of waiting.splice(0)) w();
    },
  };
  return {
    invoke: vi.fn(),
    listeners,
    gate,
    listen: vi.fn(async (name: string, cb: (event: { payload: unknown }) => void) => {
      if (gate.hold) await new Promise<void>((r) => waiting.push(r));
      if (gate.fail) throw gate.fail;
      listeners.set(name, cb);
      return () => listeners.delete(name);
    }),
  };
});
vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  convertFileSrc: (path: string) => `asset://localhost${path}`,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen }));

import { chatFixture, stored, userMsg } from "../test/fake-chat-backend";
import { createChatStore } from "./store";
import { tauriChatBackend, tauriChatClient } from "./tauri";
import type { Connection, ConnectionDraft } from "./types";

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(null);
  listen.mockClear();
  listeners.clear();
  gate.hold = false;
  gate.fail = null;
});

const P = "plugin:voltron-chat|";
const fire = (name: string, payload: unknown) => listeners.get(name)?.({ payload });
const connection: Connection = {
  id: "",
  name: "OR",
  style: "anthropic",
  baseUrl: "https://x",
  signIn: "bearer",
  models: [],
  preset: null,
};
const draft: ConnectionDraft = {
  id: null,
  style: "openai",
  baseUrl: "https://y",
  signIn: "none",
  key: null,
};

it("maps every method to its plugin command with the plugin's argument names", async () => {
  const b = tauriChatBackend();
  const opts = { model: "m", mode: "agent" as const, connection: null };
  const att = { path: "/a.png", mediaType: "image/png", width: 1, height: 1 };
  await b.chatCreate({ scope: "s", runtime: "codex", primary: "/p", folders: ["/f"] });
  await b.chatCreate({ scope: "s", runtime: "claude-code" });
  await b.chatList("s");
  await b.chatGet("c1");
  await b.chatRename("c1", "T");
  await b.chatDelete("c1");
  await b.chatEvents("c1");
  await b.chatEvents("c1", 4);
  await b.chatSend("c1", "hi", [att], opts);
  await b.chatStop("c1");
  await b.chatSteer("c1", "also");
  await b.chatSetRuntime("c1", "codex");
  await b.chatSetExtra("c1", { pr: 1 });
  await b.chatFoldersSet("c1", null, ["/f"]);
  await b.chatPendingAccess("c1");
  await b.accessRespond("c1", "r1", true);
  await b.attachmentSave({ name: "image.png", bytes: [1, 2], chatId: "c1" });
  await b.attachmentSave({ name: "image.jpg", bytes: [3] });
  await b.agentsStatus();
  await b.codexLoginStart();
  await b.codexLoginCancel();
  await b.codexLoginUrl();
  await b.connectionsList();
  await b.connectionSave(connection, "sk");
  await b.connectionSave(connection);
  await b.connectionDelete("or1");
  await b.connectionTest(draft);
  await b.agentsConfig();
  await b.agentsReload();
  expect(invoke.mock.calls).toEqual([
    [`${P}chat_create`, { scope: "s", runtime: "codex", primary: "/p", folders: ["/f"] }],
    [`${P}chat_create`, { scope: "s", runtime: "claude-code", primary: null, folders: [] }],
    [`${P}chat_list`, { scope: "s" }],
    [`${P}chat_get`, { id: "c1" }],
    [`${P}chat_rename`, { id: "c1", title: "T" }],
    [`${P}chat_delete`, { id: "c1" }],
    [`${P}chat_events`, { id: "c1", after: 0 }],
    [`${P}chat_events`, { id: "c1", after: 4 }],
    [`${P}chat_send`, { id: "c1", text: "hi", attachments: [att], opts }],
    [`${P}chat_stop`, { id: "c1" }],
    [`${P}chat_steer`, { id: "c1", text: "also" }],
    [`${P}chat_set_runtime`, { id: "c1", runtime: "codex" }],
    [`${P}chat_set_extra`, { id: "c1", extra: { pr: 1 } }],
    [`${P}chat_folders_set`, { id: "c1", primary: null, folders: ["/f"] }],
    [`${P}chat_pending_access`, { id: "c1" }],
    [`${P}access_respond`, { id: "c1", request: "r1", allow: true }],
    [`${P}attachment_save`, { name: "image.png", bytes: [1, 2], chatId: "c1" }],
    [`${P}attachment_save`, { name: "image.jpg", bytes: [3], chatId: null }],
    [`${P}agents_status`, {}],
    [`${P}codex_login_start`, {}],
    [`${P}codex_login_cancel`, {}],
    [`${P}codex_login_url`, {}],
    [`${P}connections_list`, {}],
    [`${P}connection_save`, { connection, key: "sk" }],
    [`${P}connection_save`, { connection, key: null }],
    [`${P}connection_delete`, { id: "or1" }],
    [`${P}connection_test`, { draft }],
    [`${P}agents_config`, {}],
    [`${P}agents_reload`, {}],
  ]);
});

it("returns what the plugin returns, and rejects with an Error for its string errors", async () => {
  const b = tauriChatBackend();
  invoke.mockResolvedValueOnce(chatFixture());
  expect(await b.chatGet("c1")).toEqual(chatFixture());
  invoke.mockRejectedValueOnce("Chat not found: zz");
  const err = await b.chatGet("zz").catch((e) => e);
  expect(err).toBeInstanceOf(Error);
  expect(err.message).toBe("Chat not found: zz");
  expect(String(err)).toContain("Chat not found: zz");
});

it("routes chat events to that chat's listeners only, and stops on unsubscribe", async () => {
  const b = tauriChatBackend();
  const a = vi.fn();
  const other = vi.fn();
  const off = b.onEvent("c1", a);
  b.onEvent("c2", other);
  await vi.waitFor(() => expect(listeners.size).toBe(4));
  const e = userMsg("hi", 1);
  fire("voltron-chat://event", { chatId: "c1", event: e });
  expect(a).toHaveBeenCalledWith(e);
  expect(other).not.toHaveBeenCalled();
  off();
  fire("voltron-chat://event", { chatId: "c1", event: userMsg("again", 2) });
  expect(a).toHaveBeenCalledTimes(1);
});

it("routes updated, access and access-resolved events to every listener", async () => {
  const b = tauriChatBackend();
  const up = vi.fn();
  const acc = vi.fn();
  const offUp = b.onUpdated(up);
  const gone = vi.fn();
  b.onAccess(acc);
  b.onAccessResolved(gone);
  await vi.waitFor(() => expect(listeners.size).toBe(4));
  const chat = chatFixture({ title: "New" });
  fire("voltron-chat://updated", { chat });
  expect(up).toHaveBeenCalledWith(chat);
  const request = { id: "r1", path: "/x", reason: "why", exists: true };
  fire("voltron-chat://access", { chatId: "c1", request });
  expect(acc).toHaveBeenCalledWith("c1", request);
  fire("voltron-chat://access-resolved", { chatId: "c1", requestId: "r1" });
  expect(gone).toHaveBeenCalledWith("c1", "r1");
  offUp();
  fire("voltron-chat://updated", { chat });
  expect(up).toHaveBeenCalledTimes(1);
});

it("listens once per event for the whole backend, started eagerly", async () => {
  const b = tauriChatBackend();
  await vi.waitFor(() => expect(listen).toHaveBeenCalledTimes(4));
  b.onEvent("c1", () => {});
  b.onEvent("c2", () => {});
  b.onUpdated(() => {});
  b.onAccess(() => {});
  b.onAccessResolved(() => {});
  await b.chatEvents("c1");
  expect(listen).toHaveBeenCalledTimes(4);
  expect(listen.mock.calls.map((c) => c[0]).sort()).toEqual([
    "voltron-chat://access",
    "voltron-chat://access-resolved",
    "voltron-chat://event",
    "voltron-chat://updated",
  ]);
});

describe("no event is lost between history and the live stream", () => {
  it("history reads wait until the listeners are registered", async () => {
    gate.hold = true;
    const b = tauriChatBackend();
    const got = vi.fn();
    b.onEvent("c1", got);
    const history = b.chatEvents("c1");
    const access = b.chatPendingAccess("c1");
    const chat = b.chatGet("c1");
    await Promise.resolve();
    expect(invoke).not.toHaveBeenCalled();
    gate.open();
    await Promise.all([history, access, chat]);
    expect(invoke.mock.calls.map((c) => c[0])).toEqual([
      `${P}chat_events`,
      `${P}chat_pending_access`,
      `${P}chat_get`,
    ]);
    // An event the engine sends right after the history read reaches the subscriber.
    fire("voltron-chat://event", { chatId: "c1", event: userMsg("live", 3) });
    expect(got).toHaveBeenCalledTimes(1);
  });

  it("through the store: an event sent while history loads is applied once, in order", async () => {
    gate.hold = true;
    const b = tauriChatBackend();
    let reply: (v: unknown) => void = () => {};
    invoke.mockImplementation((cmd: string) => {
      if (cmd === `${P}chat_events`) return new Promise((r) => (reply = r));
      if (cmd === `${P}chat_get`) return Promise.resolve(chatFixture());
      return Promise.resolve([]);
    });
    const store = createChatStore(b);
    const loading = store.load("c1");
    gate.open();
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith(`${P}chat_events`, expect.anything()),
    );
    // The engine stored seq 1, then sends seq 2 live before the history reply lands.
    fire("voltron-chat://event", { chatId: "c1", event: userMsg("second", 2) });
    reply([userMsg("first", 1), userMsg("second", 2)]);
    await loading;
    const turns = store.getState().chats.c1.turns;
    expect(turns.map((t) => t.user?.text)).toEqual(["first", "second"]);
    fire("voltron-chat://event", { chatId: "c1", event: userMsg("third", 3) });
    expect(store.getState().chats.c1.turns.map((t) => t.user?.text)).toEqual([
      "first",
      "second",
      "third",
    ]);
  });

  it("unsubscribing before the listeners are ready leaves nothing behind", async () => {
    gate.hold = true;
    const b = tauriChatBackend();
    const got = vi.fn();
    const off = b.onEvent("c1", got);
    off();
    const upd = vi.fn();
    b.onUpdated(upd)();
    gate.open();
    await vi.waitFor(() => expect(listeners.size).toBe(4));
    fire("voltron-chat://event", { chatId: "c1", event: stored(1, { type: "messageSteered" }) });
    fire("voltron-chat://updated", { chat: chatFixture() });
    expect(got).not.toHaveBeenCalled();
    expect(upd).not.toHaveBeenCalled();
  });

  it("a failed listen fails the history read and is retried by the next one", async () => {
    gate.fail = new Error("no window");
    const b = tauriChatBackend();
    await expect(b.chatEvents("c1")).rejects.toThrow("no window");
    expect(invoke).not.toHaveBeenCalled();
    gate.fail = null;
    await b.chatEvents("c1");
    expect(invoke).toHaveBeenCalledWith(`${P}chat_events`, { id: "c1", after: 0 });
    // Only one live listener per event in the end.
    expect(listeners.size).toBe(4);
  });
});

describe("app services", () => {
  it("default to Tauri's dialog and opener plugins", async () => {
    const b = tauriChatBackend();
    invoke.mockResolvedValueOnce("/picked");
    expect(await b.pickFolder()).toBe("/picked");
    expect(invoke).toHaveBeenLastCalledWith("plugin:dialog|open", {
      options: { directory: true, multiple: false },
    });
    await b.openUrl("https://x.test");
    expect(invoke).toHaveBeenLastCalledWith("plugin:opener|open_url", { url: "https://x.test" });
    invoke.mockResolvedValueOnce("Ok");
    expect(await b.confirm("Delete it?")).toBe(true);
    expect(invoke).toHaveBeenLastCalledWith("plugin:dialog|message", {
      message: "Delete it?",
      kind: "warning",
      buttons: "OkCancel",
    });
    invoke.mockResolvedValueOnce("Cancel");
    expect(await b.confirm("Delete it?")).toBe(false);
    expect(b.fileUrl("/a b.png")).toBe("asset://localhost/a b.png");
  });

  it("can be replaced by the app", async () => {
    const pickFolder = vi.fn(async () => null);
    const openUrl = vi.fn(async () => {});
    const confirm = vi.fn(async () => true);
    const b = tauriChatBackend({ pickFolder, openUrl, confirm });
    await b.pickFolder();
    await b.openUrl("u");
    await b.confirm("m");
    expect(pickFolder).toHaveBeenCalled();
    expect(openUrl).toHaveBeenCalledWith("u");
    expect(confirm).toHaveBeenCalledWith("m");
    expect(invoke).not.toHaveBeenCalled();
  });
});

it("tauriChatClient makes one plugin backend on first use, and resets", () => {
  const chats = tauriChatClient();
  const backend = chats.backend();
  expect(chats.backend()).toBe(backend);
  expect(chats.store()).toBe(chats.store());
  chats.reset();
  expect(chats.backend()).not.toBe(backend);
});
