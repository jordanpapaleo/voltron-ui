import {
  chatFixture,
  type FakeChatBackend,
  fakeChatBackend,
  stored,
  turnDone,
  userMsg,
} from "../test/fake-chat-backend";
import { type ChatStore, createChatStore } from "./store";

let backend: FakeChatBackend;
let store: ChatStore;

beforeEach(() => {
  backend = fakeChatBackend([chatFixture({ id: "c1" }), chatFixture({ id: "c8" })]);
  store = createChatStore(backend);
});

const msg = (seq: number, text: string) => stored(seq, { type: "textDone", text });

it("load fetches the chat and its stored events once and reduces them", async () => {
  backend.events.c1 = [userMsg("hi", 1), msg(2, "hello")];
  await store.load("c1");
  await store.load("c1");
  expect(backend.calls.filter((c) => c.cmd === "chat_events")).toHaveLength(1);
  expect(store.getState().chats.c1.turns[0].text).toBe("hello");
  expect(store.getState().chats.c1.chat?.title).toBe("Fix the login");
});

it("concurrent loads share one fetch", async () => {
  await Promise.all([store.load("c1"), store.load("c1")]);
  expect(backend.calls.filter((c) => c.cmd === "chat_events")).toHaveLength(1);
});

it("live events apply in order and stale stored seqs are ignored", async () => {
  backend.events.c1 = [userMsg("hi", 1)];
  await store.load("c1");
  backend.emit("c1", userMsg("hi", 1));
  backend.emit("c1", stored(0, { type: "textDelta", text: "he" }));
  backend.emit("c1", msg(2, "hey"));
  const turns = store.getState().chats.c1.turns;
  expect(turns).toHaveLength(1);
  expect(turns[0].text).toBe("hey");
});

it("subscribes to a chat's events once, however often it loads", async () => {
  await store.load("c1");
  await store.load("c1");
  expect(backend.listenerCount("c1")).toBe(1);
  store.dispose();
  expect(backend.listenerCount("c1")).toBe(0);
});

it("records the session info from sessionStarted", async () => {
  await store.load("c1");
  backend.emit(
    "c1",
    stored(1, {
      type: "sessionStarted",
      runtimeSessionId: "s",
      model: "claude-opus-5-5",
      skills: ["a", "b"],
      mcpServers: [{ name: "helm", status: "connected" }],
      tools: [],
      runtimeVersion: "2.1.328",
      slashCommands: [],
    }),
  );
  expect(store.getState().chats.c1.session?.skills).toEqual(["a", "b"]);
});

it("send passes text, attachments and options", async () => {
  const options = { model: null, mode: "agent", connection: null } as const;
  await store.send("c1", "go", [], options);
  expect(backend.calls).toContainEqual({
    cmd: "chat_send",
    args: { id: "c1", text: "go", attachments: [], opts: options },
  });
});

it("stop and steer reach the backend", async () => {
  await store.stop("c1");
  await store.steer("c1", "also B");
  expect(backend.calls.map((c) => c.cmd)).toEqual(["chat_stop", "chat_steer"]);
});

it("history still loads when live events arrived before the chat was opened", async () => {
  store.receive("c9", msg(3, "live"));
  backend.chats.c9 = chatFixture({ id: "c9" });
  backend.events.c9 = [userMsg("hi", 1), msg(2, "stored")];
  await store.load("c9");
  const turns = store.getState().chats.c9.turns;
  expect(turns).toHaveLength(1);
  expect(turns[0].text).toBe("stored\n\nlive");
});

it("events that arrive while loading are applied once", async () => {
  let release: (v: ReturnType<typeof msg>[]) => void = () => {};
  backend.handle(
    "chatEvents",
    () =>
      new Promise((r) => {
        release = r;
      }),
  );
  const opening = store.load("c8");
  backend.emit("c8", msg(2, "two"));
  backend.emit("c8", msg(3, "three"));
  release([userMsg("hi", 1), msg(2, "two")]);
  await opening;
  expect(store.getState().chats.c8.turns[0].text).toBe("two\n\nthree");
});

