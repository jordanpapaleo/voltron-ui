import {
  closePane,
  computeRects,
  type LayoutNode,
  MIN_FRACTION,
  movePane,
  paneIds,
  resizeSplit,
  setActive,
  singlePane,
  splitPane,
  toggleMaximize,
  validatePaneLayout,
} from "./model";

/** Shape without split ids, for readable assertions. */
function shape(node: LayoutNode): unknown {
  return node.type === "pane"
    ? node.id
    : { [node.direction]: node.children.map(shape), sizes: node.sizes };
}

describe("singlePane / paneIds", () => {
  it("starts with one active pane", () => {
    expect(singlePane("main")).toEqual({
      root: { type: "pane", id: "main" },
      activeId: "main",
      maximizedId: null,
    });
  });

  it("lists pane ids in reading order", () => {
    const s = splitPane(splitPane(singlePane("a"), "a", "row", "b"), "a", "column", "c");
    expect(paneIds(s)).toEqual(["a", "c", "b"]);
  });
});

describe("splitPane", () => {
  it("splits a lone pane 50/50 and activates the new pane", () => {
    const s = splitPane(singlePane("a"), "a", "row", "b");
    expect(shape(s.root)).toEqual({ row: ["a", "b"], sizes: [0.5, 0.5] });
    expect(s.activeId).toBe("b");
  });

  it("can place the new pane before the target", () => {
    const s = splitPane(singlePane("a"), "a", "column", "b", "before");
    expect(shape(s.root)).toEqual({ column: ["b", "a"], sizes: [0.5, 0.5] });
  });

  it("inserts beside the target when the parent runs the same way, halving its share", () => {
    const s = splitPane(splitPane(singlePane("a"), "a", "row", "b"), "b", "row", "c");
    expect(shape(s.root)).toEqual({ row: ["a", "b", "c"], sizes: [0.5, 0.25, 0.25] });
  });

  it("nests a split when the direction differs", () => {
    const s = splitPane(splitPane(singlePane("a"), "a", "row", "b"), "b", "column", "c");
    expect(shape(s.root)).toEqual({
      row: ["a", { column: ["b", "c"], sizes: [0.5, 0.5] }],
      sizes: [0.5, 0.5],
    });
  });

  it("ignores an unknown target or an id already in use", () => {
    const s = singlePane("a");
    expect(splitPane(s, "zz", "row", "b")).toBe(s);
    expect(splitPane(s, "a", "row", "a")).toBe(s);
  });
});

describe("closePane", () => {
  it("never closes the last pane", () => {
    const s = singlePane("a");
    expect(closePane(s, "a")).toBe(s);
  });

  it("gives the space to the sibling and collapses the split", () => {
    const s = closePane(splitPane(singlePane("a"), "a", "row", "b"), "b");
    expect(s.root).toEqual({ type: "pane", id: "a" });
    expect(s.activeId).toBe("a");
  });

  it("shares a closed pane's space among the rest of a wider split", () => {
    let s = splitPane(splitPane(singlePane("a"), "a", "row", "b"), "b", "row", "c");
    s = closePane(s, "a");
    expect(shape(s.root)).toEqual({ row: ["b", "c"], sizes: [0.5, 0.5] });
  });

  it("merges a same-direction child into its parent after a close", () => {
    // row[a, column[b, row[c, d]]] → close b → row[a, c, d]
    let s = splitPane(singlePane("a"), "a", "row", "b");
    s = splitPane(s, "b", "column", "c");
    s = splitPane(s, "c", "row", "d");
    s = closePane(s, "b");
    expect(shape(s.root)).toEqual({ row: ["a", "c", "d"], sizes: [0.5, 0.25, 0.25] });
  });

  it("moves focus to a remaining pane and clears maximize when the maximized pane closes", () => {
    let s = splitPane(singlePane("a"), "a", "row", "b");
    s = toggleMaximize(s, "b");
    s = closePane(s, "b");
    expect(s.activeId).toBe("a");
    expect(s.maximizedId).toBeNull();
  });

  it("keeps the active pane when another pane closes", () => {
    let s = splitPane(splitPane(singlePane("a"), "a", "row", "b"), "b", "row", "c");
    s = setActive(s, "a");
    expect(closePane(s, "c").activeId).toBe("a");
  });
});

