import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Dock, type DockTool } from "./Dock";
import { createDock, type DockStore } from "./dock-store";
import { emptyDock } from "./model";

const TOOLS: DockTool[] = [
  { id: "chat", label: "Chat", multiple: true },
  { id: "changes", label: "Changes" },
  { id: "pr", label: "PR", disabled: "not connected" },
];

function setup(dock?: DockStore) {
  localStorage.clear();
  const store = dock ?? createDock({ storageKey: "dock-ui", initial: emptyDock("main") });
  const view = render(
    <Dock dock={store} tools={TOOLS}>
      {(tab) => (
        <Dock.Tab
          title={tab.tool === "chat" ? "Chat" : "Changes"}
          badge={tab.tool === "changes" ? 3 : undefined}
        >
          <textarea aria-label={`Body ${tab.id}`} />
        </Dock.Tab>
      )}
    </Dock>,
  );
  return { ...view, dock: store };
}

const groups = () => screen.getAllByRole("region");
const addTool = async (label: string, group = groups()[0]) => {
  await userEvent.click(within(group).getByRole("button", { name: "Add tool" }));
  await userEvent.click(screen.getByRole("menuitem", { name: new RegExp(label) }));
};
const tabIds = (dock: DockStore, group = "main") =>
  dock.getState().groups[group].tabs.map((t) => t.id);