describe("opening a chat while it streams", () => {
  const delta = (text: string) => stored(0, { type: "textDelta", text });
  const thinking = (text: string) => stored(0, { type: "thinkingDelta", text });

  function slowHistory(chatId: string) {
    let release: (v: ReturnType<typeof msg>[]) => void = () => {};
    backend.handle(
      "chatEvents",
      () =>
        new Promise((r) => {
          release = r;
        }),
    );
    const opening = store.load(chatId);
    return { opening, release: (events: ReturnType<typeof msg>[]) => release(events) };
  }

  it("textDone in history plus a buffered delta of the same text renders once", async () => {
    const { opening, release } = slowHistory("c8");
    backend.emit("c8", delta("hel"));
    backend.emit("c8", delta("lo"));
    // History already holds the finished text; its live textDone hasn't come yet.
    release([userMsg("hi", 1), msg(2, "hello")]);
    await opening;
    const turn = store.getState().chats.c8.turns[0];
    expect([turn.text, turn.liveText]).toEqual(["hello", ""]);
  });

  it("deltas buffered before a finalizer already in history are dropped", async () => {
    const { opening, release } = slowHistory("c8");
    backend.emit("c8", delta("hello"));
    backend.emit("c8", msg(2, "hello"));
    backend.emit("c8", delta("next"));
    release([userMsg("hi", 1), msg(2, "hello")]);
    await opening;
    const turn = store.getState().chats.c8.turns[0];
    expect([turn.text, turn.liveText]).toEqual(["hello", "next"]);
  });

  it("a partial delta of finalized text clears when its duplicate textDone arrives", async () => {
    const { opening, release } = slowHistory("c8");
    backend.emit("c8", delta("hel"));
    release([userMsg("hi", 1), msg(2, "hello")]);
    await opening;
    backend.emit("c8", msg(2, "hello"));
    const turn = store.getState().chats.c8.turns[0];
    expect([turn.text, turn.liveText]).toEqual(["hello", ""]);
  });

  it("thinking finalized in history is not replayed from buffered deltas", async () => {
    const { opening, release } = slowHistory("c8");
    backend.emit("c8", thinking("hmm"));
    release([userMsg("hi", 1), stored(2, { type: "thinkingDone", text: "hmm", durationMs: 1000 })]);
    await opening;
    expect(store.getState().chats.c8.turns[0].liveThinking).toBe("");
  });

  it("deltas of a new segment after the finalized one still stream", async () => {
    const { opening, release } = slowHistory("c8");
    backend.emit("c8", delta("more"));
    release([userMsg("hi", 1), msg(2, "hello")]);
    await opening;
    const turn = store.getState().chats.c8.turns[0];
    expect([turn.text, turn.liveText]).toEqual(["hello", "more"]);
  });
});

it("a failed load can be retried", async () => {
  backend.handle("chatEvents", () => Promise.reject(new Error("db locked")));
  await expect(store.load("c1")).rejects.toThrow("db locked");
  backend.handle("chatEvents", async () => [userMsg("hi", 1)]);
  await store.load("c1");
  expect(store.getState().chats.c1.turns).toHaveLength(1);
});

it("rename, runtime, extra and folders apply the chat without an updated event", async () => {
  await store.load("c1");
  await store.rename("c1", "Better title");
  expect(store.getState().chats.c1.chat?.title).toBe("Better title");
  await store.setRuntime("c1", "codex");
  expect(store.getState().chats.c1.chat?.runtime).toBe("codex");
  await store.setExtra("c1", { prNumber: 4 });
  expect(store.getState().chats.c1.chat?.extra).toEqual({ prNumber: 4 });
  await store.setFolders("c1", "/code/app", ["/code/lib"]);
  expect(store.getState().chats.c1.chat?.folders).toEqual(["/code/lib"]);
  expect(backend.calls).toContainEqual({
    cmd: "chat_folders_set",
    args: { id: "c1", primary: "/code/app", folders: ["/code/lib"] },
  });
});

it("an updated event replaces a loaded chat's record", async () => {
  await store.load("c1");
  backend.emitUpdated(chatFixture({ id: "c1", status: "running", title: "Renamed elsewhere" }));
  expect(store.getState().chats.c1.chat).toMatchObject({
    status: "running",
    title: "Renamed elsewhere",
  });
});

