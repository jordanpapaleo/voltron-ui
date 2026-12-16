import {
  activateTab,
  closeGroup,
  closeTab,
  contentSizedEdges,
  type DockState,
  emptyDock,
  ensureLocked,
  ensurePinned,
  findTab,
  groupIds,
  isGroupLocked,
  mergeGroup,
  moveGroup,
  moveTab,
  openTab,
  setTabData,
  splitTab,
  stackLayout,
  validateDock,
} from "./model";

const tab = (id: string, tool = "chat") => ({ id, tool });

/** g1 holds a, b, c (c active). */
function three(): DockState {
  let s = emptyDock("g1");
  s = openTab(s, tab("a"));
  s = openTab(s, tab("b", "terminal"));
  s = openTab(s, tab("c"));
  return s;
}

describe("emptyDock / openTab", () => {
  it("starts with one empty group", () => {
    const s = emptyDock("g1");
    expect(groupIds(s)).toEqual(["g1"]);
    expect(s.groups.g1).toEqual({ tabs: [], activeTabId: null });
  });

  it("opens tabs into the active group and activates them", () => {
    const s = three();
    expect(s.groups.g1.tabs.map((t) => t.id)).toEqual(["a", "b", "c"]);
    expect(s.groups.g1.activeTabId).toBe("c");
  });

  it("opens into a named group and makes it the active group", () => {
    let s = splitTab(three(), "c", "right", "g2");
    s = activateTab(s, "a");
    s = openTab(s, tab("d"), "g2");
    expect(s.groups.g2.tabs.map((t) => t.id)).toEqual(["c", "d"]);
    expect(s.layout.activeId).toBe("g2");
  });

  it("ignores a duplicate tab id or an unknown group", () => {
    const s = three();
    expect(openTab(s, tab("a"))).toBe(s);
    expect(openTab(s, tab("z"), "nope")).toBe(s);
  });

  it("finds tabs by predicate", () => {
    expect(findTab(three(), (t) => t.tool === "terminal")).toEqual({
      groupId: "g1",
      tab: { id: "b", tool: "terminal" },
    });
    expect(findTab(three(), (t) => t.tool === "nope")).toBeNull();
  });
});

describe("activateTab / closeTab", () => {
  it("activates a tab and its group", () => {
    let s = splitTab(three(), "c", "right", "g2");
    s = activateTab(s, "a");
    expect(s.groups.g1.activeTabId).toBe("a");
    expect(s.layout.activeId).toBe("g1");
    expect(activateTab(s, "nope")).toBe(s);
  });

  it("activateTab in a non-maximized group clears another group's maximize", () => {
    // g1: a, b (b active); g2: c, maximized.
    let s = splitTab(three(), "c", "right", "g2");
    s = activateTab(s, "b");
    s = { ...s, layout: { ...s.layout, activeId: "g2", maximizedId: "g2" } };
    const next = activateTab(s, "a");
    expect(next.layout.maximizedId).toBeNull();
    expect(next.layout.activeId).toBe("g1");
    expect(next.groups.g1.activeTabId).toBe("a");
  });

  it("activateTab clears another group's maximize even when the tab is already active", () => {
    let s = splitTab(three(), "c", "right", "g2");
    s = activateTab(s, "b"); // g1 active, b active in it
    s = { ...s, layout: { ...s.layout, maximizedId: "g2" } };
    const next = activateTab(s, "b");
    expect(next.layout.maximizedId).toBeNull();
  });

  it("activateTab keeps the maximize of its own group", () => {
    let s = splitTab(three(), "c", "right", "g2");
    s = { ...s, layout: { ...s.layout, maximizedId: "g2" } };
    expect(activateTab(s, "c").layout.maximizedId).toBe("g2");
  });

  it("openTab into a group other than the maximized one clears the maximize", () => {
    let s = splitTab(three(), "c", "right", "g2");
    s = { ...s, layout: { ...s.layout, maximizedId: "g2" } };
    const next = openTab(s, tab("d"), "g1");
    expect(next.layout.maximizedId).toBeNull();
    expect(next.layout.activeId).toBe("g1");
    expect(openTab(s, tab("e"), "g2").layout.maximizedId).toBe("g2");
  });

  it("closing the active tab activates its neighbour", () => {
    let s = closeTab(three(), "c");
    expect(s.groups.g1.activeTabId).toBe("b");
    s = activateTab(s, "a");
    s = closeTab(s, "a");
    expect(s.groups.g1.activeTabId).toBe("b");
  });

  it("closing an inactive tab keeps the active one", () => {
    expect(closeTab(three(), "a").groups.g1.activeTabId).toBe("c");
  });

  it("an emptied group closes, but the last group stays as an empty group", () => {
    let s = splitTab(three(), "c", "right", "g2");
    s = closeTab(s, "c");
    expect(groupIds(s)).toEqual(["g1"]);
    expect(s.groups.g2).toBeUndefined();
    s = closeTab(closeTab(closeTab(s, "a"), "b"), "zz");
    expect(groupIds(s)).toEqual(["g1"]);
    expect(s.groups.g1).toEqual({ tabs: [], activeTabId: null });
  });
});