describe("empty dock and the + menu", () => {
  it("shows an empty state with the + menu listing the tools", async () => {
    setup();
    expect(screen.getByText("Open a tool with +")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Add tool" }));
    const items = screen.getAllByRole("menuitem");
    expect(items.map((i) => i.textContent)).toEqual(["Chat", "Changes", "PRnot connected"]);
    expect(screen.getByRole("menuitem", { name: /PR/ })).toHaveAttribute("aria-disabled", "true");
  });

  it("opens a tool as a new tab; single-instance tools are focused instead", async () => {
    const { dock } = setup();
    await addTool("Chat");
    await addTool("Chat");
    await addTool("Changes");
    await addTool("Changes");
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual([
      "Chat",
      "Chat",
      "Changes3",
    ]);
    expect(tabIds(dock)).toHaveLength(3);
  });

  it("supports the keyboard in the menu and closes on Escape", async () => {
    const { dock } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Add tool" }));
    expect(screen.getByRole("menuitem", { name: "Chat" })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("menuitem", { name: "Changes" })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    expect(screen.getByRole("menuitem", { name: "Chat" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add tool" })).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Add tool" }));
    await userEvent.keyboard("{Enter}");
    expect(dock.getState().groups.main.tabs.map((t) => t.tool)).toEqual(["chat"]);
  });

  it("ignores disabled tools", async () => {
    const { dock } = setup();
    await addTool("PR");
    expect(tabIds(dock)).toHaveLength(0);
  });
});

describe("tabs", () => {
  it("activates and closes tabs, keeping inactive tabs mounted but hidden", async () => {
    const { dock } = setup();
    await addTool("Chat");
    await addTool("Changes");
    const [first, second] = tabIds(dock);
    const body = screen.getByLabelText(`Body ${first}`);
    expect(body.closest("[data-vt-dock-tab]")).not.toBeVisible();
    await userEvent.click(screen.getByRole("tab", { name: "Chat" }));
    expect(screen.getByRole("tab", { name: "Chat" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByLabelText(`Body ${first}`)).toBe(body);
    expect(body.closest("[data-vt-dock-tab]")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Close Changes" }));
    expect(screen.queryByLabelText(`Body ${second}`)).not.toBeInTheDocument();
  });

  it("moves between tabs with the arrow keys", async () => {
    setup();
    await addTool("Chat");
    await addTool("Changes");
    screen.getByRole("tab", { name: "Changes3" }).focus();
    await userEvent.keyboard("{ArrowLeft}");
    expect(screen.getByRole("tab", { name: "Chat" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Chat" })).toHaveFocus();
  });
});

describe("groups", () => {
  it("splits the active tab into a new group, keeping its content mounted", async () => {
    const { dock } = setup();
    await addTool("Chat");
    expect(within(groups()[0]).getByRole("button", { name: "Split right" })).toBeDisabled();
    await addTool("Changes");
    const moving = tabIds(dock)[1];
    const body = screen.getByLabelText(`Body ${moving}`);
    await userEvent.click(within(groups()[0]).getByRole("button", { name: "Split right" }));
    expect(groups()).toHaveLength(2);
    expect(screen.getByLabelText(`Body ${moving}`)).toBe(body);
    expect(body.closest("[data-vt-dock-tab]")).toBeVisible();
    expect(screen.getAllByRole("separator", { name: "Resize panes" })).toHaveLength(1);
  });

  it("expands a group and collapses it back", async () => {
    setup();
    await addTool("Chat");
    await addTool("Changes");
    await userEvent.click(within(groups()[0]).getByRole("button", { name: "Split down" }));
    const [, second] = groups();
    await userEvent.click(within(second).getByRole("button", { name: "Expand group" }));
    expect(groups()).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Collapse group" }));
    expect(groups()).toHaveLength(2);
  });

  it("closes a group with its tabs", async () => {
    const { dock } = setup();
    await addTool("Chat");
    await addTool("Changes");
    await userEvent.click(within(groups()[0]).getByRole("button", { name: "Split right" }));
    await userEvent.click(within(groups()[1]).getByRole("button", { name: "Close group" }));
    expect(groups()).toHaveLength(1);
    expect(tabIds(dock)).toHaveLength(1);
  });

  it("adds a tool to the group whose + was used", async () => {
    const { dock } = setup();
    await addTool("Chat");
    await addTool("Changes");
    await userEvent.click(within(groups()[0]).getByRole("button", { name: "Split right" }));
    await addTool("Chat", groups()[1]);
    const right = Object.keys(dock.getState().groups).find((g) => g !== "main") as string;
    expect(dock.getState().groups[right].tabs.map((t) => t.tool)).toEqual(["changes", "chat"]);
  });
});

describe("dragging tabs", () => {
  async function twoGroups() {
    const ctx = setup();
    await addTool("Chat");
    await addTool("Changes");
    await addTool("Chat");
    await userEvent.click(within(groups()[0]).getByRole("button", { name: "Split right" }));
    const right = Object.keys(ctx.dock.getState().groups).find((g) => g !== "main") as string;
    return { ...ctx, right };
  }

  const drop = async (x: number, y: number) => {
    await act(async () => {
      fireEvent.pointerUp(window, { clientX: x, clientY: y });
      await Promise.resolve();
    });
  };

  it("moves a tab onto another group's tab strip", async () => {
    const { dock, right } = await twoGroups();
    const strip = within(groups()[1]).getByRole("tablist");
    document.elementFromPoint = vi.fn(() => strip);
    const chat = within(groups()[0]).getByRole("tab", { name: "Chat" });
    fireEvent.pointerDown(chat, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 600, clientY: 10 });
    await drop(600, 10);
    expect(dock.getState().groups[right].tabs.map((t) => t.tool)).toEqual(["chat", "chat"]);
    expect(dock.getState().groups.main.tabs.map((t) => t.tool)).toEqual(["changes"]);
  });

  it("splits onto a group's edge, and Escape cancels", async () => {
    const { dock, right } = await twoGroups();
    const target = groups()[1].closest("[data-vt-dock-group]") as HTMLElement;
    target.getBoundingClientRect = () =>
      ({ left: 500, top: 0, width: 500, height: 400, right: 1000, bottom: 400 }) as DOMRect;
    document.elementFromPoint = vi.fn(() => target);
    const chat = within(groups()[0]).getByRole("tab", { name: "Chat" });

    fireEvent.pointerDown(chat, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 750, clientY: 390 });
    fireEvent.keyDown(window, { key: "Escape" });
    await drop(750, 390);
    expect(Object.keys(dock.getState().groups)).toHaveLength(2);

    fireEvent.pointerDown(chat, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 750, clientY: 390 });
    expect(target.querySelector(".vt-pane-drop-bottom")).toBeInTheDocument();
    await drop(750, 390);
    expect(Object.keys(dock.getState().groups)).toHaveLength(3);
    expect(dock.getState().groups[right].tabs.map((t) => t.tool)).toEqual(["chat"]);
  });
});

it("a tab can carry its own accessible name", async () => {
  localStorage.clear();
  const store = createDock({ storageKey: "dock-label", initial: emptyDock("main") });
  render(
    <Dock dock={store} tools={TOOLS}>
      {() => (
        <Dock.Tab title="To do" badge={2} label="To do, 2 open">
          body
        </Dock.Tab>
      )}
    </Dock>,
  );
  act(() => {
    store.openTool({ id: "chat" });
  });
  expect(screen.getByRole("tab", { name: "To do, 2 open" })).toBeInTheDocument();
});

it("labels tab content as its tab's panel, with custom close labels and header actions", async () => {
  localStorage.clear();
  const store = createDock({ storageKey: "dock-extras", initial: emptyDock("main") });
  render(
    <Dock dock={store} tools={TOOLS} headerActions={<button type="button">Manage tools</button>}>
      {(tab) => (
        <Dock.Tab title={tab.tool} closeLabel={`Unpin ${tab.tool}`}>
          body {tab.tool}
        </Dock.Tab>
      )}
    </Dock>,
  );
  expect(screen.getByRole("button", { name: "Manage tools" })).toBeInTheDocument();
  act(() => {
    store.openTool({ id: "chat" });
    store.openTool({ id: "changes" });
  });
  const panels = screen.getAllByRole("tabpanel");
  expect(panels).toHaveLength(1);
  expect(panels[0]).toHaveTextContent("body changes");
  expect(panels[0]).toHaveAccessibleName("changes");
  await userEvent.click(screen.getByRole("button", { name: "Unpin changes" }));
  expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["chat"]);
});

describe("moving whole groups", () => {
  it("has a grip on every group, never disabled", async () => {
    setup();
    await addTool("Chat");
    expect(within(groups()[0]).getByRole("button", { name: "Move group" })).toBeEnabled();
  });

  it("can drop a group onto itself: the target shows and nothing changes", async () => {
    const { dock } = setup();
    await addTool("Chat");
    const own = groups()[0].closest("[data-vt-dock-group]") as HTMLElement;
    own.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 400, height: 400, right: 400, bottom: 400 }) as DOMRect;
    document.elementFromPoint = vi.fn(() => own);
    const before = dock.getState();
    const grip = within(groups()[0]).getByRole("button", { name: "Move group" });
    fireEvent.pointerDown(grip, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 200, clientY: 200 });
    expect(own.querySelector(".vt-pane-drop-center")).toBeInTheDocument();
    await act(async () => {
      fireEvent.pointerUp(window, { clientX: 200, clientY: 200 });
      await Promise.resolve();
    });
    expect(dock.getState()).toBe(before);
  });

  it("drags a group by its grip onto another group's center to merge it back in", async () => {
    const { dock } = setup();
    await addTool("Chat");
    await addTool("Changes");
    await userEvent.click(within(groups()[0]).getByRole("button", { name: "Split right" }));
    const before = (dock.getState().layout.root as { children: { id: string }[] }).children.map(
      (c) => c.id,
    );
    const target = groups()[1].closest("[data-vt-dock-group]") as HTMLElement;
    target.getBoundingClientRect = () =>
      ({ left: 500, top: 0, width: 500, height: 400, right: 1000, bottom: 400 }) as DOMRect;
    document.elementFromPoint = vi.fn(() => target);
    const grip = within(groups()[0]).getByRole("button", { name: "Move group" });
    fireEvent.pointerDown(grip, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 750, clientY: 200 });
    expect(target.querySelector(".vt-pane-drop-center")).toBeInTheDocument();
    await act(async () => {
      fireEvent.pointerUp(window, { clientX: 750, clientY: 200 });
      await Promise.resolve();
    });
    expect(Object.keys(dock.getState().groups)).toEqual([before[1]]);
    expect(dock.getState().groups[before[1]].tabs.map((t) => t.tool)).toEqual(["changes", "chat"]);
  });
});