it("remembers the model a send used", async () => {
  await store.load("c1");
  store.rememberChoice("c1", "claude-opus-5-5", "gw");
  expect(store.getState().chats.c1.chat).toMatchObject({
    model: "claude-opus-5-5",
    connection: "gw",
  });
});

it("delete removes the chat", async () => {
  await store.load("c1");
  await store.remove("c1");
  expect(backend.calls.some((c) => c.cmd === "chat_delete")).toBe(true);
  expect(store.getState().chats.c1).toBeUndefined();
});

describe("access requests", () => {
  const request = { id: "r1", path: "/code/lib", reason: "Shared types", exists: true };

  it("waiting requests load with the chat, and live ones are added once", async () => {
    backend.pending.c1 = [request];
    await store.load("c1");
    expect(store.getState().chats.c1.access).toEqual([request]);
    backend.emitAccess("c1", request);
    backend.emitAccess("c1", { ...request, id: "r2" });
    expect(store.getState().chats.c1.access.map((r) => r.id)).toEqual(["r1", "r2"]);
  });

  it("a failed pending-access fetch fails the load (no silent 'no cards'), and a retry restores the card", async () => {
    backend.pending.c1 = [request];
    const real = backend.chatPendingAccess;
    backend.handle("chatPendingAccess", () => Promise.reject(new Error("busy")));
    await expect(store.load("c1")).rejects.toThrow("busy");
    expect(store.getState().chats.c1.loaded).toBe(false);
    expect(store.getState().chats.c1.access).toEqual([]);
    backend.handle("chatPendingAccess", real);
    await store.load("c1");
    expect(store.getState().chats.c1.loaded).toBe(true);
    expect(store.getState().chats.c1.access).toEqual([request]);
  });

  it("answering one removes its card", async () => {
    backend.pending.c1 = [request];
    await store.load("c1");
    await store.respondAccess("c1", "r1", true);
    expect(backend.calls).toContainEqual({
      cmd: "access_respond",
      args: { id: "c1", request: "r1", allow: true },
    });
    expect(store.getState().chats.c1.access).toEqual([]);
  });

  it("a finished turn drops the chat's cards (the engine denied them), and only that chat's", async () => {
    backend.pending.c1 = [request];
    backend.pending.c8 = [{ ...request, id: "r8" }];
    await store.load("c1");
    await store.load("c8");
    backend.emit("c1", turnDone(1));
    expect(store.getState().chats.c1.access).toEqual([]);
    expect(store.getState().chats.c8.access.map((r) => r.id)).toEqual(["r8"]);
  });

  it("access resolved during load stays absent", async () => {
    let release: (v: (typeof request)[]) => void = () => {};
    backend.handle(
      "chatPendingAccess",
      () =>
        new Promise((r) => {
          release = r;
        }),
    );
    const opening = store.load("c1");
    backend.emitAccessResolved("c1", "r1");
    // The snapshot was taken before the request was resolved.
    release([request, { ...request, id: "r2" }]);
    await opening;
    expect(store.getState().chats.c1.access.map((r) => r.id)).toEqual(["r2"]);
    // A later request with a new id still shows.
    backend.emitAccess("c1", { ...request, id: "r3" });
    expect(store.getState().chats.c1.access.map((r) => r.id)).toEqual(["r2", "r3"]);
  });

  it("a request the engine reports resolved loses its card", async () => {
    backend.pending.c1 = [request, { ...request, id: "r2" }];
    await store.load("c1");
    backend.emitAccessResolved("c1", "r1");
    expect(store.getState().chats.c1.access.map((r) => r.id)).toEqual(["r2"]);
    // Unknown chats and requests are ignored.
    backend.emitAccessResolved("nope", "r2");
    backend.emitAccessResolved("c1", "gone");
    expect(store.getState().chats.c1.access.map((r) => r.id)).toEqual(["r2"]);
  });
});

it("notifies subscribers on change and stops after unsubscribe", async () => {
  const listener = vi.fn();
  const off = store.subscribe(listener);
  await store.load("c1");
  const n = listener.mock.calls.length;
  expect(n).toBeGreaterThan(0);
  off();
  backend.emit("c1", turnDone(5));
  expect(listener).toHaveBeenCalledTimes(n);
});
