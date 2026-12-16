import { act, renderHook } from "@testing-library/react";
import { createDock, pruneUnknownTools, useDock } from "./dock-store";
import { emptyDock, groupIds, stackLayout } from "./model";

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

const make = () => createDock({ storageKey: "dock", initial: emptyDock("main") });
const tabs = (dock: ReturnType<typeof make>, group = "main") =>
  dock.getState().groups[group]?.tabs.map((t) => t.tool);

it("openTool opens a new tab for multi-instance tools", () => {
  const dock = make();
  dock.openTool({ id: "chat", multiple: true });
  dock.openTool({ id: "chat", multiple: true });
  expect(tabs(dock)).toEqual(["chat", "chat"]);
  const ids = dock.getState().groups.main.tabs.map((t) => t.id);
  expect(new Set(ids).size).toBe(2);
});

it("openTool focuses the existing tab of a single-instance tool", () => {
  const dock = make();
  dock.openTool({ id: "changes" });
  dock.openTool({ id: "files" });
  dock.openTool({ id: "changes" });
  expect(tabs(dock)).toEqual(["changes", "files"]);
  const active = dock.getState().groups.main.activeTabId;
  expect(dock.getState().groups.main.tabs.find((t) => t.id === active)?.tool).toBe("changes");
});

it("openTool carries app data and can target a group", () => {
  const dock = make();
  dock.openTool({ id: "note", multiple: true }, { data: { noteId: "01X" } });
  expect(dock.getState().groups.main.tabs[0].data).toEqual({ noteId: "01X" });
});

it("saves every change and restores it", () => {
  const dock = make();
  dock.openTool({ id: "chat", multiple: true });
  dock.openTool({ id: "terminal" });
  const terminal = dock.getState().groups.main.tabs[1].id;
  dock.splitTab(terminal, "right");
  expect(make().getState()).toEqual(dock.getState());
});

it("runs group operations", () => {
  const dock = make();
  dock.openTool({ id: "a" });
  dock.openTool({ id: "b" });
  const b = dock.getState().groups.main.tabs[1].id;
  dock.splitTab(b, "bottom");
  const [, other] = Object.keys(dock.getState().groups);
  dock.toggleMaximizeGroup(other);
  expect(dock.getState().layout.maximizedId).toBe(other);
  dock.closeGroup(other);
  expect(Object.keys(dock.getState().groups)).toEqual(["main"]);
});

it("falls back to the initial dock when saved data is corrupt", () => {
  localStorage.setItem("dock", "{broken");
  expect(make().getState()).toEqual(emptyDock("main"));
});

it("keeps working when storage is unavailable", () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("quota");
  });
  const dock = make();
  dock.openTool({ id: "chat" });
  expect(tabs(dock)).toEqual(["chat"]);
});

it("useDock re-renders on change", () => {
  const dock = make();
  const { result } = renderHook(() => useDock(dock));
  act(() => dock.openTool({ id: "chat" }));
  expect(result.current.groups.main.tabs).toHaveLength(1);
});

it("moveGroup places a group beside another, or merges it on a center drop", () => {
  const dock = make();
  dock.openTool({ id: "a" });
  dock.openTool({ id: "b" });
  dock.openTool({ id: "c" });
  const [, b, c] = dock.getState().groups.main.tabs.map((t) => t.id);
  dock.splitTab(b, "right");
  dock.splitTab(c, "right");
  const order = () =>
    (dock.getState().layout.root as { children: { id: string }[] }).children.map((n) =>
      dock
        .getState()
        .groups[n.id].tabs.map((t) => t.tool)
        .join(""),
    );
  // c split out of the first group lands next to it: a, c, b.
  expect(order()).toEqual(["a", "c", "b"]);
  const ids = (dock.getState().layout.root as { children: { id: string }[] }).children.map(
    (n) => n.id,
  );
  dock.moveGroup(ids[2], ids[0], "right");
  expect(order()).toEqual(["a", "b", "c"]);
  dock.moveGroup(ids[2], ids[0], "center");
  expect(order()).toEqual(["ab", "c"]);
});

