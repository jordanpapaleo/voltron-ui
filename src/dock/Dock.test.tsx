import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Dock, type DockTool } from "./Dock";
import { createDock, type DockStore } from "./dock-store";
import { emptyDock, groupIds, stackLayout } from "./model";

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
const groupIdsOf = (dock: DockStore) => groupIds(dock.getState());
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
    expect(
      within(groups()[0]).queryByRole("button", { name: "Split right" }),
    ).not.toBeInTheDocument();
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

describe("locked windows and stacked windows", () => {
  const STACK_TOOLS: DockTool[] = [
    { id: "header", label: "Header", locked: true },
    { id: "notes", label: "Notes" },
    { id: "tags", label: "Tags" },
  ];
  const header = { id: "header", tool: "header" };
  const label = (tool: string) => STACK_TOOLS.find((t) => t.id === tool)?.label ?? tool;

  function setupStack({ compact = false } = {}) {
    localStorage.clear();
    const dock = createDock({
      storageKey: "dock-stack",
      initial: stackLayout(
        [header, { id: "notes", tool: "notes" }, { id: "tags", tool: "tags" }],
        [1, 6, 3],
      ),
      locked: [header],
    });
    render(
      <Dock dock={dock} tools={STACK_TOOLS} compact={compact}>
        {(tab) => (
          <Dock.Tab title={label(tab.tool)}>
            <p>Body {tab.tool}</p>
          </Dock.Tab>
        )}
      </Dock>,
    );
    return dock;
  }
  const frameOf = (name: string) =>
    screen.getByRole("region", { name }).closest("[data-vt-dock-group]") as HTMLElement;

  it("a locked window shows only its content: no tab strip, buttons or drop zone", () => {
    setupStack();
    const locked = screen.getByRole("region", { name: "Header" });
    expect(within(locked).queryByRole("tablist")).not.toBeInTheDocument();
    expect(within(locked).queryAllByRole("button")).toHaveLength(0);
    expect(frameOf("Header")).toHaveAttribute("data-vt-no-drop");
    expect(frameOf("Notes")).not.toHaveAttribute("data-vt-no-drop");
    const body = screen.getByText("Body header").closest("[data-vt-dock-tab]") as HTMLElement;
    expect(body).toBeVisible();
    expect(frameOf("Header")).toContainElement(body);
  });

  it("a locked window sizes to its content, outside the ratio layout", () => {
    setupStack();
    const header = frameOf("Header");
    expect(header).toHaveAttribute("data-vt-dock-size", "content");
    // In flow with no ratio size: its height is its content's, whatever the panel's height.
    expect(header.style.height).toBe("");
    expect(header.style.top).toBe("");
    expect(header).toHaveClass("shrink-0");
    const workspace = document.querySelector("[data-vt-workspace]") as HTMLElement;
    expect(workspace).not.toContainElement(header);
    expect(workspace).toHaveClass("flex-1");
    expect(header.compareDocumentPosition(workspace)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    // The other windows share the rest by their own ratios (6:3); the header's 1 is ignored.
    expect(frameOf("Notes").style.top).toBe("0%");
    expect(Number.parseFloat(frameOf("Notes").style.height)).toBeCloseTo(200 / 3);
    expect(Number.parseFloat(frameOf("Tags").style.height)).toBeCloseTo(100 / 3);
  });

  it("a header put back by ensureLocked also sizes to its content", () => {
    localStorage.clear();
    localStorage.setItem(
      "dock-restored",
      JSON.stringify(
        stackLayout([
          { id: "notes", tool: "notes" },
          { id: "tags", tool: "tags" },
        ]),
      ),
    );
    const dock = createDock({
      storageKey: "dock-restored",
      initial: stackLayout([header, { id: "notes", tool: "notes" }]),
      locked: [header],
    });
    render(
      <Dock dock={dock} tools={STACK_TOOLS} compact>
        {(tab) => <Dock.Tab title={label(tab.tool)}>Body {tab.tool}</Dock.Tab>}
      </Dock>,
    );
    expect(frameOf("Header")).toHaveAttribute("data-vt-dock-size", "content");
    expect(frameOf("Header").style.height).toBe("");
    expect(frameOf("Notes").style.top).toBe("0%");
    expect(frameOf("Notes").style.height).toBe("50%");
    // Still a stack: the windows below keep compact labels.
    expect(frameOf("Notes")).toHaveAttribute("data-vt-dock-header", "compact");
  });

  it("no separator resizes a locked window", async () => {
    const dock = setupStack();
    const separators = screen.getAllByRole("separator", { name: "Resize panes" });
    // Only Notes | Tags: none between the header and Notes.
    expect(separators).toHaveLength(1);
    const before = dock.getState().layout.root;
    separators[0].focus();
    await userEvent.keyboard("{ArrowDown}");
    const root = dock.getState().layout.root;
    if (root.type !== "split" || before.type !== "split") throw new Error("expected a split");
    expect(root.sizes[0]).toBe(before.sizes[0]);
    expect(root.sizes[1]).toBeGreaterThan(before.sizes[1]);
  });

  it("hides a locked window while another window is expanded", async () => {
    setupStack({ compact: true });
    await userEvent.click(
      within(screen.getByRole("region", { name: "Notes" })).getByRole("button", {
        name: "Expand group",
      }),
    );
    const headerFrame = document.querySelector("[data-vt-dock-group='header']") as HTMLElement;
    expect(headerFrame).not.toBeVisible();
    expect(frameOf("Notes").style.height).toBe("100%");
  });

  it("doesn't offer locked tools in +", async () => {
    setupStack();
    await userEvent.click(
      within(screen.getByRole("region", { name: "Notes" })).getByRole("button", {
        name: "Add tool",
      }),
    );
    expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Notes", "Tags"]);
  });

  it("dropping a tab onto a locked window does nothing and shows no target", async () => {
    const dock = setupStack();
    const target = frameOf("Header");
    target.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 300, height: 40, right: 300, bottom: 40 }) as DOMRect;
    document.elementFromPoint = vi.fn(() => target);
    const before = dock.getState();
    const tab = within(screen.getByRole("region", { name: "Tags" })).getByRole("tab", {
      name: "Tags",
    });
    fireEvent.pointerDown(tab, { button: 0, clientX: 10, clientY: 300 });
    fireEvent.pointerMove(window, { clientX: 150, clientY: 20 });
    expect(target.querySelector(".vt-pane-drop")).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.pointerUp(window, { clientX: 150, clientY: 20 });
      await Promise.resolve();
    });
    // Pressing the tab only activates its window; nothing moves.
    expect(dock.getState().groups).toBe(before.groups);
    expect(dock.getState().layout.root).toBe(before.layout.root);
  });

  it("dropping over a locked window's content does nothing and shows no target anywhere", async () => {
    const dock = setupStack();
    const frames = ["Header", "Notes", "Tags"].map(frameOf);
    const boxes = [
      { left: 0, top: 0, width: 300, height: 40 },
      { left: 0, top: 40, width: 300, height: 240 },
      { left: 0, top: 280, width: 300, height: 120 },
    ];
    frames.forEach((frame, i) => {
      const b = boxes[i];
      frame.getBoundingClientRect = () =>
        ({ ...b, right: b.left + b.width, bottom: b.top + b.height }) as DOMRect;
    });
    // The pointer is over the header's content, which renders outside its frame.
    const body = screen.getByText("Body header");
    expect(body.closest("[data-vt-no-drop]")).not.toBeNull();
    document.elementFromPoint = vi.fn(() => body);
    const before = dock.getState();
    const tab = within(screen.getByRole("region", { name: "Tags" })).getByRole("tab", {
      name: "Tags",
    });
    fireEvent.pointerDown(tab, { button: 0, clientX: 10, clientY: 300 });
    fireEvent.pointerMove(window, { clientX: 150, clientY: 38 });
    expect(document.querySelector(".vt-pane-drop")).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.pointerUp(window, { clientX: 150, clientY: 38 });
      await Promise.resolve();
    });
    expect(dock.getState().groups).toBe(before.groups);
    expect(dock.getState().layout.root).toBe(before.layout.root);
  });

  it("dragging a window over a locked window's content shows no target and moves nothing", async () => {
    const dock = setupStack();
    const body = screen.getByText("Body header");
    document.elementFromPoint = vi.fn(() => body);
    const before = dock.getState();
    const notes = within(screen.getByRole("region", { name: "Notes" }));
    const grip = notes.getByRole("button", { name: "Move group" });
    fireEvent.pointerDown(grip, { button: 0, clientX: 10, clientY: 100 });
    fireEvent.pointerMove(window, { clientX: 150, clientY: 20 });
    expect(document.querySelector(".vt-pane-drop")).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.pointerUp(window, { clientX: 150, clientY: 20 });
      await Promise.resolve();
    });
    expect(dock.getState().layout.root).toBe(before.layout.root);
  });

  it("compact: a single-tab window in a stack shows a group label instead of a tab strip", async () => {
    const dock = setupStack({ compact: true });
    const notes = screen.getByRole("region", { name: "Notes" });
    expect(notes.querySelector("[data-vt-dock-compact]")).toBeInTheDocument();
    expect(within(notes).getByRole("tab", { name: "Notes" })).toHaveClass("vt-dock-label");
    expect(within(notes).queryByRole("button", { name: "Split right" })).not.toBeInTheDocument();
    for (const name of ["Move group", "Add tool", "Expand group", "Close Notes"]) {
      expect(within(notes).getByRole("button", { name })).toBeEnabled();
    }
    const body = screen.getByText("Body notes").closest("[data-vt-dock-tab]") as HTMLElement;
    expect(body.getAttribute("style")).toContain("+ 29px)");
    // A second tab brings back the full tab strip.
    act(() => {
      dock.openTool({ id: "tags2" }, { groupId: "notes" });
    });
    expect(notes.querySelector("[data-vt-dock-compact]")).not.toBeInTheDocument();
    expect(within(notes).getByRole("button", { name: "Split right" })).toBeInTheDocument();
  });

  it("compact: the grip drags the window like a full one (reorder in the stack)", async () => {
    const dock = setupStack({ compact: true });
    const notes = screen.getByRole("region", { name: "Notes" });
    // Same grip as the full header, first in the compact header.
    const grip = within(notes).getByRole("button", { name: "Move group" });
    expect(grip).toHaveClass("vt-dock-grip");
    expect(grip).toHaveAttribute("data-vt-drag-handle");
    expect(notes.querySelector("[data-vt-dock-compact]")?.firstElementChild).toBe(grip);
    const target = frameOf("Tags");
    target.getBoundingClientRect = () =>
      ({ left: 0, top: 280, width: 300, height: 120, right: 300, bottom: 400 }) as DOMRect;
    document.elementFromPoint = vi.fn(() => target);
    fireEvent.pointerDown(grip, { button: 0, clientX: 10, clientY: 50 });
    fireEvent.pointerMove(window, { clientX: 150, clientY: 395 });
    expect(target.querySelector(".vt-pane-drop-bottom")).toBeInTheDocument();
    await act(async () => {
      fireEvent.pointerUp(window, { clientX: 150, clientY: 395 });
      await Promise.resolve();
    });
    expect(groupIdsOf(dock)).toEqual(["header", "tags", "notes"]);
  });

  it("a locked window has no grip", () => {
    setupStack({ compact: true });
    expect(
      frameOf("Header").querySelector("[data-vt-drag-handle], .vt-dock-grip"),
    ).not.toBeInTheDocument();
  });

  it("compact: the label closes its window and stays a drop target", async () => {
    const dock = setupStack({ compact: true });
    const tags = screen.getByRole("region", { name: "Tags" });
    expect(within(tags).getByRole("tablist")).toHaveAttribute("data-vt-dock-strip", "tags");
    await userEvent.click(within(tags).getByRole("button", { name: "Close Tags" }));
    expect(dock.getState().groups.tags).toBeUndefined();
  });

  it("without compact, stacked single-tab windows keep the full header", () => {
    setupStack();
    const notes = screen.getByRole("region", { name: "Notes" });
    expect(notes.querySelector("[data-vt-dock-compact]")).not.toBeInTheDocument();
    expect(within(notes).getByRole("button", { name: "Move group" })).toBeInTheDocument();
  });

  it("closing the last unlocked window leaves an empty window with +", async () => {
    localStorage.clear();
    const dock = createDock({
      storageKey: "dock-last",
      initial: stackLayout([header, { id: "notes", tool: "notes" }]),
      locked: [header],
    });
    render(
      <Dock dock={dock} tools={STACK_TOOLS} compact>
        {(tab) => <Dock.Tab title={label(tab.tool)}>x</Dock.Tab>}
      </Dock>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Close Notes" }));
    expect(screen.getByText("Open a tool with +")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add tool" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Header" })).toBeInTheDocument();
  });
});

