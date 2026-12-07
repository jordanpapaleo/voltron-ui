import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { singlePane, splitPane } from "./model";
import { Pane, type PaneCapabilities } from "./Pane";
import { PaneWorkspace } from "./PaneWorkspace";
import { createPaneLayout, type PaneLayout } from "./pane-layout";

const all: PaneCapabilities = { split: true, close: true, maximize: true, move: true };

function setup(
  options: {
    can?: PaneCapabilities;
    onSplit?: (id: string) => string | null;
    layout?: PaneLayout;
    content?: (id: string) => ReactNode;
  } = {},
) {
  const layout =
    options.layout ?? createPaneLayout({ storageKey: "panes", initial: singlePane("a") });
  let next = 0;
  const onSplit = options.onSplit ?? (() => `p${++next}`);
  const view = render(
    <PaneWorkspace layout={layout} onSplit={onSplit}>
      {(id) => (
        <Pane title={`Pane ${id}`} context={`ctx ${id}`} can={options.can ?? all}>
          {options.content ? options.content(id) : <textarea aria-label={`Editor ${id}`} />}
        </Pane>
      )}
    </PaneWorkspace>,
  );
  return { ...view, layout };
}

const pane = (id: string) => screen.getByRole("region", { name: `Pane ${id}` });
const action = (id: string, name: string) => within(pane(id)).getByRole("button", { name });

beforeEach(() => localStorage.clear());

describe("Pane frame and header", () => {
  it("shows the title, context and the four actions", () => {
    const layout = createPaneLayout({
      storageKey: "panes",
      initial: splitPane(singlePane("a"), "a", "row", "b"),
    });
    setup({ layout });
    expect(within(pane("a")).getByText("Pane a")).toBeInTheDocument();
    expect(within(pane("a")).getByText("ctx a")).toBeInTheDocument();
    for (const name of ["Split right", "Split down", "Expand pane", "Close pane"]) {
      expect(action("a", name)).toBeInTheDocument();
    }
  });

  it("hides every action by default instead of disabling it", () => {
    setup({ can: {} });
    for (const name of ["Split right", "Split down", "Expand pane", "Close pane"]) {
      expect(within(pane("a")).queryByRole("button", { name })).not.toBeInTheDocument();
    }
  });

  it("hides close and expand while there is only one pane", () => {
    setup();
    expect(action("a", "Split right")).toBeEnabled();
    expect(within(pane("a")).queryByRole("button", { name: "Close pane" })).toBeNull();
    expect(within(pane("a")).queryByRole("button", { name: "Expand pane" })).toBeNull();
  });

  it("hides splitting when the app gives no onSplit", () => {
    const layout = createPaneLayout({ storageKey: "x", initial: singlePane("a") });
    render(
      <PaneWorkspace layout={layout}>
        {(id) => (
          <Pane title={`Pane ${id}`} can={all}>
            body
          </Pane>
        )}
      </PaneWorkspace>,
    );
    expect(within(pane("a")).queryByRole("button", { name: "Split right" })).toBeNull();
  });

  it('controls="none" shows the title and no control buttons', () => {
    const layout = createPaneLayout({ storageKey: "x", initial: singlePane("a") });
    render(
      <PaneWorkspace layout={layout} onSplit={() => "b"} controls="none">
        {(id) => (
          <Pane title={`Pane ${id}`} can={all}>
            body
          </Pane>
        )}
      </PaneWorkspace>,
    );
    expect(within(pane("a")).getByText("Pane a")).toBeInTheDocument();
    expect(within(pane("a")).queryAllByRole("button")).toHaveLength(0);
  });

  it("controls config hides only the named controls", () => {
    const layout = createPaneLayout({ storageKey: "x", initial: singlePane("a") });
    render(
      <PaneWorkspace layout={layout} onSplit={() => "b"} controls={{ split: false }}>
        {(id) => (
          <Pane title={`Pane ${id}`} can={all}>
            body
          </Pane>
        )}
      </PaneWorkspace>,
    );
    expect(within(pane("a")).queryByRole("button", { name: "Split right" })).toBeNull();
    expect(within(pane("a")).queryByRole("button", { name: "Split down" })).toBeNull();
  });

  it("renders extra header actions from the app", () => {
    const layout = createPaneLayout({ storageKey: "x", initial: singlePane("a") });
    render(
      <PaneWorkspace layout={layout}>
        {() => (
          <Pane title="Pane a" actions={<button type="button">Refresh</button>}>
            body
          </Pane>
        )}
      </PaneWorkspace>,
    );
    expect(action("a", "Refresh")).toBeInTheDocument();
  });
});