describe("splitTab", () => {
  it("moves the tab into a new group on that side", () => {
    const s = splitTab(three(), "b", "right", "g2");
    expect(s.groups.g1.tabs.map((t) => t.id)).toEqual(["a", "c"]);
    expect(s.groups.g2).toEqual({ tabs: [{ id: "b", tool: "terminal" }], activeTabId: "b" });
    expect(s.layout.root).toMatchObject({
      direction: "row",
      children: [{ id: "g1" }, { id: "g2" }],
    });
    expect(s.layout.activeId).toBe("g2");
  });

  it("places left and top before the source group", () => {
    const s = splitTab(three(), "b", "top", "g2");
    expect(s.layout.root).toMatchObject({
      direction: "column",
      children: [{ id: "g2" }, { id: "g1" }],
    });
  });

  it("does nothing for a tab alone in its group, an unknown tab, or a used group id", () => {
    const one = openTab(emptyDock("g1"), tab("a"));
    expect(splitTab(one, "a", "right", "g2")).toBe(one);
    const s = three();
    expect(splitTab(s, "nope", "right", "g2")).toBe(s);
    expect(splitTab(s, "a", "right", "g1")).toBe(s);
  });
});

describe("moveTab", () => {
  it("moves a tab to another group at an index and activates it there", () => {
    let s = splitTab(three(), "c", "right", "g2");
    s = moveTab(s, "a", "g2", 0);
    expect(s.groups.g2.tabs.map((t) => t.id)).toEqual(["a", "c"]);
    expect(s.groups.g2.activeTabId).toBe("a");
    expect(s.groups.g1.tabs.map((t) => t.id)).toEqual(["b"]);
    expect(s.layout.activeId).toBe("g2");
  });

  it("closes the source group when it empties", () => {
    let s = splitTab(three(), "c", "right", "g2");
    s = moveTab(s, "c", "g1");
    expect(groupIds(s)).toEqual(["g1"]);
    expect(s.groups.g1.tabs.map((t) => t.id)).toEqual(["a", "b", "c"]);
  });

  it("reorders within a group", () => {
    const s = moveTab(three(), "c", "g1", 0);
    expect(s.groups.g1.tabs.map((t) => t.id)).toEqual(["c", "a", "b"]);
  });

  it("ignores unknown tabs and groups", () => {
    const s = three();
    expect(moveTab(s, "nope", "g1")).toBe(s);
    expect(moveTab(s, "a", "nope")).toBe(s);
  });
});

describe("closeGroup", () => {
  it("removes a group and its tabs", () => {
    let s = splitTab(three(), "c", "right", "g2");
    s = closeGroup(s, "g2");
    expect(groupIds(s)).toEqual(["g1"]);
    expect(findTab(s, (t) => t.id === "c")).toBeNull();
  });

  it("empties the last group instead of removing it", () => {
    const s = closeGroup(three(), "g1");
    expect(groupIds(s)).toEqual(["g1"]);
    expect(s.groups.g1.tabs).toEqual([]);
  });
});

