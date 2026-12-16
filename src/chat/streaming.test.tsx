// While a turn streams, only that turn re-renders: finished turns skip their
// (expensive) markdown. Counts ReactMarkdown renders by the text they show.
import { act, render, screen } from "@testing-library/react";
import { chatFixture, fakeChatBackend, stored, turnDone, userMsg } from "../test/fake-chat-backend";
import { ChatView } from "./ChatView";
import { createChatStore } from "./store";

const rendered = vi.hoisted(() => [] as string[]);
vi.mock("react-markdown", async (original) => {
  const real = (await original()) as typeof import("react-markdown");
  return {
    ...real,
    default: (props: Parameters<typeof real.default>[0]) => {
      rendered.push(String(props.children));
      return real.default(props);
    },
  };
});

beforeEach(() => {
  rendered.length = 0;
  Element.prototype.scrollIntoView = vi.fn();
});

it("textDelta renders only the last AgentTurn", async () => {
  const backend = fakeChatBackend([chatFixture({ id: "c1" })]);
  const store = createChatStore(backend);
  render(<ChatView chatId="c1" backend={backend} store={store} modelOptions={[]} />);
  await screen.findByText("What should we work on?");
  const receive = (e: Parameters<typeof backend.emit>[1]) => act(() => backend.emit("c1", e));
  receive(userMsg("one", 1));
  receive(stored(2, { type: "textDone", text: "First answer" }));
  receive(turnDone(3));
  receive(userMsg("two", 4));
  receive(stored(0, { type: "textDelta", text: "Sec" }));
  rendered.length = 0;
  receive(stored(0, { type: "textDelta", text: "ond" }));
  receive(stored(0, { type: "textDelta", text: " answer" }));
  expect(screen.getByText("Second answer")).toBeInTheDocument();
  expect(rendered).not.toContain("First answer");
  expect(rendered).toEqual(["Second", "Second answer"]);
});