describe("grab cursor while moving a group", () => {
  async function withTwoGroups() {
    setup();
    await addTool("Chat");
    await addTool("Changes");
    await userEvent.click(within(groups()[0]).getByRole("button", { name: "Split right" }));
    document.elementFromPoint = vi.fn(() => null);
    return within(groups()[0]).getByRole("button", { name: "Move group" });
  }
  const dragging = () => document.documentElement.classList.contains("vt-dragging");

  it("grabs from mouse down until mouse up, even before moving", async () => {
    const grip = await withTwoGroups();
    expect(grip).toHaveClass("vt-dock-grip");
    fireEvent.pointerDown(grip, { button: 0, clientX: 10, clientY: 10 });
    expect(dragging()).toBe(true);
    fireEvent.pointerMove(window, { clientX: 400, clientY: 10 });
    expect(dragging()).toBe(true);
    await act(async () => {
      fireEvent.pointerUp(window, { clientX: 400, clientY: 10 });
      await Promise.resolve();
    });
    expect(dragging()).toBe(false);
  });

  it("stops grabbing on Escape or a cancelled pointer", async () => {
    const grip = await withTwoGroups();
    fireEvent.pointerDown(grip, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(dragging()).toBe(false);
    fireEvent.pointerDown(grip, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerCancel(window);
    expect(dragging()).toBe(false);
  });

  it("a tab grabs only once it is actually dragged, so clicks stay clicks", async () => {
    setup();
    await addTool("Chat");
    document.elementFromPoint = vi.fn(() => null);
    const tab = screen.getByRole("tab", { name: "Chat" });
    fireEvent.pointerDown(tab, { button: 0, clientX: 10, clientY: 10 });
    expect(dragging()).toBe(false);
    fireEvent.pointerMove(window, { clientX: 200, clientY: 10 });
    expect(dragging()).toBe(true);
    await act(async () => {
      fireEvent.pointerUp(window, { clientX: 200, clientY: 10 });
      await Promise.resolve();
    });
    expect(dragging()).toBe(false);
  });
});

it("treats the gap between groups as the nearest group", async () => {
  const { dock } = setup();
  await addTool("Chat");
  await addTool("Changes");
  await userEvent.click(within(groups()[0]).getByRole("button", { name: "Split right" }));
  const [left, right] = groups().map((g) => g.closest("[data-vt-dock-group]") as HTMLElement);
  left.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 496, height: 400, right: 496, bottom: 400 }) as DOMRect;
  right.getBoundingClientRect = () =>
    ({ left: 504, top: 0, width: 496, height: 400, right: 1000, bottom: 400 }) as DOMRect;
  const workspace = left.parentElement as HTMLElement;
  document.elementFromPoint = vi.fn(() => workspace);
  const tab = within(groups()[0]).getByRole("tab", { name: "Chat" });
  fireEvent.pointerDown(tab, { button: 0, clientX: 10, clientY: 10 });
  fireEvent.pointerMove(window, { clientX: 502, clientY: 200 });
  expect(right.querySelector(".vt-pane-drop")).toBeInTheDocument();
  await act(async () => {
    fireEvent.pointerUp(window, { clientX: 502, clientY: 200 });
    await Promise.resolve();
  });
  // Just left of the right group = its left edge: Chat gets its own group beside Changes.
  const root = dock.getState().layout.root as { children: { id: string }[] };
  expect(root.children.map((c) => dock.getState().groups[c.id].tabs[0].tool)).toEqual([
    "chat",
    "changes",
  ]);
});