describe("locked windows", () => {
  const header = { id: "header", tool: "header" };
  const notes = { id: "notes", tool: "notes" };
  const tags = { id: "tags", tool: "tags" };
  const makeLocked = () =>
    createDock({
      storageKey: "left",
      initial: stackLayout([header, notes, tags], [1, 6, 3]),
      locked: [header],
    });

  it("knows the locked tools", () => {
    const dock = makeLocked();
    expect(dock.isLocked("header")).toBe(true);
    expect(dock.isLocked("notes")).toBe(false);
    expect(make().isLocked("header")).toBe(false);
  });

  it("never starts with the locked window active", () => {
    expect(makeLocked().getState().layout.activeId).toBe("notes");
    localStorage.setItem("left", JSON.stringify(stackLayout([header, tags])));
    expect(makeLocked().getState().layout.activeId).toBe("tags");
  });

  it("refuses every change to a locked window", () => {
    const dock = makeLocked();
    dock.activateGroup("notes");
    expect(dock.getState().layout.activeId).toBe("notes");
    const before = dock.getState();
    dock.closeTab("header");
    dock.closeGroup("header");
    dock.moveTab("header", "notes");
    dock.moveTab("notes", "header");
    dock.splitTab("notes", "bottom", "header");
    dock.moveGroup("header", "tags", "bottom");
    dock.moveGroup("tags", "header", "top");
    dock.moveGroup("tags", "header", "center");
    dock.moveGroup("header", "tags", "center");
    dock.toggleMaximizeGroup("header");
    dock.activateGroup("header");
    expect(dock.getState()).toBe(before);
  });

  it("opens tools in an unlocked window even when the locked one is active", () => {
    const dock = makeLocked();
    dock.activateTab("header");
    dock.openTool({ id: "chat" });
    expect(dock.getState().groups.notes.tabs.map((t) => t.tool)).toEqual(["notes", "chat"]);
  });

  it("never resizes a locked window through a separator", () => {
    const dock = makeLocked();
    const before = dock.getState();
    dock.resizeGroups("stack", 0, 0.2);
    dock.resizeGroups("stack", 0, -0.2);
    expect(dock.getState()).toBe(before);
    // The separator between two unlocked windows still works.
    dock.resizeGroups("stack", 1, 0.05);
    expect(dock.getState().layout.root).not.toBe(before.layout.root);
  });

  it("puts a locked tool back at the top when a saved dock lacks it", () => {
    localStorage.setItem("left", JSON.stringify(stackLayout([notes, tags])));
    const dock = makeLocked();
    expect(groupIds(dock.getState())).toEqual(["header", "notes", "tags"]);
  });
});

describe("focusTool", () => {
  it("activates the existing tab of a tool and its window", () => {
    const dock = createDock({
      storageKey: "left",
      initial: stackLayout([
        { id: "notes", tool: "notes" },
        { id: "tags", tool: "tags" },
      ]),
    });
    dock.openTool({ id: "views" }, { groupId: "tags" });
    expect(dock.focusTool("tags")).toBe(true);
    expect(dock.getState().groups.tags.activeTabId).toBe("tags");
    expect(dock.getState().layout.activeId).toBe("tags");
    expect(dock.focusTool("notes")).toBe(true);
    expect(dock.getState().layout.activeId).toBe("notes");
  });

  it("focusTool and single-instance openTool reveal a tab hidden behind a maximized window", () => {
    const dock = createDock({
      storageKey: "left",
      initial: stackLayout([
        { id: "notes", tool: "notes" },
        { id: "tags", tool: "tags" },
      ]),
    });
    dock.toggleMaximizeGroup("tags");
    expect(dock.getState().layout.maximizedId).toBe("tags");
    expect(dock.focusTool("notes")).toBe(true);
    expect(dock.getState().layout.maximizedId).toBeNull();
    expect(dock.getState().layout.activeId).toBe("notes");

    dock.toggleMaximizeGroup("tags");
    dock.openTool({ id: "notes" });
    expect(dock.getState().layout.maximizedId).toBeNull();
    expect(dock.getState().layout.activeId).toBe("notes");

    dock.toggleMaximizeGroup("tags");
    dock.openTool({ id: "fresh", multiple: true }, { groupId: "notes" });
    expect(dock.getState().layout.maximizedId).toBeNull();
  });

  it("returns false and changes nothing when the tool isn't there", () => {
    const dock = make();
    const before = dock.getState();
    expect(dock.focusTool("nope")).toBe(false);
    expect(dock.getState()).toBe(before);
  });
});

describe("recentGroups", () => {
  it("lists windows most recently active first, and drops closed ones", () => {
    const dock = make();
    const a = dock.openTool({ id: "chat", multiple: true });
    dock.openTool({ id: "chat", multiple: true });
    expect(dock.recentGroups()).toEqual(["main"]);
    dock.splitTab(a, "right");
    const [, right] = groupIds(dock.getState());
    expect(dock.recentGroups()).toEqual([right, "main"]);
    dock.activateGroup("main");
    expect(dock.recentGroups()).toEqual(["main", right]);
    dock.closeGroup("main");
    expect(dock.recentGroups()).toEqual([right]);
  });
});

