import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  chatFixture,
  type FakeChatBackend,
  fakeChatBackend,
  stored,
  turnDone,
  userMsg,
} from "../test/fake-chat-backend";
import { ChatView, type ChatViewProps } from "./ChatView";
import { buildModelOptions, type ModelSources } from "./model-options";
import { type ChatStore, createChatStore } from "./store";

let backend: FakeChatBackend;
let store: ChatStore;
let models: ModelSources;

beforeEach(() => {
  backend = fakeChatBackend([chatFixture({ id: "c1" })]);
  store = createChatStore(backend);
  models = { codex: null, views: [], checks: {} };
  Element.prototype.scrollIntoView = vi.fn();
});

function renderView(props: Partial<ChatViewProps> = {}) {
  return render(
    <ChatView
      chatId="c1"
      backend={backend}
      store={store}
      modelOptions={buildModelOptions(models)}
      {...props}
    />,
  );
}

const receive = (event: Parameters<FakeChatBackend["emit"]>[1]) =>
  act(() => backend.emit("c1", event));

const box = () => screen.getByRole("textbox", { name: "Message the agent" });

it("an empty chat shows a prompt and the composer", async () => {
  renderView();
  expect(await screen.findByText("What should we work on?")).toBeInTheDocument();
  expect(box()).toBeInTheDocument();
});

it("sending calls chat_send and scrolls to the new message", async () => {
  renderView();
  await screen.findByText("What should we work on?");
  await userEvent.type(box(), "go{Enter}");
  expect(backend.calls.some((c) => c.cmd === "chat_send" && c.args.text === "go")).toBe(true);
  receive(userMsg("go", 1));
  expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
});

it("the running bar shows while running; Stop and ⌃C both stop", async () => {
  renderView();
  await screen.findByText("What should we work on?");
  receive(userMsg("go", 1));
  const stop = screen.getByRole("button", { name: /Stop/ });
  await userEvent.click(stop);
  fireEvent.keyDown(box(), { key: "c", ctrlKey: true });
  await waitFor(() => expect(backend.calls.filter((c) => c.cmd === "chat_stop")).toHaveLength(2));
  receive(turnDone(2));
  expect(screen.queryByRole("button", { name: /Stop/ })).not.toBeInTheDocument();
});

describe("⌃C stops only the focused chat", () => {
  const stops = () => backend.calls.filter((c) => c.cmd === "chat_stop");

  it("Ctrl+C in another element does not stop a running chat", async () => {
    render(
      <>
        <input aria-label="Elsewhere" />
        <ChatView
          chatId="c1"
          backend={backend}
          store={store}
          modelOptions={buildModelOptions(models)}
        />
      </>,
    );
    await screen.findByText("What should we work on?");
    receive(userMsg("go", 1));
    const elsewhere = screen.getByRole("textbox", { name: "Elsewhere" });
    elsewhere.focus();
    fireEvent.keyDown(elsewhere, { key: "c", ctrlKey: true });
    fireEvent.keyDown(document.body, { key: "c", ctrlKey: true });
    await act(async () => {});
    expect(stops()).toHaveLength(0);
  });

  it("Ctrl+C with selected text does not stop", async () => {
    renderView();
    await screen.findByText("What should we work on?");
    receive(userMsg("copy this", 1));
    const bubble = screen.getByText("copy this");
    const range = document.createRange();
    range.selectNodeContents(bubble);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    const event = fireEvent.keyDown(bubble, { key: "c", ctrlKey: true });
    await act(async () => {});
    expect(event).toBe(true); // not prevented: the copy goes ahead
    expect(stops()).toHaveLength(0);
    selection?.removeAllRanges();
  });

  it("Ctrl+C in the transcript, with nothing selected, stops", async () => {
    renderView();
    await screen.findByText("What should we work on?");
    receive(userMsg("go", 1));
    fireEvent.keyDown(screen.getByText("go"), { key: "c", ctrlKey: true });
    await waitFor(() => expect(stops()).toHaveLength(1));
  });

  it("Ctrl+C in a chat that is hidden (a background Dock tab) does not stop it", async () => {
    render(
      <div hidden>
        <ChatView chatId="c1" backend={backend} store={store} modelOptions={[]} />
      </div>,
    );
    await waitFor(() => expect(backend.calls.some((c) => c.cmd === "chat_events")).toBe(true));
    receive(userMsg("go", 1));
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Message the agent", hidden: true }), {
      key: "c",
      ctrlKey: true,
    });
    await act(async () => {});
    expect(stops()).toHaveLength(0);
  });

  it("text selected outside the chat doesn't block Ctrl+C in it", async () => {
    render(
      <>
        <p>elsewhere text</p>
        <ChatView chatId="c1" backend={backend} store={store} modelOptions={[]} />
      </>,
    );
    await screen.findByText("What should we work on?");
    receive(userMsg("go", 1));
    const range = document.createRange();
    range.selectNodeContents(screen.getByText("elsewhere text"));
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    fireEvent.keyDown(box(), { key: "c", ctrlKey: true });
    await waitFor(() => expect(stops()).toHaveLength(1));
    selection?.removeAllRanges();
  });

  it("two mounted views of one chat send one stop", async () => {
    render(
      <>
        <ChatView chatId="c1" backend={backend} store={store} modelOptions={[]} />
        <ChatView chatId="c1" backend={backend} store={store} modelOptions={[]} />
      </>,
    );
    await waitFor(() => expect(screen.getAllByText("What should we work on?")).toHaveLength(2));
    receive(userMsg("go", 1));
    fireEvent.keyDown(screen.getAllByRole("textbox", { name: "Message the agent" })[0], {
      key: "c",
      ctrlKey: true,
    });
    await waitFor(() => expect(stops()).toHaveLength(1));
    await act(async () => {});
    expect(stops()).toHaveLength(1);
  });
});