describe("validateDock", () => {
  const fallback = emptyDock("main");

  it("keeps a valid dock", () => {
    const s = splitTab(three(), "c", "right", "g2");
    expect(validateDock(JSON.parse(JSON.stringify(s)), fallback)).toEqual(s);
  });

  it.each([
    ["not an object", 4],
    ["a layout pane without a group", { layout: emptyDock("x").layout, groups: {} }],
    [
      "a duplicate tab id",
      {
        layout: emptyDock("g1").layout,
        groups: { g1: { tabs: [tab("a"), tab("a")], activeTabId: "a" } },
      },
    ],
    [
      "a tab without a tool",
      { layout: emptyDock("g1").layout, groups: { g1: { tabs: [{ id: "a" }], activeTabId: "a" } } },
    ],
  ])("falls back when the saved dock has %s", (_case, raw) => {
    expect(validateDock(raw, fallback)).toBe(fallback);
  });

  it("repairs a dangling active tab and drops groups not in the layout", () => {
    const raw = {
      layout: emptyDock("g1").layout,
      groups: {
        g1: { tabs: [tab("a")], activeTabId: "gone" },
        stray: { tabs: [tab("b")], activeTabId: "b" },
      },
    };
    const s = validateDock(raw, fallback);
    expect(s.groups.g1.activeTabId).toBe("a");
    expect(s.groups.stray).toBeUndefined();
  });

  it("keeps app data on tabs", () => {
    const raw = {
      layout: emptyDock("g1").layout,
      groups: {
        g1: { tabs: [{ id: "n", tool: "note", data: { noteId: "01X" } }], activeTabId: "n" },
      },
    };
    expect(validateDock(raw, fallback).groups.g1.tabs[0].data).toEqual({ noteId: "01X" });
  });
});

describe("splitTab onto another group", () => {
  it("puts the tab in a new group beside the target group", () => {
    let s = splitTab(three(), "c", "right", "g2");
    s = splitTab(s, "a", "bottom", "g3", "g2");
    expect(s.groups.g1.tabs.map((t) => t.id)).toEqual(["b"]);
    expect(s.groups.g3.tabs.map((t) => t.id)).toEqual(["a"]);
    expect(s.layout.root).toMatchObject({
      direction: "row",
      children: [{ id: "g1" }, { direction: "column", children: [{ id: "g2" }, { id: "g3" }] }],
    });
  });

  it("closes the source group when its only tab leaves", () => {
    let s = splitTab(three(), "c", "right", "g2");
    s = splitTab(s, "c", "left", "g3", "g1");
    expect(s.groups.g2).toBeUndefined();
    expect(s.layout.root).toMatchObject({ children: [{ id: "g3" }, { id: "g1" }] });
  });
});

describe("mergeGroup", () => {
  it("moves every tab of a group into another and removes it, keeping its active tab active", () => {
    let s = splitTab(three(), "c", "right", "g2");
    s = openTab(s, { id: "d", tool: "chat" }, "g2");
    s = activateTab(s, "c");
    s = mergeGroup(s, "g2", "g1");
    expect(groupIds(s)).toEqual(["g1"]);
    expect(s.groups.g1.tabs.map((t) => t.id)).toEqual(["a", "b", "c", "d"]);
    expect(s.groups.g1.activeTabId).toBe("c");
    expect(s.layout.activeId).toBe("g1");
  });

  it("does nothing onto itself or with unknown groups", () => {
    const s = splitTab(three(), "c", "right", "g2");
    expect(mergeGroup(s, "g1", "g1")).toBe(s);
    expect(mergeGroup(s, "nope", "g1")).toBe(s);
    expect(mergeGroup(s, "g1", "nope")).toBe(s);
  });
});

