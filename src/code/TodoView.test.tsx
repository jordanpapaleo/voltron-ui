import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { codeScope, type FakeTodoBackend, fakeTodoBackend, todo } from "../test/fake-code-backend";
import type { Todo } from "./backend";
import { TodoView, type TodoViewProps } from "./TodoView";

const finding = todo({
  id: "f1",
  kind: "finding",
  title: "Unchecked unwrap",
  detail: "Panics on empty input.",
  file: "src/lib.rs",
  line: 42,
  severity: "important",
});

let backend: FakeTodoBackend;
const onError = vi.fn();
const onChanged = vi.fn();
const onOpenChat = vi.fn();
const sendToAgent = vi.fn(async () => {});
const chats: Record<string, { id: string; title: string }> = {
  c1: { id: "c1", title: "OAuth" },
  c2: { id: "c2", title: "Now" },
};

beforeEach(() => {
  for (const f of [onError, onChanged, onOpenChat, sendToAgent]) f.mockClear();
  backend = fakeTodoBackend();
});

function setup(items: Todo[] = [todo(), finding], props: Partial<TodoViewProps> = {}) {
  backend.handle("todosList", (_scopeId, includeClosed) => (includeClosed ? [] : items));
  return render(
    <TodoView
      backend={backend}
      scope={codeScope()}
      chatId="c2"
      onError={onError}
      onChanged={onChanged}
      onOpenChat={onOpenChat}
      sendToAgent={sendToAgent}
      chatForTodo={(t) => (t.chatId ? chats[t.chatId] : undefined)}
      {...props}
    />,
  );
}

const listCalls = () => backend.calls.filter((c) => c.cmd === "todosList");

it("lists findings and tasks in their own sections", async () => {
  setup();
  const findings = await screen.findByRole("region", { name: "Findings" });
  expect(within(findings).getByText("Unchecked unwrap")).toBeInTheDocument();
  expect(within(findings).getByText("src/lib.rs:42")).toBeInTheDocument();
  expect(within(findings).getByText("important")).toBeInTheDocument();
  const tasks = screen.getByRole("region", { name: "Tasks" });
  expect(within(tasks).getByText("Add STRIPE_KEY to .env")).toBeInTheDocument();
  expect(listCalls()[0]?.args).toEqual({ scopeId: "w1", includeClosed: false });
});

it("says it's loading until the list arrives", () => {
  backend.handle("todosList", () => new Promise(() => {}));
  render(<TodoView backend={backend} scope={codeScope()} />);
  expect(screen.getByText("Loading…")).toBeInTheDocument();
  expect(screen.queryByText(/Nothing needs you/)).not.toBeInTheDocument();
});

it("an empty list says so", async () => {
  setup([]);
  expect(await screen.findByText(/Nothing needs you right now/)).toBeInTheDocument();
});

it("reports a failed load", async () => {
  const boom = new Error("db locked");
  backend.handle("todosList", () => {
    throw boom;
  });
  render(<TodoView backend={backend} scope={codeScope()} onError={onError} />);
  await waitFor(() => expect(onError).toHaveBeenCalledWith("Couldn't load the To do list", boom));
});

it("Resolve and Dismiss close an item, reload and report the change", async () => {
  setup();
  const item = await screen.findByRole("listitem", { name: "Add STRIPE_KEY to .env" });
  await userEvent.click(within(item).getByRole("button", { name: "Resolve" }));
  expect(backend.calls.find((c) => c.cmd === "todoSetStatus")?.args).toEqual({
    id: "t1",
    status: "resolved",
    note: null,
  });
  await userEvent.click(within(item).getByRole("button", { name: "Dismiss" }));
  expect(backend.calls.filter((c) => c.cmd === "todoSetStatus").at(-1)?.args.status).toBe(
    "dismissed",
  );
  expect(onChanged).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(listCalls().length).toBeGreaterThanOrEqual(3));
});

it("reports a failed status change", async () => {
  const boom = new Error("nope");
  backend.handle("todoSetStatus", () => {
    throw boom;
  });
  setup();
  const item = await screen.findByRole("listitem", { name: "Add STRIPE_KEY to .env" });
  await userEvent.click(within(item).getByRole("button", { name: "Resolve" }));
  expect(onError).toHaveBeenCalledWith("Couldn't update the item", boom);
  expect(onChanged).not.toHaveBeenCalled();
});