describe("movePane", () => {
  const three = () => splitPane(splitPane(singlePane("a"), "a", "row", "b"), "b", "row", "c");

  it("swaps two panes on a center drop", () => {
    const s = movePane(three(), "a", "c", "center");
    expect(shape(s.root)).toEqual({ row: ["c", "b", "a"], sizes: [0.5, 0.25, 0.25] });
  });

  it("moves a pane beside another on an edge drop", () => {
    const s = movePane(three(), "a", "c", "bottom");
    expect(shape(s.root)).toEqual({
      row: ["b", { column: ["c", "a"], sizes: [0.5, 0.5] }],
      sizes: [0.5, 0.5],
    });
  });

  it("places before the target on a left or top drop", () => {
    const s = movePane(three(), "c", "a", "left");
    const root = s.root as { children: LayoutNode[]; sizes: number[] };
    expect(root.children.map(shape)).toEqual(["c", "a", "b"]);
    for (const size of root.sizes) expect(size).toBeCloseTo(1 / 3);
  });

  it("activates the moved pane and ignores moves onto itself or unknown panes", () => {
    const s = three();
    expect(movePane(s, "a", "c", "right").activeId).toBe("a");
    expect(movePane(s, "a", "a", "left")).toBe(s);
    expect(movePane(s, "a", "zz", "left")).toBe(s);
  });
});

describe("resizeSplit", () => {
  const two = () => splitPane(singlePane("a"), "a", "row", "b");

  it("moves the boundary between neighbours", () => {
    const s = two();
    const id = (s.root as { id: string }).id;
    const sizes = (resizeSplit(s, id, 0, 0.2).root as { sizes: number[] }).sizes;
    expect(sizes[0]).toBeCloseTo(0.7);
    expect(sizes[1]).toBeCloseTo(0.3);
  });

  it("never shrinks a pane below the minimum", () => {
    const s = two();
    const id = (s.root as { id: string }).id;
    const sizes = (resizeSplit(s, id, 0, 0.9).root as { sizes: number[] }).sizes;
    expect(sizes[1]).toBeCloseTo(MIN_FRACTION);
    expect(sizes[0] + sizes[1]).toBeCloseTo(1);
  });

  /** Split the newest pane in a row 5 times: the last two get 1/32 each. */
  function deep() {
    let st = singlePane("p0");
    for (let i = 1; i <= 5; i++) st = splitPane(st, `p${i - 1}`, "row", `p${i}`);
    return st;
  }
  const allSizes = (node: LayoutNode): number[] =>
    node.type === "pane" ? [] : [...node.sizes, ...node.children.flatMap(allSizes)];

  it("split 5 times then resize keeps every fraction > 0 and the pair sum constant", () => {
    const st = deep();
    const root = st.root as { id: string; sizes: number[] };
    const last = root.sizes.length - 2;
    const pair = root.sizes[last] + root.sizes[last + 1];
    expect(pair).toBeLessThan(2 * MIN_FRACTION);
    for (const delta of [0.05, -0.05, 1, -1]) {
      const next = resizeSplit(st, root.id, last, delta);
      const sizes = (next.root as { sizes: number[] }).sizes;
      for (const size of allSizes(next.root)) expect(size).toBeGreaterThan(0);
      expect(sizes[last] + sizes[last + 1]).toBeCloseTo(pair);
    }
  });

  it("layout from a repeated split → resize → reload validates", () => {
    let st = deep();
    const root = st.root as { id: string; sizes: number[] };
    const last = root.sizes.length - 2;
    st = resizeSplit(st, root.id, last, 0.07);
    st = resizeSplit(st, root.id, last, -0.2);
    const reloaded = validatePaneLayout(JSON.parse(JSON.stringify(st)), singlePane("fallback"));
    expect(reloaded).toEqual(st);
  });

  it("ignores unknown splits and out-of-range boundaries", () => {
    const s = two();
    expect(resizeSplit(s, "nope", 0, 0.1)).toBe(s);
    expect(resizeSplit(s, (s.root as { id: string }).id, 1, 0.1)).toBe(s);
  });
});