describe("setTabData", () => {
  it("replaces a tab's app data", () => {
    const s = setTabData(three(), "b", { sessionId: "x" });
    expect(s.groups.g1.tabs[1]).toEqual({ id: "b", tool: "terminal", data: { sessionId: "x" } });
    expect(setTabData(s, "nope", 1)).toBe(s);
  });
});

describe("stackLayout", () => {
  it("stacks one window per tab top to bottom with the given ratios", () => {
    const s = stackLayout(
      [tab("header", "header"), tab("notes", "notes"), tab("tags", "tags")],
      [1, 6, 3],
    );
    expect(s.layout.root).toMatchObject({
      type: "split",
      direction: "column",
      children: [{ id: "header" }, { id: "notes" }, { id: "tags" }],
    });
    const sizes = (s.layout.root as { sizes: number[] }).sizes;
    expect(sizes[0]).toBeCloseTo(0.1);
    expect(sizes[1]).toBeCloseTo(0.6);
    expect(sizes[2]).toBeCloseTo(0.3);
    expect(s.groups.notes).toEqual({ tabs: [tab("notes", "notes")], activeTabId: "notes" });
    expect(s.layout.maximizedId).toBeNull();
    expect(validateDock(JSON.parse(JSON.stringify(s)), emptyDock("x"))).toEqual(s);
  });

  it("shares the height equally without ratios, or when they don't fit the tabs", () => {
    for (const ratios of [undefined, [1, 2], [1, 0, 1]]) {
      const s = stackLayout([tab("a"), tab("b"), tab("c")], ratios);
      for (const size of (s.layout.root as { sizes: number[] }).sizes) {
        expect(size).toBeCloseTo(1 / 3);
      }
    }
  });

  it("is a single window for one tab, and one empty window for none", () => {
    expect(stackLayout([tab("a")]).layout.root).toEqual({ type: "pane", id: "a" });
    const empty = stackLayout([]);
    expect(groupIds(empty)).toHaveLength(1);
    expect(Object.values(empty.groups)[0]).toEqual({ tabs: [], activeTabId: null });
  });
});

