import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { singlePane, splitPane } from "./model";
import { Pane } from "./Pane";
import { PaneWorkspace } from "./PaneWorkspace";
import { createPaneLayout } from "./pane-layout";
import { dropEdge } from "./use-pane-drag";

describe("dropEdge", () => {
  const box = { left: 0, top: 0, width: 100, height: 100 };
  it.each([
    [50, 50, "center"],
    [5, 50, "left"],
    [95, 50, "right"],
    [50, 5, "top"],
    [50, 95, "bottom"],
    [10, 20, "left"],
    [30, 30, "center"],
    [70, 72, "center"],
  ])("(%i, %i) is %s", (x, y, edge) => {
    expect(dropEdge(box, x, y)).toBe(edge);
  });
});

describe("dragging a pane by its header", () => {
  function setup() {
    localStorage.clear();
    const layout = createPaneLayout({
      storageKey: "drag",
      initial: splitPane(splitPane(singlePane("a"), "a", "row", "b"), "b", "row", "c"),
    });
    render(
      <PaneWorkspace layout={layout}>
        {(id) => (
          <Pane title={`Pane ${id}`} can={{ move: true, close: true }}>
            body {id}
          </Pane>
        )}
      </PaneWorkspace>,
    );
    const wrapper = (id: string) =>
      screen.getByRole("region", { name: `Pane ${id}` }).closest("[data-vt-pane]") as HTMLElement;
    // Pane c occupies x 0–100, y 0–100 on screen.
    wrapper("c").getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100 }) as DOMRect;
    document.elementFromPoint = vi.fn(() => wrapper("c"));
    const header = within(screen.getByRole("region", { name: "Pane a" })).getByText("Pane a")
      .parentElement as HTMLElement;
    return { layout, header, wrapper };
  }

  async function drop(x: number, y: number) {
    await act(async () => {
      fireEvent.pointerUp(window, { clientX: x, clientY: y });
      await Promise.resolve();
    });
  }

  it("moves the pane beside the one it is dropped on, showing the zone while dragging", async () => {
    const { layout, header, wrapper } = setup();
    fireEvent.pointerDown(header, { button: 0, clientX: 300, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 50, clientY: 95 });
    expect(wrapper("c").querySelector(".vt-pane-drop-bottom")).toBeInTheDocument();
    await drop(50, 95);
    expect(wrapper("c").querySelector(".vt-pane-drop")).not.toBeInTheDocument();
    const root = layout.getState().root as {
      children: { type: string; children?: { id: string }[] }[];
    };
    expect(root.children[1].children?.map((c) => c.id)).toEqual(["c", "a"]);
  });

  it("swaps on a center drop", async () => {
    const { layout, header } = setup();
    fireEvent.pointerDown(header, { button: 0, clientX: 300, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 50, clientY: 50 });
    await drop(50, 50);
    expect(layout.getState().root).toMatchObject({
      children: [{ id: "c" }, { id: "b" }, { id: "a" }],
    });
  });

  it("does nothing for a tiny movement, a drop outside panes, or Escape", async () => {
    const { layout, header, wrapper } = setup();
    // Pressing the header activates the pane; the layout itself must not change.
    const before = layout.getState().root;
    fireEvent.pointerDown(header, { button: 0, clientX: 300, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 302, clientY: 11 });
    await drop(302, 11);
    expect(layout.getState().root).toBe(before);

    fireEvent.pointerDown(header, { button: 0, clientX: 300, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 50, clientY: 50 });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(wrapper("c").querySelector(".vt-pane-drop")).not.toBeInTheDocument();
    await drop(50, 50);
    expect(layout.getState().root).toBe(before);

    document.elementFromPoint = vi.fn(() => null);
    fireEvent.pointerDown(header, { button: 0, clientX: 300, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 900, clientY: 900 });
    await drop(900, 900);
    expect(layout.getState().root).toBe(before);
  });

  it("does not start a drag from a header button", () => {
    const { header, wrapper } = setup();
    const button = within(header.parentElement as HTMLElement).getByRole("button", {
      name: "Close pane",
    });
    fireEvent.pointerDown(button, { button: 0, clientX: 300, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 50, clientY: 50 });
    expect(wrapper("c").querySelector(".vt-pane-drop")).not.toBeInTheDocument();
  });
});