describe("operations", () => {
  it("splits right and down, asking the app for the new pane", async () => {
    const onSplit = vi.fn(() => "b");
    const { layout } = setup({ onSplit });
    await userEvent.click(action("a", "Split right"));
    expect(onSplit).toHaveBeenCalledWith("a", "row");
    expect(pane("b")).toBeInTheDocument();
    expect(layout.getState().activeId).toBe("b");
  });

  it("does nothing when the app declines the split", async () => {
    const { layout } = setup({ onSplit: () => null });
    await userEvent.click(action("a", "Split down"));
    expect(layout.getState().root).toEqual({ type: "pane", id: "a" });
  });

  it("closes a pane", async () => {
    setup();
    await userEvent.click(action("a", "Split right"));
    await userEvent.click(action("p1", "Close pane"));
    expect(screen.queryByRole("region", { name: "Pane p1" })).not.toBeInTheDocument();
  });

  it("keeps pane content mounted when another pane splits beside it", async () => {
    setup();
    const editor = screen.getByRole("textbox", { name: "Editor a" });
    await userEvent.type(editor, "draft");
    await userEvent.click(action("a", "Split down"));
    await userEvent.click(action("a", "Split right"));
    expect(screen.getByRole("textbox", { name: "Editor a" })).toBe(editor);
    expect(editor).toHaveValue("draft");
  });

  it("keeps content mounted when panes swap places", async () => {
    const { layout } = setup();
    await userEvent.click(action("a", "Split right"));
    const editor = screen.getByRole("textbox", { name: "Editor a" });
    act(() => layout.move("a", "p1", "center"));
    expect(screen.getByRole("textbox", { name: "Editor a" })).toBe(editor);
  });

  it("expands a pane over the others and collapses it back, keeping them mounted", async () => {
    setup();
    await userEvent.click(action("a", "Split right"));
    const other = screen.getByRole("textbox", { name: "Editor p1" });
    await userEvent.click(action("a", "Expand pane"));
    const hidden = screen.getByRole("region", { name: "Pane p1", hidden: true });
    expect(hidden.closest("[data-vt-pane]")).not.toBeVisible();
    expect(screen.queryByRole("separator", { name: "Resize panes" })).not.toBeInTheDocument();
    await userEvent.click(action("a", "Collapse pane"));
    expect(screen.getByRole("textbox", { name: "Editor p1" })).toBe(other);
    expect(pane("p1").closest("[data-vt-pane]")).toBeVisible();
  });

  it("activates a pane when it is clicked or focused", async () => {
    const { layout } = setup();
    await userEvent.click(action("a", "Split right"));
    expect(layout.getState().activeId).toBe("p1");
    fireEvent.pointerDown(screen.getByRole("textbox", { name: "Editor a" }));
    expect(layout.getState().activeId).toBe("a");
    fireEvent.focus(screen.getByRole("textbox", { name: "Editor p1" }));
    expect(layout.getState().activeId).toBe("p1");
  });

  it("does not highlight the active pane", async () => {
    setup();
    await userEvent.click(action("a", "Split right"));
    expect(pane("p1")).not.toHaveAttribute("data-active");
    expect(pane("a")).not.toHaveAttribute("data-active");
  });
});