it("Discuss sends the item to the current chat in Ask mode", async () => {
  setup();
  const item = await screen.findByRole("listitem", { name: "Add STRIPE_KEY to .env" });
  await userEvent.click(within(item).getByRole("button", { name: "Discuss" }));
  const [chatId, text, mode] = sendToAgent.mock.calls[0] as unknown as [string, string, string];
  expect(chatId).toBe("c2");
  expect(text).toContain("Add STRIPE_KEY to .env");
  expect(text).toContain("t1");
  expect(mode).toBe("ask");
});

it("Fix asks the current chat to fix a finding and resolve it", async () => {
  setup(undefined, { toolServer: "forge" });
  const item = await screen.findByRole("listitem", { name: "Unchecked unwrap" });
  expect(
    within(screen.getByRole("listitem", { name: "Add STRIPE_KEY to .env" })).queryByRole("button", {
      name: "Fix",
    }),
  ).not.toBeInTheDocument();
  await userEvent.click(within(item).getByRole("button", { name: "Fix" }));
  const [, text, mode] = sendToAgent.mock.calls[0] as unknown as [string, string, string];
  expect(text).toMatch(/fix this review finding/i);
  expect(text).toContain("src/lib.rs:42");
  expect(text).toContain("the forge resolve_todo tool (id f1)");
  expect(mode).toBe("agent");
});

it("without an open chat, Discuss explains instead of sending", async () => {
  setup([todo()], { chatId: null });
  await userEvent.click(await screen.findByRole("button", { name: "Discuss" }));
  expect(sendToAgent).not.toHaveBeenCalled();
  expect(onError).toHaveBeenCalledWith("Open a chat to send this to the agent.");
});

it("reports a failed send", async () => {
  const boom = new Error("offline");
  sendToAgent.mockRejectedValueOnce(boom);
  setup([todo()]);
  await userEvent.click(await screen.findByRole("button", { name: "Discuss" }));
  await waitFor(() => expect(onError).toHaveBeenCalledWith("Couldn't send to the agent", boom));
});

it("offers no Discuss or Fix without sendToAgent", async () => {
  setup(undefined, { sendToAgent: undefined });
  await screen.findByRole("listitem", { name: "Unchecked unwrap" });
  expect(screen.queryByRole("button", { name: "Discuss" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Fix" })).not.toBeInTheDocument();
});

it("the chat that raised an item opens from it", async () => {
  setup();
  const item = await screen.findByRole("listitem", { name: "Add STRIPE_KEY to .env" });
  await userEvent.click(within(item).getByRole("button", { name: "From OAuth" }));
  expect(onOpenChat).toHaveBeenCalledWith("c1");
});

it("an item can be added by hand", async () => {
  setup([]);
  await screen.findByText(/Nothing needs you/);
  await userEvent.click(screen.getByRole("button", { name: "Add" }));
  await userEvent.type(screen.getByRole("textbox", { name: "Title" }), "Call the bank");
  await userEvent.click(screen.getByRole("button", { name: "Add item" }));
  expect(backend.calls.find((c) => c.cmd === "todoAdd")?.args).toEqual({
    scopeId: "w1",
    item: {
      kind: "task",
      title: "Call the bank",
      detail: "",
      file: null,
      line: null,
      severity: null,
    },
  });
  expect(onChanged).toHaveBeenCalled();
  expect(screen.queryByRole("textbox", { name: "Title" })).not.toBeInTheDocument();
});

it("Show done lists closed items with their note, and Reopen brings one back", async () => {
  backend.handle("todosList", (_scopeId, includeClosed) =>
    includeClosed ? [todo({ id: "d1", title: "Old", status: "resolved", note: "Done it" })] : [],
  );
  render(<TodoView backend={backend} scope={codeScope()} />);
  await userEvent.click(screen.getByRole("checkbox", { name: "Show done" }));
  const item = await screen.findByRole("listitem", { name: "Old" });
  expect(within(item).getByText("Resolved · Done it")).toBeInTheDocument();
  await userEvent.click(within(item).getByRole("button", { name: "Reopen" }));
  expect(backend.calls.filter((c) => c.cmd === "todoSetStatus").at(-1)?.args).toEqual({
    id: "d1",
    status: "open",
    note: null,
  });
});

it("reloads when the refresh key changes", async () => {
  let items = [todo()];
  backend.handle("todosList", () => items);
  const view = render(<TodoView backend={backend} scope={codeScope()} refreshKey={0} />);
  await screen.findByRole("listitem", { name: "Add STRIPE_KEY to .env" });
  items = [todo({ id: "t2", title: "Rotate the key" })];
  await act(async () => {
    view.rerender(<TodoView backend={backend} scope={codeScope()} refreshKey={1} />);
  });
  expect(await screen.findByRole("listitem", { name: "Rotate the key" })).toBeInTheDocument();
});
