import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Dock } from "../dock/Dock";
import { createDock } from "../dock/dock-store";
import { emptyDock } from "../dock/model";
import { chatFixture, type FakeChatBackend, fakeChatBackend } from "../test/fake-chat-backend";
import { CHAT_SETTINGS_KEY, chatTool } from "./chat-tool";
import { type ChatStore, createChatStore } from "./store";

let backend: FakeChatBackend;
let store: ChatStore;

beforeEach(() => {
  localStorage.clear();
  backend = fakeChatBackend([chatFixture({ id: "c1", scope: "other" })]);
  store = createChatStore(backend);
  Element.prototype.scrollIntoView = vi.fn();
});

function setup(options: Partial<Parameters<typeof chatTool>[0]> = {}) {
  const dock = createDock({ storageKey: "chat-dock", initial: emptyDock("main") });
  const tool = chatTool({ backend, store, scope: "app", ...options });
  const view = render(<Dock dock={dock} tools={[tool]} />);
  return { dock, tool, ...view };
}

const creates = () => backend.calls.filter((c) => c.cmd === "chat_create");

it("is a multi-instance tool named Chat with a Models settings section", () => {
  const tool = chatTool({ backend, store, scope: "app" });
  expect(tool).toMatchObject({ id: "chat", label: "Chat", multiple: true });
  expect(tool.settings).toMatchObject({ id: "models", label: "Models" });
});

