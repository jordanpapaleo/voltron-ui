import {
  activateTab,
  closeGroup,
  closeTab,
  type DockState,
  emptyDock,
  findTab,
  groupIds,
  mergeGroup,
  moveTab,
  openTab,
  setTabData,
  splitTab,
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