describe("pinned tabs", () => {
  const primary = { id: "primary", tool: "main" };
  const pinnedDock = () =>
    createDock({
      storageKey: "dock-pinned",
      initial: {
        ...emptyDock("main"),
        groups: { main: { tabs: [primary], activeTabId: "primary" } },
      },
      pinned: [primary],
    });

  it("knows the pinned tools", () => {
    const dock = pinnedDock();
    expect(dock.isPinned("main")).toBe(true);
    expect(dock.isPinned("terminal")).toBe(false);
  });

  it("never closes a pinned tab", () => {
    const dock = pinnedDock();
    dock.closeTab("primary");
    expect(tabs(dock)).toEqual(["main"]);
  });

  it("closing its window closes only the other tabs", () => {
    const dock = pinnedDock();
    dock.openTool({ id: "terminal", multiple: true });
    dock.openTool({ id: "terminal", multiple: true });
    dock.closeGroup("main");
    expect(tabs(dock)).toEqual(["main"]);
    expect(dock.getState().groups.main.activeTabId).toBe("primary");
  });

  it("can still move and split", () => {
    const dock = pinnedDock();
    dock.openTool({ id: "terminal", multiple: true });
    dock.splitTab("primary", "right");
    expect(groupIds(dock.getState())).toHaveLength(2);
    expect(tabs(dock)).toEqual(["terminal"]);
  });

  it("puts a pinned tab back when a saved dock lacks it", () => {
    localStorage.setItem(
      "dock-pinned",
      JSON.stringify({
        ...emptyDock("main"),
        groups: { main: { tabs: [{ id: "t1", tool: "terminal" }], activeTabId: "t1" } },
      }),
    );
    const dock = pinnedDock();
    expect(tabs(dock)).toEqual(["main", "terminal"]);
    expect(dock.getState().groups.main.activeTabId).toBe("t1");
  });
});

it("knows which tabs were restored from saved state, not opened now", () => {
  const first = make();
  const saved = first.openTool({ id: "terminal", multiple: true });
  const again = make();
  expect(again.wasRestored(saved)).toBe(true);
  const fresh = again.openTool({ id: "terminal", multiple: true });
  expect(again.wasRestored(fresh)).toBe(false);
  // The app's own initial layout is not "restored".
  localStorage.clear();
  const initial = createDock({
    storageKey: "other",
    initial: stackLayout([{ id: "t1", tool: "terminal" }]),
  });
  expect(initial.wasRestored("t1")).toBe(false);
});

describe("knownTools", () => {
  const seed = () => {
    const first = make();
    const chat = first.openTool({ id: "chat", multiple: true });
    const old = first.openTool({ id: "retired", multiple: true });
    const split = first.openTool({ id: "gone", multiple: true });
    first.splitTab(split, "right");
    return { chat, old, split };
  };
  const open = (known: string[]) =>
    createDock({ storageKey: "dock", initial: emptyDock("main"), knownTools: known });
  const allTools = (dock: ReturnType<typeof make>) =>
    Object.values(dock.getState().groups).flatMap((g) => g.tabs.map((t) => t.tool));

  it("unknown tool tabs are closed; known ones kept", () => {
    const { chat } = seed();
    const dock = open(["chat"]);
    expect(allTools(dock)).toEqual(["chat"]);
    expect(dock.getState().groups.main.tabs.map((t) => t.id)).toEqual([chat]);
    expect(groupIds(dock.getState())).toEqual(["main"]);
  });

  it("saves the pruned dock so stale tabs leave storage", () => {
    seed();
    expect(localStorage.getItem("dock")).toMatch(/retired/);
    open(["chat"]);
    const stored = localStorage.getItem("dock") ?? "";
    expect(stored).not.toMatch(/retired|gone/);
    expect(stored).toMatch(/chat/);
  });

  it("does not write storage when nothing was pruned", () => {
    seed();
    const before = localStorage.getItem("dock");
    const set = vi.spyOn(Storage.prototype, "setItem");
    open(["chat", "retired", "gone"]);
    expect(set).not.toHaveBeenCalled();
    expect(localStorage.getItem("dock")).toBe(before);
  });

  it("keeps everything when knownTools is not given", () => {
    seed();
    expect(allTools(make())).toHaveLength(3);
  });

  it("a pruned restored tab is not reported as restored; kept ones are", () => {
    const { chat, old } = seed();
    const dock = open(["chat"]);
    expect(dock.wasRestored(chat)).toBe(true);
    expect(dock.wasRestored(old)).toBe(false);
  });

  it("pruneUnknownTools leaves a fully-unknown dock with one empty window", () => {
    seed();
    const dock = open([]);
    expect(allTools(dock)).toEqual([]);
    expect(groupIds(dock.getState())).toHaveLength(1);
  });
});

it("pruneUnknownTools returns the same state when nothing is unknown", () => {
  const state = stackLayout([{ id: "t1", tool: "chat" }]);
  expect(pruneUnknownTools(state, ["chat"])).toBe(state);
});