describe("layout", () => {
  it("positions panes from the tree", async () => {
    setup();
    await userEvent.click(action("a", "Split right"));
    const wrapper = pane("a").closest("[data-vt-pane]") as HTMLElement;
    expect(wrapper.style.left).toBe("0%");
    expect(wrapper.style.width).toBe("50%");
    expect((pane("p1").closest("[data-vt-pane]") as HTMLElement).style.left).toBe("50%");
  });

  it("resizes panes from the divider with the keyboard", async () => {
    const { layout } = setup();
    await userEvent.click(action("a", "Split right"));
    const divider = screen.getByRole("separator", { name: "Resize panes" });
    expect(divider).toHaveAttribute("aria-orientation", "vertical");
    divider.focus();
    await userEvent.keyboard("{ArrowRight}");
    const root = layout.getState().root as { sizes: number[] };
    expect(root.sizes[0]).toBeCloseTo(0.52);
  });

  it("resizes panes by dragging the divider", async () => {
    const { layout, container } = setup();
    await userEvent.click(action("a", "Split right"));
    const workspace = container.querySelector("[data-vt-workspace]") as HTMLElement;
    workspace.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 1000, height: 500, right: 1000, bottom: 500 }) as DOMRect;
    const divider = screen.getByRole("separator", { name: "Resize panes" });
    divider.setPointerCapture = vi.fn();
    divider.releasePointerCapture = vi.fn();
    fireEvent.pointerDown(divider, { button: 0, clientX: 500, clientY: 10, pointerId: 1 });
    fireEvent.pointerMove(divider, { clientX: 600, clientY: 10, pointerId: 1 });
    fireEvent.pointerUp(divider, { clientX: 600, clientY: 10, pointerId: 1 });
    const root = layout.getState().root as { sizes: number[] };
    expect(root.sizes[0]).toBeCloseTo(0.6);
  });
});

describe("divider drag previews and commits once", () => {
  beforeAll(() => {
    const proto = Element.prototype as unknown as Record<string, unknown>;
    proto.setPointerCapture ??= () => {};
    proto.releasePointerCapture ??= () => {};
  });
  afterEach(() => vi.restoreAllMocks());

  function two() {
    const layout = createPaneLayout({
      storageKey: "panes",
      initial: splitPane(singlePane("a"), "a", "row", "b"),
    });
    const view = setup({ layout });
    const workspace = view.container.querySelector("[data-vt-workspace]") as HTMLElement;
    workspace.getBoundingClientRect = () =>
      ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        width: 1000,
        height: 500,
        right: 1000,
        bottom: 500,
      }) as DOMRect;
    return { ...view, separator: screen.getByRole("separator", { name: "Resize panes" }) };
  }
  const sizes = (layout: PaneLayout) => (layout.getState().root as { sizes: number[] }).sizes;

  it("drag writes localStorage once, and previews the panes meanwhile", () => {
    const { layout, separator } = two();
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const paneA = document.querySelector('[data-vt-pane="a"]') as HTMLElement;
    fireEvent.pointerDown(separator, { button: 0, pointerId: 1, clientX: 500, clientY: 0 });
    for (const x of [520, 560, 600]) {
      fireEvent.pointerMove(separator, { pointerId: 1, clientX: x, clientY: 0 });
    }
    expect(Number.parseFloat(paneA.style.width)).toBeCloseTo(60);
    expect(sizes(layout)[0]).toBeCloseTo(0.5);
    fireEvent.pointerUp(separator, { pointerId: 1, clientX: 600, clientY: 0 });
    expect(setItem.mock.calls.filter(([key]) => key === "panes")).toHaveLength(1);
    expect(sizes(layout)[0]).toBeCloseTo(0.6);
  });

  it("cancel reverts", () => {
    const { layout, separator } = two();
    const paneA = document.querySelector('[data-vt-pane="a"]') as HTMLElement;
    fireEvent.pointerDown(separator, { button: 0, pointerId: 1, clientX: 500, clientY: 0 });
    fireEvent.pointerMove(separator, { pointerId: 1, clientX: 700, clientY: 0 });
    fireEvent.pointerCancel(separator, { pointerId: 1 });
    expect(Number.parseFloat(paneA.style.width)).toBeCloseTo(50);
    expect(sizes(layout)[0]).toBeCloseTo(0.5);
  });

  it("unmount mid-drag restores body cursor and userSelect", () => {
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    const { unmount, separator } = two();
    fireEvent.pointerDown(separator, { button: 0, pointerId: 1, clientX: 500, clientY: 0 });
    expect(document.body.style.cursor).toBe("col-resize");
    unmount();
    expect(document.body.style.cursor).toBe("");
    expect(document.body.style.userSelect).toBe("");
  });
});