it("a new tab creates a chat in the scope, saves its id, and is titled after it", async () => {
  const { dock } = setup({ defaultFolder: "/notes" });
  await userEvent.click(screen.getByRole("button", { name: "Add tool" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Chat" }));
  await waitFor(() => expect(creates()).toHaveLength(1));
  expect(creates()[0].args).toEqual({ scope: "app", runtime: "claude-code", primary: "/notes" });
  await waitFor(() =>
    expect(dock.getState().groups.main.tabs[0].data).toMatchObject({ chatId: "c2" }),
  );
  expect(await screen.findByRole("tab", { name: "New chat" })).toBeInTheDocument();
  expect(await screen.findByRole("textbox", { name: "Message the agent" })).toBeInTheDocument();
});

it("uses the configured agent for new chats", async () => {
  const { dock } = setup({ runtime: "codex" });
  act(() => {
    dock.openTool({ id: "chat", multiple: true });
  });
  await waitFor(() => expect(creates()).toHaveLength(1));
  expect(creates()[0].args).toEqual({ scope: "app", runtime: "codex" });
});

it("each new tab is its own chat", async () => {
  const { dock } = setup();
  act(() => {
    dock.openTool({ id: "chat", multiple: true });
    dock.openTool({ id: "chat", multiple: true });
  });
  await waitFor(() => expect(creates()).toHaveLength(2));
  await waitFor(() =>
    expect(
      dock.getState().groups.main.tabs.map((t) => (t.data as { chatId: string }).chatId),
    ).toEqual(["c2", "c3"]),
  );
});

it("reopens the tab's chat after a remount instead of creating another", async () => {
  const first = setup();
  act(() => {
    first.dock.openTool({ id: "chat", multiple: true });
  });
  await waitFor(() =>
    expect(first.dock.getState().groups.main.tabs[0].data).toMatchObject({ chatId: "c2" }),
  );
  first.unmount();
  const again = createDock({ storageKey: "chat-dock", initial: emptyDock("main") });
  render(
    <Dock
      dock={again}
      tools={[chatTool({ backend, store: createChatStore(backend), scope: "app" })]}
    />,
  );
  await waitFor(() =>
    expect(
      backend.calls.filter((c) => c.cmd === "chat_get" && c.args.id === "c2").length,
    ).toBeGreaterThan(0),
  );
  expect(creates()).toHaveLength(1);
});

it("the tab follows the chat's title", async () => {
  const { dock } = setup();
  act(() => {
    dock.openTool({ id: "chat", multiple: true });
  });
  await screen.findByRole("tab", { name: "New chat" });
  await screen.findByRole("textbox", { name: "Message the agent" });
  act(() => backend.emitUpdated({ ...backend.chats.c2, title: "Plan the release" }));
  expect(await screen.findByRole("tab", { name: "Plan the release" })).toBeInTheDocument();
  expect(dock.getState().groups.main.tabs[0].data).toEqual({
    chatId: "c2",
    title: "Plan the release",
  });
});

it("a failed create is reported and can be retried", async () => {
  const onError = vi.fn();
  let fail = true;
  const create = backend.chatCreate.bind(backend);
  backend.handle("chatCreate", async (input) => {
    if (fail) throw new Error("engine down");
    return create(input);
  });
  const { dock } = setup({ onError });
  act(() => {
    dock.openTool({ id: "chat", multiple: true });
  });
  await waitFor(() =>
    expect(onError).toHaveBeenCalledWith("Couldn't start a chat", expect.any(Error)),
  );
  fail = false;
  await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
  await waitFor(() =>
    expect(dock.getState().groups.main.tabs[0].data).toMatchObject({ chatId: "c2" }),
  );
});

it("a deleted chat's tab starts a fresh chat", async () => {
  const { dock } = setup();
  act(() => {
    dock.openTool({ id: "chat", multiple: true });
  });
  await screen.findByRole("textbox", { name: "Message the agent" });
  await userEvent.click(screen.getByRole("button", { name: "Chat menu" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Delete chat…" }));
  await waitFor(() => expect(creates()).toHaveLength(2));
  expect(backend.calls.some((c) => c.cmd === "chat_delete")).toBe(true);
  await waitFor(() =>
    expect(dock.getState().groups.main.tabs[0].data).toMatchObject({ chatId: expect.any(String) }),
  );
});

it("new chats start on the model chosen in Settings › Models", async () => {
  const tool = chatTool({ backend, store, scope: "app" });
  render(<div>{tool.settings?.render()}</div>);
  await userEvent.click(
    await screen.findByRole("button", { name: "New chats use: Default model" }),
  );
  await userEvent.click(screen.getByRole("menuitemradio", { name: "Claude Sonnet 5.5" }));
  expect(JSON.parse(localStorage.getItem(CHAT_SETTINGS_KEY) ?? "{}")).toEqual({
    defaultModel: "claude-code|claude-sonnet-5-5|",
  });
});

describe("the agent new chats run on", () => {
  const codexStatus = {
    installed: true,
    version: "1",
    signedIn: true,
    plan: "plus",
    models: [
      { id: "gpt-6.2-sol", label: "GPT-6.2-Sol", isDefault: true },
      { id: "gpt-6.2-astra", label: "GPT-6.2-Astra", isDefault: false },
    ],
  };

  beforeEach(() => {
    const status = backend.agentsStatus.bind(backend);
    backend.agentsStatus = async () => ({ ...(await status()), codex: codexStatus });
  });

  it("chat tool creates a codex chat when the saved default is an OpenAI-family model", async () => {
    localStorage.setItem(
      CHAT_SETTINGS_KEY,
      JSON.stringify({ defaultModel: "codex|gpt-6.2-astra|" }),
    );
    const { dock } = setup({ defaultFolder: "/notes" });
    act(() => {
      dock.openTool({ id: "chat", multiple: true });
    });
    await waitFor(() => expect(creates()).toHaveLength(1));
    expect(creates()[0].args).toEqual({ scope: "app", runtime: "codex", primary: "/notes" });
    expect(await screen.findByRole("button", { name: "Model: GPT-6.2-Astra" })).toBeInTheDocument();
  });

  it("the host's model defaults come before the saved one", async () => {
    localStorage.setItem(
      CHAT_SETTINGS_KEY,
      JSON.stringify({ defaultModel: "claude-code|claude-haiku-5-5|" }),
    );
    const { dock } = setup({ view: { modelDefaults: [null, "codex|gpt-6.2-astra|"] } });
    act(() => {
      dock.openTool({ id: "chat", multiple: true });
    });
    await waitFor(() => expect(creates()).toHaveLength(1));
    expect(creates()[0].args).toEqual({ scope: "app", runtime: "codex" });
    expect(await screen.findByRole("button", { name: "Model: GPT-6.2-Astra" })).toBeInTheDocument();
  });

  it("explicit runtime option wins over the saved default", async () => {
    localStorage.setItem(
      CHAT_SETTINGS_KEY,
      JSON.stringify({ defaultModel: "codex|gpt-6.2-astra|" }),
    );
    const { dock } = setup({ runtime: "claude-code" });
    act(() => {
      dock.openTool({ id: "chat", multiple: true });
    });
    await waitFor(() => expect(creates()).toHaveLength(1));
    expect(creates()[0].args).toEqual({ scope: "app", runtime: "claude-code" });
    expect(await screen.findByRole("button", { name: "Model: Default model" })).toBeInTheDocument();
  });
});