describe("locked windows", () => {
  const isLocked = (tool: string) => tool === "header";
  const header = tab("header", "header");
  /** header (locked), notes, tags stacked top to bottom. */
  const stack = () => stackLayout([header, tab("notes", "notes"), tab("tags", "tags")], [1, 6, 3]);

  it("knows which windows are locked", () => {
    expect(isGroupLocked(stack(), "header", isLocked)).toBe(true);
    expect(isGroupLocked(stack(), "notes", isLocked)).toBe(false);
    expect(isGroupLocked(stack(), "header")).toBe(false);
  });

  it("refuses to close a locked tab or window", () => {
    const s = stack();
    expect(closeTab(s, "header", isLocked)).toBe(s);
    expect(closeGroup(s, "header", isLocked)).toBe(s);
  });

  it("refuses to move a locked tab, or to move a tab into a locked window", () => {
    const s = stack();
    expect(moveTab(s, "header", "notes", 0, isLocked)).toBe(s);
    expect(moveTab(s, "notes", "header", undefined, isLocked)).toBe(s);
  });

  it("refuses to split a locked tab out, or to split beside a locked window", () => {
    let s = openTab(stack(), tab("more", "more"), "notes");
    s = openTab(s, tab("again", "again"), "notes");
    expect(splitTab(s, "header", "bottom", "g9", "notes", isLocked)).toBe(s);
    expect(splitTab(s, "more", "bottom", "g9", "header", isLocked)).toBe(s);
    expect(splitTab(s, "more", "bottom", "g9", undefined, isLocked)).not.toBe(s);
  });

  it("refuses to merge a locked window or merge into one", () => {
    const s = stack();
    expect(mergeGroup(s, "header", "notes", isLocked)).toBe(s);
    expect(mergeGroup(s, "notes", "header", isLocked)).toBe(s);
  });

  it("refuses to move a locked window or drop a window onto one", () => {
    const s = stack();
    expect(moveGroup(s, "header", "tags", "bottom", isLocked)).toBe(s);
    expect(moveGroup(s, "tags", "header", "top", isLocked)).toBe(s);
    expect(moveGroup(s, "tags", "header", "center", isLocked)).toBe(s);
    const moved = moveGroup(s, "tags", "notes", "top", isLocked);
    expect(groupIds(moved)).toEqual(["header", "tags", "notes"]);
    const merged = moveGroup(s, "tags", "notes", "center", isLocked);
    expect(merged.groups.notes.tabs.map((t) => t.id)).toEqual(["notes", "tags"]);
  });

  it("opens a tab aimed at a locked window in the first unlocked window", () => {
    const s = activateTab(stack(), "header");
    expect(s.layout.activeId).toBe("header");
    const opened = openTab(s, tab("x"), undefined, isLocked);
    expect(opened.groups.notes.tabs.map((t) => t.id)).toEqual(["notes", "x"]);
    expect(opened.groups.header.tabs).toEqual([header]);
    expect(opened.layout.activeId).toBe("notes");
    expect(openTab(s, tab("y"), "header", isLocked).groups.notes.tabs).toHaveLength(2);
  });

  it("opens a new window below when every window is locked", () => {
    const s = openTab(stackLayout([header]), tab("x"), undefined, isLocked);
    expect(s.layout.root).toMatchObject({ direction: "column", children: [{ id: "header" }, {}] });
    const [, added] = groupIds(s);
    expect(s.groups[added]).toEqual({ tabs: [tab("x")], activeTabId: "x" });
    expect(s.layout.activeId).toBe(added);
  });

  it("keeps the last unlocked window as an empty window, so + stays reachable", () => {
    let s = stackLayout([header, tab("notes", "notes")]);
    s = closeTab(s, "notes", isLocked);
    expect(groupIds(s)).toEqual(["header", "notes"]);
    expect(s.groups.notes).toEqual({ tabs: [], activeTabId: null });
    const closed = closeGroup(stackLayout([header, tab("notes", "notes")]), "notes", isLocked);
    expect(closed.groups.notes).toEqual({ tabs: [], activeTabId: null });
    // With another unlocked window, an emptied one closes as before.
    expect(groupIds(closeTab(stack(), "tags", isLocked))).toEqual(["header", "notes"]);
  });
});

describe("ensureLocked", () => {
  const header = tab("header", "header");

  it("puts a missing locked tab back at the top, in its own window", () => {
    const s = ensureLocked(stackLayout([tab("notes", "notes"), tab("tags", "tags")]), [header]);
    expect(groupIds(s)).toEqual(["header", "notes", "tags"]);
    expect(s.groups.header).toEqual({ tabs: [header], activeTabId: "header" });
    const sizes = (s.layout.root as { sizes: number[] }).sizes;
    expect(sizes[0]).toBeCloseTo(0.1);
    expect(sizes[1]).toBeCloseTo(0.45);
    expect(s.layout.root).toMatchObject({ direction: "column" });
  });

  it("stacks above a single window or a side-by-side layout", () => {
    const one = ensureLocked(three(), [header]);
    expect(one.layout.root).toMatchObject({
      direction: "column",
      children: [{ id: "header" }, { id: "g1" }],
    });
    const row = ensureLocked(splitTab(three(), "c", "right", "g2"), [header], 0.2);
    expect(row.layout.root).toMatchObject({
      direction: "column",
      children: [{ id: "header" }, { direction: "row" }],
      sizes: [0.2, 0.8],
    });
  });

  it("keeps the order of several locked tabs", () => {
    const s = ensureLocked(three(), [header, tab("brand", "brand")]);
    expect(groupIds(s)).toEqual(["header", "brand", "g1"]);
  });

  it("changes nothing when the locked tab is already alone in a window", () => {
    const s = stackLayout([header, tab("notes", "notes")]);
    expect(ensureLocked(s, [header])).toBe(s);
    // Matched by tool: a saved header tab with another id still counts.
    const other = stackLayout([tab("h2", "header"), tab("notes", "notes")]);
    expect(ensureLocked(other, [header])).toBe(other);
  });

  it("moves a locked tab that shares a window into its own window at the top", () => {
    const shared = openTab(three(), tab("h2", "header"), "g1");
    const s = ensureLocked(shared, [header]);
    expect(s.groups.g1.tabs.map((t) => t.id)).toEqual(["a", "b", "c"]);
    const [top] = groupIds(s);
    expect(s.groups[top].tabs).toEqual([tab("h2", "header")]);
  });

  it("uses a free window id when the tab's id is taken by a window", () => {
    const s = ensureLocked(emptyDock("header"), [header]);
    expect(groupIds(s)).toHaveLength(2);
    expect(new Set(groupIds(s)).size).toBe(2);
    expect(s.groups.header.tabs).toEqual([]);
  });
});

