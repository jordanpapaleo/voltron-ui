import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ContextMenuItem } from "../chrome/ContextMenu";
import {
  chatFixture,
  type FakeChatBackend,
  fakeChatBackend,
  stored,
  userMsg,
} from "../test/fake-chat-backend";
import { ChatMenu } from "./ChatMenu";
import { type ChatStore, createChatStore } from "./store";
import type { Chat } from "./types";

let backend: FakeChatBackend;
let store: ChatStore;

beforeEach(async () => {
  backend = fakeChatBackend([chatFixture({ id: "c1" })]);
  backend.events.c1 = [
    stored(1, {
      type: "sessionStarted",
      runtimeSessionId: "s",
      model: "claude-opus-5-5",
      skills: ["helm-notes", "judgement"],
      mcpServers: [{ name: "helm", status: "connected" }],
      tools: [],
      runtimeVersion: "2.1.328",
      slashCommands: [],
    }),
  ];
  store = createChatStore(backend);
  await store.load("c1");
});

// Forge's own items (Usage & cost, Open in VS Code, the review) come from the app.
const forgeItems = (chat: Chat): ContextMenuItem[] => [
  { kind: "action", label: "Usage & cost", onClick: () => {} },
  { kind: "action", label: "Open in VS Code", onClick: () => {} },
  {
    kind: "action",
    label: chat.runtime === "codex" ? "Review with Claude…" : "Review with OpenAI…",
    onClick: () => {},
  },
];

function renderMenu(props: Partial<Parameters<typeof ChatMenu>[0]> = {}) {
  return render(<ChatMenu chatId="c1" store={store} backend={backend} {...props} />);
}

it("lists the chat actions, with the app's items after Skills", async () => {
  renderMenu({ menuItems: forgeItems });
  await userEvent.click(screen.getByRole("button", { name: "Chat menu" }));
  expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual([
    "Rename",
    "Skills & MCP servers",
    "Usage & cost",
    "Open in VS Code",
    "Review with OpenAI…",
    "Delete chat…",
  ]);
});

it("the app's items see the chat (an OpenAI chat offers a review by Claude)", async () => {
  await store.setRuntime("c1", "codex");
  renderMenu({ menuItems: forgeItems });
  await userEvent.click(screen.getByRole("button", { name: "Chat menu" }));
  expect(screen.getByRole("menuitem", { name: "Review with Claude…" })).toBeInTheDocument();
});

it("an app item runs its action", async () => {
  const onClick = vi.fn();
  renderMenu({ menuItems: () => [{ kind: "action", label: "Usage & cost", onClick }] });
  await userEvent.click(screen.getByRole("button", { name: "Chat menu" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Usage & cost" }));
  expect(onClick).toHaveBeenCalled();
});

it("Skills & MCP servers lists them", async () => {
  renderMenu();
  await userEvent.click(screen.getByRole("button", { name: "Chat menu" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Skills & MCP servers" }));
  const dialog = screen.getByRole("dialog", { name: "Skills & MCP servers" });
  expect(dialog).toHaveTextContent("helm-notes");
  expect(dialog).toHaveTextContent("judgement");
  expect(dialog).toHaveTextContent("helm · connected");
});

it("Stop shows while a turn runs", async () => {
  renderMenu();
  act(() => backend.emit("c1", userMsg("go", 2)));
  await userEvent.click(screen.getByRole("button", { name: "Chat menu" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Stop" }));
  expect(backend.calls.some((c) => c.cmd === "chat_stop")).toBe(true);
});

it("Rename saves the new title", async () => {
  renderMenu();
  await userEvent.click(screen.getByRole("button", { name: "Chat menu" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
  const input = screen.getByRole("textbox", { name: "Chat title" });
  await userEvent.clear(input);
  await userEvent.type(input, "Login fix{Enter}");
  expect(backend.calls).toContainEqual({
    cmd: "chat_rename",
    args: { id: "c1", title: "Login fix" },
  });
  expect(store.getState().chats.c1.chat?.title).toBe("Login fix");
});

it("Delete chat asks first", async () => {
  const onDeleted = vi.fn();
  renderMenu({ onDeleted });
  await userEvent.click(screen.getByRole("button", { name: "Chat menu" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Delete chat…" }));
  await vi.waitFor(() => expect(onDeleted).toHaveBeenCalledWith("c1"));
  expect(backend.calls.find((c) => c.cmd === "confirm")?.args.message).toMatch(
    /Delete “Fix the login”\?/,
  );
  expect(backend.calls.some((c) => c.cmd === "chat_delete")).toBe(true);
});

it("Delete does nothing when the user says no", async () => {
  backend.handle("confirm", async () => false);
  renderMenu();
  await userEvent.click(screen.getByRole("button", { name: "Chat menu" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Delete chat…" }));
  await Promise.resolve();
  expect(backend.calls.some((c) => c.cmd === "chat_delete")).toBe(false);
});
