import { act, renderHook } from "@testing-library/react";
import { singlePane } from "./model";
import { createPaneLayout, usePaneLayout } from "./pane-layout";

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

const make = () => createPaneLayout({ storageKey: "k", initial: singlePane("main") });
const saved = () => JSON.parse(localStorage.getItem("k") ?? "null");

it("starts from the initial layout", () => {
  expect(make().getState()).toEqual(singlePane("main"));
});

it("saves every operation and restores it", () => {
  const layout = make();
  layout.split("main", "row", "side");
  layout.setActive("main");
  expect(saved().activeId).toBe("main");
  expect(make().getState()).toEqual(layout.getState());
});

it("runs every operation through the model", () => {
  const layout = make();
  layout.split("main", "row", "b");
  layout.split("b", "column", "c");
  layout.move("c", "main", "left");
  layout.toggleMaximize("b");
  expect(layout.getState().maximizedId).toBe("b");
  layout.close("b");
  expect(layout.getState().maximizedId).toBeNull();
  const root = layout.getState().root;
  expect(root.type).toBe("split");
  if (root.type === "split") {
    layout.resize(root.id, 0, 0.1);
    expect(layout.getState().root).not.toBe(root);
  }
});

it("falls back to the initial layout when saved data is corrupt", () => {
  localStorage.setItem("k", "{broken");
  expect(make().getState()).toEqual(singlePane("main"));
  localStorage.setItem("k", JSON.stringify({ root: { type: "nope" } }));
  expect(make().getState()).toEqual(singlePane("main"));
});

it("keeps working in memory when storage is unavailable", () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("quota");
  });
  const layout = make();
  layout.split("main", "row", "b");
  expect(layout.getState().activeId).toBe("b");
});

it("does not notify when an operation changes nothing", () => {
  const layout = make();
  const listener = vi.fn();
  layout.subscribe(listener);
  layout.close("main");
  layout.setActive("main");
  expect(listener).not.toHaveBeenCalled();
});

it("usePaneLayout re-renders on change", () => {
  const layout = make();
  const { result } = renderHook(() => usePaneLayout(layout));
  act(() => layout.split("main", "row", "b"));
  expect(result.current.activeId).toBe("b");
});