describe("Retry", () => {
  const sends = () => backend.calls.filter((c) => c.cmd === "chat_send");
  const image = { path: "/data/a.png", mediaType: "image/png", width: 4, height: 4 };

  it("resends the failed turn's text and attachments", async () => {
    renderView();
    await screen.findByText("What should we work on?");
    receive(
      stored(1, { type: "userMessage", text: "build it", queued: false, attachments: [image] }),
    );
    receive(stored(2, { type: "runtimeError", message: "boom", retryable: true }));
    receive(turnDone(3));
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(sends().at(-1)?.args).toMatchObject({ text: "build it", attachments: [image] });
  });

  it("historical failures show no Retry", async () => {
    renderView();
    await screen.findByText("What should we work on?");
    receive(userMsg("first", 1));
    receive(stored(2, { type: "runtimeError", message: "boom", retryable: true }));
    receive(turnDone(3));
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    receive(userMsg("second", 4));
    receive(turnDone(5));
    expect(screen.getByText("boom")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });

  it("a non-retryable failure shows no Retry", async () => {
    renderView();
    await screen.findByText("What should we work on?");
    receive(userMsg("go", 1));
    receive(stored(2, { type: "runtimeError", message: "bad key", retryable: false }));
    receive(turnDone(3));
    expect(screen.getByText("bad key")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });
});

it("a rejected send is reported and its draft comes back", async () => {
  backend.handle("chatSend", () => Promise.reject(new Error("offline")));
  const onError = vi.fn();
  renderView({ onError });
  await screen.findByText("What should we work on?");
  await userEvent.type(box(), "keep me{Enter}");
  await waitFor(() => expect(onError).toHaveBeenCalledWith("Couldn't send", expect.any(Error)));
  await waitFor(() => expect(box()).toHaveValue("keep me"));
});

it("shows the session's model and skill count", async () => {
  renderView();
  await screen.findByText("What should we work on?");
  receive(
    stored(1, {
      type: "sessionStarted",
      runtimeSessionId: "s",
      model: "claude-opus-5-5",
      skills: ["a", "b", "c"],
      mcpServers: [{ name: "helm", status: "connected" }],
      tools: [],
      runtimeVersion: "2.1.328",
      slashCommands: [],
    }),
  );
  expect(screen.getByText(/Claude Code · claude-opus-5-5 · 3 skills · 1 MCP/)).toBeInTheDocument();
});

it("a load failure is reported", async () => {
  backend.handle("chatEvents", () => Promise.reject(new Error("gone")));
  const onError = vi.fn();
  renderView({ onError });
  await waitFor(() =>
    expect(onError).toHaveBeenCalledWith("Couldn't load the chat", expect.any(Error)),
  );
});

const codex = {
  installed: true,
  version: "1",
  signedIn: true,
  plan: "plus",
  models: [
    { id: "gpt-6.2-sol", label: "GPT-6.2-Sol", isDefault: true },
    { id: "gpt-6.2-astra", label: "GPT-6.2-Astra", isDefault: false },
  ],
};

it("switching an empty chat to an OpenAI model saves its runtime", async () => {
  models.codex = codex;
  renderView();
  await screen.findByText("What should we work on?");
  await userEvent.click(screen.getByRole("button", { name: "Model: Default model" }));
  await userEvent.click(screen.getByRole("menuitemradio", { name: "GPT-6.2-Sol" }));
  await waitFor(() =>
    expect(backend.calls).toContainEqual({
      cmd: "chat_set_runtime",
      args: { id: "c1", runtime: "codex" },
    }),
  );
  await waitFor(() => expect(store.getState().chats.c1.chat?.runtime).toBe("codex"));
});

describe("the chat's model", () => {
  it("starts on the model the chat last used, and remembers a new one", async () => {
    backend.chats.c1 = chatFixture({ id: "c1", model: "claude-sonnet-5-5" });
    renderView();
    await screen.findByText("What should we work on?");
    expect(screen.getByRole("button", { name: "Model: Claude Sonnet 5.5" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Model: Claude Sonnet 5.5" }));
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Claude Opus 5.5" }));
    await userEvent.type(box(), "go{Enter}");
    const chat = store.getState().chats.c1.chat;
    expect([chat?.model, chat?.connection]).toEqual(["claude-opus-5-5", null]);
  });

  it("a new chat starts on the app's default model", async () => {
    renderView({ modelDefaults: [null, "claude-code|claude-haiku-5-5|"] });
    await screen.findByText("What should we work on?");
    expect(screen.getByRole("button", { name: "Model: Claude Haiku 5.5" })).toBeInTheDocument();
  });

  it("picking an OpenAI model in an empty Claude chat switches family and keeps the pick", async () => {
    models.codex = codex;
    renderView();
    await screen.findByText("What should we work on?");
    await userEvent.click(screen.getByRole("button", { name: "Model: Default model" }));
    await userEvent.click(screen.getByRole("menuitemradio", { name: "GPT-6.2-Astra" }));
    expect(await screen.findByRole("button", { name: "Model: GPT-6.2-Astra" })).toBeInTheDocument();
    await waitFor(() => expect(store.getState().chats.c1.chat?.runtime).toBe("codex"));
    expect(screen.getByRole("button", { name: "Model: GPT-6.2-Astra" })).toBeInTheDocument();
  });
});

describe("under the chat box", () => {
  it("shows the primary folder's branch", async () => {
    renderView({ branch: "feat/oauth" });
    expect(await screen.findByLabelText("Branch")).toHaveTextContent("feat/oauth");
  });

  it("the context meter calls onContextClick", async () => {
    const onContextClick = vi.fn();
    renderView({ onContextClick });
    await screen.findByText("What should we work on?");
    receive(userMsg("go", 1));
    receive(turnDone(2));
    await userEvent.click(screen.getByRole("button", { name: /context — show usage/ }));
    expect(onContextClick).toHaveBeenCalled();
  });
});

it("a message steered into the running turn shows inside it, not as queued", async () => {
  renderView();
  await screen.findByText("What should we work on?");
  receive(userMsg("build it", 1));
  receive(userMsg("also add tests", 2, true));
  expect(screen.getByText(/Queued/i)).toBeInTheDocument();
  receive(stored(3, { type: "messageSteered" }));
  expect(screen.queryByText(/Queued/i)).not.toBeInTheDocument();
  expect(screen.getByText("Added mid-turn")).toBeInTheDocument();
  expect(screen.getByText("also add tests")).toBeInTheDocument();
});

it("before the session starts, / offers the user's ~/.agents commands", async () => {
  backend.handle("agentsConfig", async () => ({
    root: "/r",
    exists: true,
    skills: [{ name: "helm-notes", path: "/a", source: "ClaudeLink" }],
    agents: [],
    commands: [],
    agentsMd: null,
  }));
  renderView();
  await screen.findByText("What should we work on?");
  await userEvent.type(box(), "/");
  expect(await screen.findByRole("option", { name: /helm-notes/ })).toBeInTheDocument();
});

describe("slots", () => {
  it("renders the app's header actions, composer bar and step actions", async () => {
    backend.events.c1 = [
      userMsg("go", 1),
      stored(2, {
        type: "stepStarted",
        stepId: "s",
        kind: "Terminal",
        target: "make",
        toolName: "Bash",
      }),
    ];
    renderView({
      headerActions: <button type="button">PR #4</button>,
      beforeComposer: <div>PR bar</div>,
      turnActions: (step) => <button type="button">Open {step.target}</button>,
    });
    expect(await screen.findByRole("button", { name: "Open make" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "PR #4" })).toBeInTheDocument();
    expect(screen.getByText("PR bar")).toBeInTheDocument();
  });
});

describe("the context bar", () => {
  it("shows the primary folder and added folders as chips", async () => {
    backend.chats.c1 = chatFixture({
      id: "c1",
      primaryFolder: "/code/app",
      folders: ["/code/lib"],
    });
    renderView();
    const bar = await screen.findByRole("group", { name: "Chat folders" });
    expect(within(bar).getByTitle("/code/app")).toHaveTextContent("app");
    expect(within(bar).getByTitle("/code/lib")).toHaveTextContent("lib");
  });

  it("Add folder… picks a folder and adds it to the chat", async () => {
    backend.handle("pickFolder", async () => "/code/docs");
    renderView();
    await screen.findByText("What should we work on?");
    await userEvent.click(screen.getByRole("button", { name: "Add folder…" }));
    await waitFor(() =>
      expect(backend.calls).toContainEqual({
        cmd: "chat_folders_set",
        args: { id: "c1", primary: "/code/app", folders: ["/code/docs"] },
      }),
    );
    expect(await screen.findByTitle("/code/docs")).toBeInTheDocument();
  });

  it("a cancelled pick or a folder already in the chat changes nothing", async () => {
    let pick: string | null = null;
    backend.handle("pickFolder", async () => pick);
    renderView();
    await screen.findByText("What should we work on?");
    await userEvent.click(screen.getByRole("button", { name: "Add folder…" }));
    pick = "/code/app";
    await userEvent.click(screen.getByRole("button", { name: "Add folder…" }));
    await Promise.resolve();
    expect(backend.calls.some((c) => c.cmd === "chat_folders_set")).toBe(false);
  });

  it("an added folder can be removed", async () => {
    backend.chats.c1 = chatFixture({ id: "c1", folders: ["/code/lib", "/code/docs"] });
    renderView();
    await userEvent.click(await screen.findByRole("button", { name: "Remove /code/lib" }));
    await waitFor(() =>
      expect(backend.calls).toContainEqual({
        cmd: "chat_folders_set",
        args: { id: "c1", primary: "/code/app", folders: ["/code/docs"] },
      }),
    );
  });
});

describe("access requests", () => {
  const request = { id: "r1", path: "/code/lib", reason: "Shared types live there", exists: true };

  it("a request shows a card; Allow answers it", async () => {
    renderView();
    await screen.findByText("What should we work on?");
    act(() => backend.emitAccess("c1", request));
    const card = screen.getByRole("group", { name: "Access request" });
    expect(card).toHaveTextContent("Allow access to /code/lib?");
    expect(card).toHaveTextContent("Shared types live there");
    await userEvent.click(within(card).getByRole("button", { name: "Allow" }));
    expect(backend.calls).toContainEqual({
      cmd: "access_respond",
      args: { id: "c1", request: "r1", allow: true },
    });
    expect(screen.queryByRole("group", { name: "Access request" })).not.toBeInTheDocument();
  });

  it("Deny answers no", async () => {
    backend.pending.c1 = [request];
    renderView();
    const card = await screen.findByRole("group", { name: "Access request" });
    await userEvent.click(within(card).getByRole("button", { name: "Deny" }));
    expect(backend.calls).toContainEqual({
      cmd: "access_respond",
      args: { id: "c1", request: "r1", allow: false },
    });
  });

  it("a folder that doesn't exist can't be allowed", async () => {
    backend.pending.c1 = [{ ...request, exists: false }];
    renderView();
    const card = await screen.findByRole("group", { name: "Access request" });
    // Hidden, not disabled: it can't act.
    expect(within(card).queryByRole("button", { name: "Allow" })).not.toBeInTheDocument();
    expect(card).toHaveTextContent("doesn't exist");
  });
});

it("two views of one chat both show a sent message and streamed events in order", async () => {
  // The engine echoes a send as stored events, then streams a reply.
  let sends = 0;
  backend.handle("chatSend", async (id, text) => {
    sends += 1;
    backend.emit(id, userMsg(text, 1));
    backend.emit(id, stored(0, { type: "textDelta", text: "Look" }));
    backend.emit(id, stored(0, { type: "textDelta", text: "ing" }));
  });
  const props = { backend, store, modelOptions: buildModelOptions(models) };
  render(
    <>
      <section aria-label="left">
        <ChatView chatId="c1" {...props} />
      </section>
      <section aria-label="right">
        <ChatView chatId="c1" {...props} />
      </section>
    </>,
  );
  const left = screen.getByRole("region", { name: "left" });
  const right = screen.getByRole("region", { name: "right" });
  await within(left).findByText("What should we work on?");
  await within(right).findByText("What should we work on?");
  expect(backend.listenerCount("c1")).toBe(1);

  await userEvent.type(
    within(left).getByRole("textbox", { name: "Message the agent" }),
    "build it{Enter}",
  );
  for (const view of [left, right]) {
    expect(await within(view).findByText("build it")).toBeInTheDocument();
    expect(within(view).getByText("Looking")).toBeInTheDocument();
  }
  receive(stored(2, { type: "textDone", text: "First." }));
  receive(stored(3, { type: "textDone", text: "Second." }));
  receive(turnDone(4));
  for (const view of [left, right]) {
    const prose = within(view)
      .getAllByText(/First\.|Second\./)
      .map((p) => p.textContent);
    expect(prose).toEqual(["First.", "Second."]);
    expect(within(view).queryByRole("button", { name: /Stop/ })).not.toBeInTheDocument();
  }
  expect(sends).toBe(1);
});