describe("per-window header actions (Dock.Tab actions)", () => {
  const TOOLS2: DockTool[] = [
    { id: "header", label: "Header", locked: true },
    { id: "notes", label: "Notes" },
    { id: "tags", label: "Tags" },
  ];
  const header = { id: "header", tool: "header" };

  function setupActions(compact: boolean) {
    localStorage.clear();
    const dock = createDock({
      storageKey: "dock-actions",
      initial: stackLayout([header, { id: "notes", tool: "notes" }, { id: "tags", tool: "tags" }]),
      locked: [header],
    });
    render(
      <Dock
        dock={dock}
        tools={TOOLS2}
        compact={compact}
        headerActions={<button type="button">Shared</button>}
      >
        {(tab) => (
          <Dock.Tab title={tab.tool} actions={<button type="button">Act {tab.tool}</button>}>
            <p>Body {tab.tool}</p>
          </Dock.Tab>
        )}
      </Dock>,
    );
    return dock;
  }

  it("renders in the compact header, before the Dock's controls", () => {
    setupActions(true);
    const notes = screen.getByRole("region", { name: "notes" });
    const bar = notes.querySelector("[data-vt-dock-compact]") as HTMLElement;
    const names = within(bar)
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label") ?? b.textContent);
    expect(names.indexOf("Act notes")).toBeGreaterThan(-1);
    expect(names.indexOf("Act notes")).toBeLessThan(names.indexOf("Shared"));
    expect(names.indexOf("Shared")).toBeLessThan(names.indexOf("Add tool"));
    expect(within(notes).queryByRole("button", { name: "Act tags" })).not.toBeInTheDocument();
  });

  it("renders in the full header and follows the active tab", async () => {
    const dock = setupActions(false);
    expect(screen.getByRole("button", { name: "Act notes" })).toBeInTheDocument();
    act(() => {
      dock.openTool({ id: "tags2" }, { groupId: "notes" });
    });
    const notes = screen.getByRole("region", { name: /tags2|notes/ });
    expect(within(notes).getAllByRole("tab")).toHaveLength(2);
    expect(within(notes).getByRole("button", { name: "Act tags2" })).toBeInTheDocument();
    expect(within(notes).queryByRole("button", { name: "Act notes" })).not.toBeInTheDocument();
    await userEvent.click(within(notes).getByRole("tab", { name: "notes" }));
    expect(within(notes).getByRole("button", { name: "Act notes" })).toBeInTheDocument();
    expect(within(notes).queryByRole("button", { name: "Act tags2" })).not.toBeInTheDocument();
  });

  it("is absent for locked windows", () => {
    setupActions(true);
    expect(screen.queryByRole("button", { name: "Act header" })).not.toBeInTheDocument();
  });
});

