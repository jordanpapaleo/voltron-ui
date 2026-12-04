import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  chatFixture,
  type FakeChatBackend,
  fakeChatBackend,
  stored,
  userMsg,
} from "../test/fake-chat-backend";
import { type ChatStore, createChatStore } from "./store";
import { UsageView } from "./UsageView";

const usage = {
  inputTokens: 172_412,
  contextWindow: 1_000_000,
  requestInputTokens: 25_289_099,
  cacheReadTokens: 24_162_234,
  cacheWriteTokens: 1_088_575,
  outputTokens: 287_431,
  costUsd: 16.04719,
};
const done = (seq: number) => stored(seq, { type: "turnFinished", stopped: false, ...usage });

let backend: FakeChatBackend;
let store: ChatStore;
const onError = vi.fn();

function setup(chat = chatFixture()) {
  backend = fakeChatBackend([chat]);
  store = createChatStore(backend);
}

beforeEach(() => {
  onError.mockReset();
  setup();
});

it("shows the context window and token usage", async () => {
  backend.events.c1 = [userMsg("go", 1), done(2)];
  render(<UsageView store={store} chatId="c1" onError={onError} />);
  expect(await screen.findByText("17% used (83% left)")).toBeInTheDocument();
  expect(screen.getByText("172,412 / 1,000,000")).toBeInTheDocument();
  expect(screen.getByText("25,289,099")).toBeInTheDocument();
  expect(screen.getByText("24,162,234")).toBeInTheDocument();
  expect(screen.getByText("1,088,575")).toBeInTheDocument();
  expect(screen.getByText("287,431")).toBeInTheDocument();
  expect(screen.getByText("$16.0472")).toBeInTheDocument();
  expect(screen.getByRole("progressbar", { name: "Context window" })).toHaveAttribute(
    "value",
    "17",
  );
});

it("says so when there are no turns yet", () => {
  render(<UsageView store={store} chatId="c1" onError={onError} />);
  expect(screen.getByText("No turns yet")).toBeInTheDocument();
});

describe("Compact conversation", () => {
  it("sends /compact to the chat's agent on its own model", async () => {
    setup(chatFixture({ id: "c1", model: "m1", connection: "gw" }));
    backend.events.c1 = [userMsg("go", 1), done(2)];
    render(<UsageView store={store} chatId="c1" onError={onError} />);
    await userEvent.click(await screen.findByRole("button", { name: "Compact conversation" }));
    expect(backend.calls.find((c) => c.cmd === "chat_send")?.args).toMatchObject({
      id: "c1",
      text: "/compact",
      opts: { model: "m1", mode: "agent", connection: "gw" },
    });
  });

  it("uses the app's send options when given", async () => {
    backend.events.c1 = [userMsg("go", 1), done(2)];
    render(
      <UsageView
        store={store}
        chatId="c1"
        onError={onError}
        sendOptions={() => ({ model: "ws-model", mode: "agent", connection: null })}
      />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Compact conversation" }));
    expect(backend.calls.find((c) => c.cmd === "chat_send")?.args).toMatchObject({
      opts: { model: "ws-model" },
    });
  });

  it("is disabled while the agent is working", async () => {
    backend.events.c1 = [userMsg("go", 1), done(2), userMsg("more", 3)];
    render(<UsageView store={store} chatId="c1" onError={onError} />);
    expect(await screen.findByRole("button", { name: "Compact conversation" })).toBeDisabled();
  });

  it("reports a failed compact", async () => {
    backend.events.c1 = [userMsg("go", 1), done(2)];
    backend.handle("chatSend", async () => {
      throw new Error("offline");
    });
    render(<UsageView store={store} chatId="c1" onError={onError} />);
    await userEvent.click(await screen.findByRole("button", { name: "Compact conversation" }));
    await vi.waitFor(() =>
      expect(onError).toHaveBeenCalledWith("Couldn't compact the conversation", expect.anything()),
    );
  });
});
