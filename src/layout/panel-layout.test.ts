import { act, renderHook } from "@testing-library/react";
import { createPanelLayout, usePanelLayout } from "./panel-layout";

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

const both = () => createPanelLayout({ storageKey: "k", left: {}, right: {} });
const saved = () => JSON.parse(localStorage.getItem("k") ?? "null");

it("starts open at the default widths for each configured side", () => {
  expect(both().getState()).toEqual({
    left: { open: true, width: 264 },
    right: { open: true, width: 500 },
  });
});

it("only has the sides that were configured", () => {
  const layout = createPanelLayout({ storageKey: "k", left: {} });
  expect(layout.getState().right).toBeUndefined();
});

it("honours per-side bounds and initial open state", () => {
  const layout = createPanelLayout({
    storageKey: "k",
    right: { bounds: { initial: 400 }, open: false },
  });
  expect(layout.getState().right).toEqual({ open: false, width: 400 });
  expect(layout.bounds("right")).toEqual({ min: 360, max: Number.POSITIVE_INFINITY, initial: 400 });
});

it("clamps resizes to the side's bounds and saves them", () => {
  const layout = createPanelLayout({ storageKey: "k", left: { bounds: { max: 420 } } });
  layout.resize("left", 9999);
  expect(layout.getState().left?.width).toBe(420);
  expect(saved()).toEqual({ left: { open: true, width: 420 } });
});

it("toggles and saves; setOpen is idempotent", () => {
  const layout = both();
  layout.toggle("left");
  expect(layout.getState().left?.open).toBe(false);
  expect(saved().left.open).toBe(false);
  layout.setOpen("left", true);
  const state = layout.getState();
  layout.setOpen("left", true);
  expect(layout.getState()).toBe(state);
});

it.each([
  ["not JSON", "{not json", 264],
  ["wrong types", JSON.stringify({ left: { open: "yes", width: "wide" } }), 264],
  ["out of bounds", JSON.stringify({ left: { width: 50 } }), 200],
])("falls back to defaults when saved state is %s", (_case, raw, width) => {
  localStorage.setItem("k", raw);
  const layout = createPanelLayout({ storageKey: "k", left: {} });
  expect(layout.getState().left).toEqual({ open: true, width });
});

it("restores saved state", () => {
  localStorage.setItem("k", JSON.stringify({ left: { open: false, width: 300 } }));
  expect(createPanelLayout({ storageKey: "k", left: {} }).getState().left).toEqual({
    open: false,
    width: 300,
  });
});

it("migrates the app's old format only when nothing is saved yet", () => {
  const migrate = vi.fn(() => ({ left: { open: false, width: 9999 } }));
  const left = { bounds: { max: 420 } };
  expect(createPanelLayout({ storageKey: "k", left, migrate }).getState().left).toEqual({
    open: false,
    width: 420,
  });
  localStorage.setItem("k", JSON.stringify({ left: { open: true, width: 300 } }));
  migrate.mockClear();
  createPanelLayout({ storageKey: "k", left: {}, migrate });
  expect(migrate).not.toHaveBeenCalled();
});

it("keeps working in memory when storage is unavailable", () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("quota");
  });
  const layout = both();
  layout.toggle("left");
  expect(layout.getState().left?.open).toBe(false);
});

it("notifies subscribers until they unsubscribe", () => {
  const layout = both();
  const listener = vi.fn();
  const unsubscribe = layout.subscribe(listener);
  layout.toggle("left");
  expect(listener).toHaveBeenCalledTimes(1);
  unsubscribe();
  layout.toggle("left");
  expect(listener).toHaveBeenCalledTimes(1);
});

it("usePanelLayout returns prop bags for the parts and re-renders on change", () => {
  const layout = both();
  const { result } = renderHook(() => usePanelLayout(layout));
  const panel = result.current.panel("left");
  expect(panel).toMatchObject({
    side: "left",
    id: "vt-panel-left",
    open: true,
    width: 264,
    bounds: { min: 200, max: Number.POSITIVE_INFINITY, initial: 264 },
  });
  act(() => panel.onResize(300));
  expect(result.current.panel("left").width).toBe(300);
  const toggle = result.current.toggle("right");
  expect(toggle).toMatchObject({ side: "right", open: true, controls: "vt-panel-right" });
  act(() => toggle.onToggle());
  expect(result.current.state.right?.open).toBe(false);
});