describe("the + menu is never clipped by its window", () => {
  const TOOLS3: DockTool[] = [
    { id: "header", label: "Header", locked: true },
    { id: "notes", label: "Notes" },
    { id: "tags", label: "Tags" },
  ];
  const header = { id: "header", tool: "header" };

  function setupCompact() {
    localStorage.clear();
    const dock = createDock({
      storageKey: "dock-menu",
      initial: stackLayout([header, { id: "notes", tool: "notes" }, { id: "tags", tool: "tags" }]),
      locked: [header],
    });
    render(
      <Dock dock={dock} tools={TOOLS3} compact>
        {(tab) => <Dock.Tab title={tab.tool}>Body {tab.tool}</Dock.Tab>}
      </Dock>,
    );
    const frame = document.querySelector("[data-vt-dock-group='notes']") as HTMLElement;
    const button = within(frame).getByRole("button", { name: "Add tool" });
    return { frame, button };
  }

  const rect = (r: Partial<DOMRect>) =>
    ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, ...r }) as DOMRect;

  it("renders in a portal outside the window's frame, positioned from the trigger", async () => {
    const { frame, button } = setupCompact();
    button.getBoundingClientRect = () =>
      rect({ top: 100, bottom: 124, left: 200, right: 224, width: 24, height: 24 });
    await userEvent.click(button);
    const menu = screen.getByRole("menu", { name: "Tools" });
    expect(frame).not.toContainElement(menu);
    expect(menu.parentElement).toBe(document.body);
    expect(menu.style.position).toBe("fixed");
    // Below the trigger, right edges aligned (jsdom menus measure 0 wide).
    expect(menu.style.top).toBe("128px");
    expect(menu.style.left).toBe("224px");
  });

  it("flips above the trigger when there is no room below", async () => {
    const { button } = setupCompact();
    button.getBoundingClientRect = () =>
      rect({ top: 700, bottom: 724, left: 200, right: 224, width: 24, height: 24 });
    const measure = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (this.getAttribute("role") === "menu") return rect({ width: 220, height: 200 });
        return rect({});
      });
    try {
      await userEvent.click(button);
      const menu = screen.getByRole("menu", { name: "Tools" });
      expect(window.innerHeight).toBe(768);
      expect(menu.style.top).toBe(`${700 - 4 - 200}px`);
      expect(menu.style.left).toBe(`${224 - 220}px`);
    } finally {
      measure.mockRestore();
    }
  });

  it("clamps into the viewport horizontally", async () => {
    const { button } = setupCompact();
    button.getBoundingClientRect = () =>
      rect({ top: 10, bottom: 34, left: 2, right: 26, width: 24, height: 24 });
    const measure = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (this.getAttribute("role") === "menu") return rect({ width: 220, height: 100 });
        return rect({});
      });
    try {
      await userEvent.click(button);
      expect(screen.getByRole("menu", { name: "Tools" }).style.left).toBe("4px");
    } finally {
      measure.mockRestore();
    }
  });

  it("focuses the first item only once the menu is placed and visible", async () => {
    const { button } = setupCompact();
    button.getBoundingClientRect = () =>
      rect({ top: 100, bottom: 124, left: 200, right: 224, width: 24, height: 24 });
    const seen: { visibility: string; top: string }[] = [];
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    focus.mockImplementation(function (this: HTMLElement) {
      if (this.getAttribute("role") === "menuitem") {
        const menu = this.closest("[role=menu]") as HTMLElement;
        seen.push({ visibility: menu.style.visibility, top: menu.style.top });
      }
    });
    try {
      await userEvent.click(button);
    } finally {
      focus.mockRestore();
    }
    // A visibility:hidden element can't take focus in a real browser.
    expect(seen).toEqual([{ visibility: "", top: "128px" }]);
  });

  it("keeps keyboard use, and closes on Escape and on an outside click", async () => {
    const { button } = setupCompact();
    await userEvent.click(button);
    expect(screen.getByRole("menuitem", { name: "Notes" })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("menuitem", { name: "Tags" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(button).toHaveFocus();
    await userEvent.click(button);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("picking a tool opens it in the window whose + was used", async () => {
    const { button } = setupCompact();
    await userEvent.click(button);
    await userEvent.click(screen.getByRole("menuitem", { name: "Tags" }));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});

describe("a window's own actions are set apart from the Dock's controls", () => {
  const TOOLS4: DockTool[] = [
    { id: "notes", label: "Notes" },
    { id: "tags", label: "Tags" },
  ];

  function setupSep(compact: boolean, withActions = true) {
    localStorage.clear();
    const dock = createDock({
      storageKey: "dock-sep",
      initial: stackLayout([
        { id: "notes", tool: "notes" },
        { id: "tags", tool: "tags" },
      ]),
    });
    render(
      <Dock dock={dock} tools={TOOLS4} compact={compact}>
        {(tab) => (
          <Dock.Tab
            title={tab.tool}
            actions={withActions ? <button type="button">New {tab.tool}</button> : undefined}
          >
            Body
          </Dock.Tab>
        )}
      </Dock>,
    );
  }

  for (const compact of [true, false]) {
    it(`groups the actions and draws a divider before the Dock's controls (${compact ? "compact" : "full"} header)`, () => {
      setupSep(compact);
      const frame = document.querySelector("[data-vt-dock-group='notes']") as HTMLElement;
      const group = frame.querySelector("[data-vt-dock-actions]") as HTMLElement;
      expect(group).toHaveClass("vt-dock-actions");
      expect(within(group).getByRole("button", { name: "New notes" })).toBeInTheDocument();
      const divider = frame.querySelector("[data-vt-dock-divider]") as HTMLElement;
      expect(divider).toHaveClass("vt-dock-divider");
      expect(divider).toHaveAttribute("aria-hidden", "true");
      const add = within(frame).getByRole("button", { name: "Add tool" });
      expect(group.compareDocumentPosition(divider)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(divider.compareDocumentPosition(add)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });
  }

  it("draws no divider when the window has no actions", () => {
    setupSep(true, false);
    expect(document.querySelector("[data-vt-dock-divider]")).toBeNull();
    expect(document.querySelector("[data-vt-dock-actions]")).toBeNull();
  });
});

describe("preview tabs and double-click", () => {
  it("draws a preview tab's title in italics and reports a double-click", async () => {
    localStorage.clear();
    const store = createDock({ storageKey: "dock-preview", initial: emptyDock("main") });
    const onDoubleClick = vi.fn();
    render(
      <Dock dock={store} tools={TOOLS}>
        {(tab) => (
          <Dock.Tab
            title={tab.tool === "chat" ? "notes.md" : "Changes"}
            preview={tab.tool === "chat"}
            onDoubleClick={onDoubleClick}
          >
            <p>body</p>
          </Dock.Tab>
        )}
      </Dock>,
    );
    act(() => {
      store.openTool({ id: "chat", multiple: true });
      store.openTool({ id: "changes" });
    });
    const preview = screen.getByRole("tab", { name: "notes.md" });
    expect(preview).toHaveAttribute("data-preview", "true");
    expect(within(preview).getByText("notes.md")).toHaveClass("italic");
    expect(screen.getByRole("tab", { name: "Changes" })).not.toHaveAttribute("data-preview");
    await userEvent.dblClick(preview);
    expect(onDoubleClick).toHaveBeenCalled();
  });
});

describe("controls", () => {
  const renderDock = (props: Partial<React.ComponentProps<typeof Dock>> = {}) => {
    localStorage.clear();
    const store = createDock({ storageKey: "dock-ctl", initial: emptyDock("main") });
    render(
      <Dock dock={store} tools={TOOLS} {...props}>
        {(tab) => <Dock.Tab title={tab.tool === "chat" ? "Chat" : "Changes"}>body</Dock.Tab>}
      </Dock>,
    );
    return store;
  };
  const names = () =>
    within(groups()[0])
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label"));

  it("hides unavailable controls instead of disabling them", async () => {
    renderDock();
    await addTool("Chat");
    const buttons = within(groups()[0]).getAllByRole("button");
    expect(buttons.filter((b) => (b as HTMLButtonElement).disabled)).toHaveLength(0);
    expect(names()).not.toContain("Split right");
    expect(names()).not.toContain("Expand group");
    expect(names()).toContain("Close group");
  });

  it('controls="none" removes every header control but keeps the tabs', () => {
    const store = createDock({ storageKey: "dock-none", initial: emptyDock("main") });
    store.openTool(TOOLS[0]);
    store.openTool(TOOLS[1]);
    localStorage.clear();
    render(
      <Dock dock={store} tools={TOOLS} controls="none">
        {(tab) => <Dock.Tab title={tab.tool === "chat" ? "Chat" : "Changes"}>body</Dock.Tab>}
      </Dock>,
    );
    expect(screen.getAllByRole("tab")).toHaveLength(2);
    expect(within(groups()[0]).queryAllByRole("button")).toHaveLength(0);
  });

  it("controls config hides only what is named", () => {
    const store = createDock({ storageKey: "dock-some", initial: emptyDock("main") });
    store.openTool(TOOLS[0]);
    store.openTool(TOOLS[0]);
    render(
      <Dock dock={store} tools={TOOLS} controls={{ add: false, grip: false, split: false }}>
        {() => <Dock.Tab title="Chat">body</Dock.Tab>}
      </Dock>,
    );
    expect(names()).not.toContain("Add tool");
    expect(names()).not.toContain("Move group");
    expect(names()).not.toContain("Split right");
    expect(names()).toContain("Close group");
  });

  it("shows split when available and no config is given", () => {
    const store = createDock({ storageKey: "dock-def", initial: emptyDock("main") });
    store.openTool(TOOLS[0]);
    store.openTool(TOOLS[0]);
    render(
      <Dock dock={store} tools={TOOLS}>
        {() => <Dock.Tab title="Chat">body</Dock.Tab>}
      </Dock>,
    );
    expect(names()).toEqual(
      expect.arrayContaining(["Split right", "Split down", "Add tool", "Move group"]),
    );
  });
});

describe("pinned tabs", () => {
  const primary = { id: "primary", tool: "main" };
  const PINNED_TOOLS: DockTool[] = [
    { id: "main", label: "Main", pinned: true },
    { id: "terminal", label: "Terminal", multiple: true },
  ];
  function pinnedSetup(tools: DockTool[] = PINNED_TOOLS) {
    localStorage.clear();
    const dock = createDock({
      storageKey: "dock-pinned-ui",
      initial: {
        ...emptyDock("main"),
        groups: { main: { tabs: [primary], activeTabId: "primary" } },
      },
      pinned: [primary],
    });
    render(
      <Dock dock={dock} tools={tools}>
        {(tab) => (
          <Dock.Tab title={tab.tool === "main" ? "Primary" : "Shell"}>
            <p>{tab.id}</p>
          </Dock.Tab>
        )}
      </Dock>,
    );
    return dock;
  }
  const buttonNames = () =>
    within(groups()[0])
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label"));

  it("alone, its window shows only the + (no close, split, expand)", () => {
    pinnedSetup();
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Primary"]);
    const names = buttonNames();
    expect(names).toContain("Add tool");
    for (const name of ["Close Primary", "Close group", "Split right", "Expand group"]) {
      expect(names).not.toContain(name);
    }
  });

  it("is not offered in +", async () => {
    pinnedSetup();
    await userEvent.click(screen.getByRole("button", { name: "Add tool" }));
    expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Terminal"]);
  });

  it("beside other tabs: they can close, it can't; Close group closes only them", async () => {
    const onClose = vi.fn();
    const confirmClose = vi.fn(() => true);
    const dock = pinnedSetup([
      PINNED_TOOLS[0],
      { ...PINNED_TOOLS[1], onClose, confirmClose } as DockTool,
    ]);
    await addTool("Terminal");
    const names = buttonNames();
    expect(names).toContain("Close Shell");
    expect(names).not.toContain("Close Primary");
    await userEvent.click(within(groups()[0]).getByRole("button", { name: "Close group" }));
    expect(confirmClose).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onClose.mock.calls[0][0].tool).toBe("terminal");
    expect(tabIds(dock)).toEqual(["primary"]);
    expect(buttonNames()).not.toContain("Close group");
  });

  it("a tool's own pinned flag hides its close even without the store option", () => {
    localStorage.clear();
    const dock = createDock({ storageKey: "dock-pinned-flag", initial: emptyDock("main") });
    dock.openTab(primary);
    render(
      <Dock dock={dock} tools={PINNED_TOOLS}>
        {() => <Dock.Tab title="Primary">body</Dock.Tab>}
      </Dock>,
    );
    expect(buttonNames()).not.toContain("Close Primary");
    expect(buttonNames()).not.toContain("Close group");
  });
});

it("switching tabs takes focus out of the panel it hides", () => {
  const { dock } = setup();
  let first = "";
  let second = "";
  act(() => {
    first = dock.openTool({ id: "chat", multiple: true });
  });
  const body = screen.getByRole("textbox", { name: `Body ${first}` });
  body.focus();
  expect(body).toHaveFocus();
  act(() => {
    second = dock.openTool({ id: "chat", multiple: true });
  });
  expect(screen.getByRole("textbox", { name: `Body ${second}` })).toBeVisible();
  expect(body).not.toHaveFocus();
});

describe("divider drags (V-ISSUE-9, 11, 12)", () => {
  beforeAll(() => {
    // jsdom has no pointer capture.
    const proto = Element.prototype as unknown as Record<string, unknown>;
    proto.setPointerCapture ??= () => {};
    proto.releasePointerCapture ??= () => {};
    proto.hasPointerCapture ??= () => false;
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const STACK_TOOLS: DockTool[] = [
    { id: "header", label: "Header", locked: true },
    { id: "a", label: "A" },
    { id: "b", label: "B" },
  ];

  /** header (locked, content-sized) / A / B at equal saved ratios. */
  function stack() {
    localStorage.clear();
    const dock = createDock({
      storageKey: "stack",
      initial: stackLayout([
        { id: "header", tool: "header" },
        { id: "a", tool: "a" },
        { id: "b", tool: "b" },
      ]),
      locked: [{ id: "header", tool: "header" }],
    });
    const renders = vi.fn();
    const view = render(
      <Dock dock={dock} tools={STACK_TOOLS}>
        {(tab) => {
          renders(tab.id);
          return (
            <Dock.Tab title={tab.tool}>
              <p>{tab.tool} body</p>
            </Dock.Tab>
          );
        }}
      </Dock>,
    );
    const workspace = view.container.querySelector("[data-vt-workspace]") as HTMLElement;
    workspace.getBoundingClientRect = () =>
      ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        width: 1000,
        height: 1000,
        right: 1000,
        bottom: 1000,
      }) as DOMRect;
    const separator = screen.getByRole("separator", { name: "Resize panes" });
    return { dock, view, separator, renders };
  }

  /** A's share of what A and B share, from the saved layout. */
  const shareOfA = (dock: DockStore) => {
    const sizes = (dock.getState().layout.root as { sizes: number[] }).sizes;
    return sizes[1] / (sizes[1] + sizes[2]);
  };

  it("header/A/B stack: 10% pointer move moves the divider 10%", () => {
    const { dock, separator } = stack();
    expect(shareOfA(dock)).toBeCloseTo(0.5);
    fireEvent.pointerDown(separator, { button: 0, pointerId: 1, clientX: 0, clientY: 500 });
    fireEvent.pointerMove(separator, { pointerId: 1, clientX: 0, clientY: 600 });
    fireEvent.pointerUp(separator, { pointerId: 1, clientX: 0, clientY: 600 });
    expect(shareOfA(dock)).toBeCloseTo(0.6);
  });

  it("previews pane geometry while dragging without saving or re-rendering tools", () => {
    const { dock, separator, renders } = stack();
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const before = dock.getState();
    const panelA = document.querySelector('[data-vt-dock-tab="a"]') as HTMLElement;
    const heightBefore = panelA.style.height;
    renders.mockClear();

    fireEvent.pointerDown(separator, { button: 0, pointerId: 1, clientX: 0, clientY: 500 });
    fireEvent.pointerMove(separator, { pointerId: 1, clientX: 0, clientY: 550 });
    fireEvent.pointerMove(separator, { pointerId: 1, clientX: 0, clientY: 600 });

    expect(dock.getState()).toBe(before);
    expect(setItem).not.toHaveBeenCalled();
    expect(renders).not.toHaveBeenCalled();
    expect(panelA.style.height).not.toBe(heightBefore);
  });

  it("drag writes localStorage once", () => {
    const { separator } = stack();
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    fireEvent.pointerDown(separator, { button: 0, pointerId: 1, clientX: 0, clientY: 500 });
    for (const y of [520, 540, 560, 580, 600]) {
      fireEvent.pointerMove(separator, { pointerId: 1, clientX: 0, clientY: y });
    }
    fireEvent.pointerUp(separator, { pointerId: 1, clientX: 0, clientY: 600 });
    expect(setItem.mock.calls.filter(([key]) => key === "stack")).toHaveLength(1);
  });

  it("cancel reverts", () => {
    const { dock, separator } = stack();
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const before = dock.getState();
    const panelA = document.querySelector('[data-vt-dock-tab="a"]') as HTMLElement;
    const heightBefore = panelA.style.height;
    fireEvent.pointerDown(separator, { button: 0, pointerId: 1, clientX: 0, clientY: 500 });
    fireEvent.pointerMove(separator, { pointerId: 1, clientX: 0, clientY: 650 });
    fireEvent.pointerCancel(separator, { pointerId: 1 });
    expect(setItem.mock.calls).toEqual([]);
    expect(dock.getState()).toBe(before);
    expect(panelA.style.height).toBe(heightBefore);
  });

  it("keyboard resize commits per step", () => {
    const { dock, separator } = stack();
    fireEvent.keyDown(separator, { key: "ArrowDown" });
    expect(shareOfA(dock)).toBeGreaterThan(0.5);
  });

  it("unmount mid-drag restores body cursor and userSelect", () => {
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    const { view, separator } = stack();
    fireEvent.pointerDown(separator, { button: 0, pointerId: 1, clientX: 0, clientY: 500 });
    expect(document.body.style.userSelect).toBe("none");
    view.unmount();
    expect(document.body.style.cursor).toBe("");
    expect(document.body.style.userSelect).toBe("");
  });
});
