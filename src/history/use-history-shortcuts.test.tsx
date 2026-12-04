import { fireEvent, renderHook } from "@testing-library/react";
import { createHistory, type HistoryStore } from "./history";
import { useHistoryShortcuts } from "./use-history-shortcuts";

function setup(options?: { enabled?: boolean }) {
  const h = createHistory<string>({ initial: "a" });
  h.push("b");
  h.push("c");
  h.back(); // on "b": both directions available
  const hook = renderHook(({ enabled }) => useHistoryShortcuts(h, { enabled }), {
    initialProps: { enabled: options?.enabled },
  });
  return { h, hook };
}

const current = (h: HistoryStore<string>) => h.getState().current;

afterEach(() => {
  document.body.innerHTML = "";
});

it.each([
  ["⌘[", { key: "[", metaKey: true }, "a"],
  ["⌘]", { key: "]", metaKey: true }, "c"],
  ["⌘←", { key: "ArrowLeft", metaKey: true }, "a"],
  ["⌘→", { key: "ArrowRight", metaKey: true }, "c"],
])("%s steps through history and prevents the default", (_name, init, expected) => {
  const { h } = setup();
  const event = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
  document.body.dispatchEvent(event);
  expect(current(h)).toBe(expected);
  expect(event.defaultPrevented).toBe(true);
});

it("ignores keys without ⌘, or with other modifiers", () => {
  const { h } = setup();
  fireEvent.keyDown(document.body, { key: "ArrowLeft" });
  fireEvent.keyDown(document.body, { key: "[", ctrlKey: true });
  fireEvent.keyDown(document.body, { key: "[", metaKey: true, shiftKey: true });
  fireEvent.keyDown(document.body, { key: "ArrowLeft", metaKey: true, altKey: true });
  expect(current(h)).toBe("b");
});

it.each([
  ["input", "<input />"],
  ["textarea", "<textarea></textarea>"],
  ["contenteditable", '<div contenteditable="true"><p>text</p></div>'],
])("ignores every history key while typing in a %s", (_name, html) => {
  const { h } = setup();
  document.body.innerHTML = html;
  const target = (document.body.querySelector("p") ?? document.body.firstElementChild) as Element;
  for (const key of ["ArrowLeft", "ArrowRight", "[", "]"]) {
    const event = new KeyboardEvent("keydown", {
      key,
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  }
  expect(current(h)).toBe("b");
});

it("mouse back (button 3) and forward (button 4) step through history", () => {
  const { h } = setup();
  fireEvent.mouseUp(document.body, { button: 3 });
  expect(current(h)).toBe("a");
  fireEvent.mouseUp(document.body, { button: 4 });
  fireEvent.mouseUp(document.body, { button: 4 });
  expect(current(h)).toBe("c");
  fireEvent.mouseUp(document.body, { button: 0 });
  fireEvent.mouseUp(document.body, { button: 2 });
  expect(current(h)).toBe("c");
});

it("does nothing when disabled, and removes its listeners on unmount", () => {
  const { h, hook } = setup({ enabled: false });
  fireEvent.keyDown(document.body, { key: "[", metaKey: true });
  fireEvent.mouseUp(document.body, { button: 3 });
  expect(current(h)).toBe("b");

  hook.rerender({ enabled: true });
  fireEvent.keyDown(document.body, { key: "[", metaKey: true });
  expect(current(h)).toBe("a");

  hook.unmount();
  fireEvent.keyDown(document.body, { key: "]", metaKey: true });
  fireEvent.mouseUp(document.body, { button: 4 });
  expect(current(h)).toBe("a");
});

it("ignores keys during IME composition", () => {
  const { h } = setup();
  const event = new KeyboardEvent("keydown", {
    key: "ArrowLeft",
    metaKey: true,
    isComposing: true,
    bubbles: true,
    cancelable: true,
  });
  document.body.dispatchEvent(event);
  expect(current(h)).toBe("b");
  expect(event.defaultPrevented).toBe(false);
});
