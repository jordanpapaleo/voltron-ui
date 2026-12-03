import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { singlePane } from "./model";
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
    setup();
    expect(within(pane("a")).getByText("Pane a")).toBeInTheDocument();
    expect(within(pane("a")).getByText("ctx a")).toBeInTheDocument();
    for (const name of ["Split right", "Split down", "Expand pane", "Close pane"]) {
      expect(action("a", name)).toBeInTheDocument();
    }
  });

  it("disables every action by default", () => {
    setup({ can: {} });
    for (const name of ["Split right", "Split down", "Expand pane", "Close pane"]) {
      expect(action("a", name)).toBeDisabled();
    }
  });

  it("disables close and expand while there is only one pane", () => {
    setup();
    expect(action("a", "Split right")).toBeEnabled();
    expect(action("a", "Close pane")).toBeDisabled();
    expect(action("a", "Expand pane")).toBeDisabled();
  });

  it("disables splitting when the app gives no onSplit", () => {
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
    expect(action("a", "Split right")).toBeDisabled();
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

  it("highlights the active pane only when there are several", async () => {
    setup();
    expect(pane("a")).toHaveAttribute("data-active", "false");
    await userEvent.click(action("a", "Split right"));
    expect(pane("p1")).toHaveAttribute("data-active", "true");
    expect(pane("a")).toHaveAttribute("data-active", "false");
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