describe("contentSizedEdges", () => {
  const t = (id: string) => ({ id, tool: id });
  const locked = (tool: string) => tool === "header" || tool === "footer";

  it("peels locked windows off the top and bottom of the outer column", () => {
    const s = stackLayout([t("header"), t("notes"), t("tags"), t("footer")], [5, 6, 3, 5]);
    const { top, bottom, rest } = contentSizedEdges(s, locked);
    expect(top).toEqual(["header"]);
    expect(bottom).toEqual(["footer"]);
    // The rest share the height by their own ratios; the locked ratios are ignored.
    expect(rest).toMatchObject({ type: "split", id: "stack", direction: "column" });
    if (rest?.type !== "split") throw new Error("expected a split");
    expect(rest.children.map((c) => c.id)).toEqual(["notes", "tags"]);
    expect(rest.sizes[0]).toBeCloseTo(2 / 3);
    expect(rest.sizes[1]).toBeCloseTo(1 / 3);
  });

  it("leaves one remaining window as a single pane, and none as null", () => {
    expect(contentSizedEdges(stackLayout([t("header"), t("notes")]), locked).rest).toEqual({
      type: "pane",
      id: "notes",
    });
    expect(contentSizedEdges(stackLayout([t("header")]), locked)).toEqual({
      top: ["header"],
      bottom: [],
      rest: null,
    });
  });

  it("keeps everything in the ratio layout without locked edges", () => {
    const s = stackLayout([t("notes"), t("header"), t("tags")]);
    expect(contentSizedEdges(s, locked)).toEqual({ top: [], bottom: [], rest: s.layout.root });
    const plain = stackLayout([t("notes"), t("tags")]);
    expect(contentSizedEdges(plain, () => false).rest).toBe(plain.layout.root);
  });

  it("also applies after ensureLocked re-inserts a header", () => {
    const s = ensureLocked(stackLayout([t("notes"), t("tags")], [2, 1]), [t("header")]);
    const { top, rest } = contentSizedEdges(s, locked);
    expect(top).toEqual(["header"]);
    if (rest?.type !== "split") throw new Error("expected a split");
    expect(rest.sizes[0]).toBeCloseTo(2 / 3);
  });
});

describe("ensurePinned", () => {
  const primary = { id: "primary", tool: "main" };

  it("puts a missing pinned tab first in the active window, keeping the active tab", () => {
    const s = ensurePinned(three(), [primary]);
    expect(s.groups.g1.tabs.map((t) => t.id)).toEqual(["primary", "a", "b", "c"]);
    expect(s.groups.g1.activeTabId).toBe("c");
  });

  it("makes it active in an empty window", () => {
    const s = ensurePinned(emptyDock("g1"), [primary]);
    expect(s.groups.g1).toEqual({ tabs: [primary], activeTabId: "primary" });
  });

  it("matches by tool, so a saved tab with another id counts, and leaves state unchanged", () => {
    const s = openTab(three(), { id: "old", tool: "main" });
    expect(ensurePinned(s, [primary])).toBe(s);
  });
});
