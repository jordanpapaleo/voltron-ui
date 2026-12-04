import { act, render, screen } from "@testing-library/react";
import { Dock } from "../dock/Dock";
import { createDock } from "../dock/dock-store";
import { emptyDock } from "../dock/model";
import { chatFixture, fakeChatBackend, stored, userMsg } from "../test/fake-chat-backend";
import { createChatStore } from "./store";
import { usageTool } from "./usage-tool";

const finished = (seq: number) =>
  stored(seq, {
    type: "turnFinished",
    inputTokens: 500,
    outputTokens: 10,
    contextWindow: 1000,
    costUsd: 1,
    stopped: false,
    requestInputTokens: 5,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  });

const backend = fakeChatBackend([chatFixture({ id: "c1" }), chatFixture({ id: "c2" })]);
backend.events.c1 = [userMsg("go", 1), finished(2)];
const store = createChatStore(backend);
const onError = vi.fn();

function mount(chatId: string | null) {
  const dock = createDock({ storageKey: "usage-dock", initial: emptyDock("main") });
  const tool = usageTool({ backend, store, chatId, onError });
  const view = render(<Dock dock={dock} tools={[tool]} />);
  act(() => {
    dock.openTool(tool);
  });
  return {
    swap: (id: string | null) =>
      view.rerender(
        <Dock dock={dock} tools={[usageTool({ backend, store, chatId: id, onError })]} />,
      ),
  };
}

beforeEach(() => localStorage.clear());

it("is a single-tab tool named Usage", () => {
  expect(usageTool({ backend, store, chatId: null, onError })).toMatchObject({
    id: "usage",
    label: "Usage",
  });
});

it("shows the empty message without a chat", () => {
  mount(null);
  expect(screen.getByText("Open a chat to see its usage.")).toBeInTheDocument();
});

it("switching chats never shows the previous chat's usage", async () => {
  const { swap } = mount("c1");
  expect(await screen.findByText("50% used (50% left)")).toBeInTheDocument();
  swap("c2");
  expect(await screen.findByText("No turns yet")).toBeInTheDocument();
  expect(screen.queryByText(/% used/)).not.toBeInTheDocument();
});