describe("setActive / toggleMaximize", () => {
  it("activates known panes only", () => {
    const s = splitPane(singlePane("a"), "a", "row", "b");
    expect(setActive(s, "a").activeId).toBe("a");
    expect(setActive(s, "zz")).toBe(s);
  });

  it("maximizes and restores, activating the pane", () => {
    let s = splitPane(singlePane("a"), "a", "row", "b");
    s = toggleMaximize(s, "a");
    expect(s).toMatchObject({ maximizedId: "a", activeId: "a" });
    expect(toggleMaximize(s, "a").maximizedId).toBeNull();
  });
});

describe("computeRects", () => {
  it("places panes and dividers as fractions of the workspace", () => {
    let s = splitPane(singlePane("a"), "a", "row", "b");
    s = splitPane(s, "b", "column", "c");
    const { panes, dividers } = computeRects(s.root);
    expect(panes).toEqual([
      { id: "a", rect: { x: 0, y: 0, width: 0.5, height: 1 } },
      { id: "b", rect: { x: 0.5, y: 0, width: 0.5, height: 0.5 } },
      { id: "c", rect: { x: 0.5, y: 0.5, width: 0.5, height: 0.5 } },
    ]);
    expect(dividers.map((d) => ({ direction: d.direction, index: d.index }))).toEqual([
      { direction: "row", index: 0 },
      { direction: "column", index: 0 },
    ]);
    expect(dividers[0].rect).toEqual({ x: 0.5, y: 0, width: 0, height: 1 });
    expect(dividers[1].rect).toEqual({ x: 0.5, y: 0.5, width: 0.5, height: 0 });
  });
});

describe("validatePaneLayout", () => {
  const fallback = singlePane("main");

  it("keeps a valid saved layout", () => {
    const s = splitPane(singlePane("main"), "main", "row", "b");
    expect(validatePaneLayout(JSON.parse(JSON.stringify(s)), fallback)).toEqual(s);
  });

  it.each([
    ["not an object", "x"],
    ["unknown node type", { root: { type: "tab", id: "a" }, activeId: "a", maximizedId: null }],
    [
      "duplicate pane ids",
      {
        root: {
          type: "split",
          id: "s",
          direction: "row",
          children: [
            { type: "pane", id: "a" },
            { type: "pane", id: "a" },
          ],
          sizes: [0.5, 0.5],
        },
        activeId: "a",
        maximizedId: null,
      },
    ],
    [
      "a split with one child",
      {
        root: {
          type: "split",
          id: "s",
          direction: "row",
          children: [{ type: "pane", id: "a" }],
          sizes: [1],
        },
        activeId: "a",
        maximizedId: null,
      },
    ],
  ])("falls back when the saved layout has %s", (_case, raw) => {
    expect(validatePaneLayout(raw, fallback)).toBe(fallback);
  });

  it("repairs sizes, a missing active pane and a stale maximize", () => {
    const raw = {
      root: {
        type: "split",
        id: "s",
        direction: "row",
        children: [
          { type: "pane", id: "a" },
          { type: "pane", id: "b" },
        ],
        sizes: [3, 1],
      },
      activeId: "gone",
      maximizedId: "gone",
    };
    const s = validatePaneLayout(raw, fallback);
    expect((s.root as { sizes: number[] }).sizes).toEqual([0.75, 0.25]);
    expect(s.activeId).toBe("a");
    expect(s.maximizedId).toBeNull();
  });
});
