import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PanelSeparator } from "./PanelSeparator";

const bounds = { min: 200, max: 420 };

function setup(props: Partial<Parameters<typeof PanelSeparator>[0]> = {}) {
  const onPreview = vi.fn();
  const onCommit = vi.fn();
  const view = render(
    <PanelSeparator
      label="Resize left panel"
      width={300}
      bounds={bounds}
      onPreview={onPreview}
      onCommit={onCommit}
      {...props}
    />,
  );
  const separator = screen.getByRole("separator", { name: "Resize left panel" });
  separator.setPointerCapture = vi.fn();
  separator.releasePointerCapture = vi.fn();
  return { ...view, separator, onPreview, onCommit };
}

afterEach(() => {
  document.body.style.cursor = "";
  document.body.style.userSelect = "";
});

it("exposes a focusable vertical separator with its value range", () => {
  const { separator } = setup({ width: 300.4 });
  expect(separator).toHaveAttribute("aria-orientation", "vertical");
  expect(separator).toHaveAttribute("aria-valuemin", "200");
  expect(separator).toHaveAttribute("aria-valuemax", "420");
  expect(separator).toHaveAttribute("aria-valuenow", "300");
  expect(separator).toHaveAttribute("tabindex", "0");
});

it("resizes 10px per arrow key, mirrored for a right panel", async () => {
  const left = setup();
  left.separator.focus();
  await userEvent.keyboard("{ArrowRight}");
  expect(left.onCommit).toHaveBeenLastCalledWith(310);
  left.unmount();
  const right = setup({ direction: -1 });
  right.separator.focus();
  await userEvent.keyboard("{ArrowRight}");
  expect(right.onCommit).toHaveBeenLastCalledWith(290);
});

it("commits nothing at a bound or for other keys", async () => {
  const { separator, onCommit } = setup({ width: 420 });
  separator.focus();
  await userEvent.keyboard("{ArrowRight}{ArrowUp}a");
  expect(onCommit).not.toHaveBeenCalled();
});

it("previews while dragging, then commits once and clears the preview", () => {
  const { separator, onPreview, onCommit } = setup();
  fireEvent.pointerDown(separator, { button: 0, clientX: 100, pointerId: 1 });
  expect(document.body.style.cursor).toBe("col-resize");
  fireEvent.pointerMove(separator, { clientX: 150, pointerId: 1 });
  expect(onPreview).toHaveBeenLastCalledWith(350);
  fireEvent.pointerMove(separator, { clientX: 400, pointerId: 1 });
  expect(onPreview).toHaveBeenLastCalledWith(420);
  fireEvent.pointerUp(separator, { pointerId: 1 });
  expect(onCommit).toHaveBeenCalledTimes(1);
  expect(onCommit).toHaveBeenCalledWith(420);
  expect(onPreview).toHaveBeenLastCalledWith(null);
  expect(document.body.style.cursor).toBe("");
});

it("drags the other way for a right panel", () => {
  const { separator, onPreview } = setup({ direction: -1 });
  fireEvent.pointerDown(separator, { button: 0, clientX: 100, pointerId: 1 });
  fireEvent.pointerMove(separator, { clientX: 150, pointerId: 1 });
  expect(onPreview).toHaveBeenLastCalledWith(250);
});

it("does not commit a drag that ends where it started", () => {
  const { separator, onCommit } = setup();
  fireEvent.pointerDown(separator, { button: 0, clientX: 100, pointerId: 1 });
  fireEvent.pointerUp(separator, { pointerId: 1 });
  expect(onCommit).not.toHaveBeenCalled();
});

it.each([
  "pointerCancel",
  "lostPointerCapture",
] as const)("%s clears the preview without committing", (event) => {
  const { separator, onPreview, onCommit } = setup();
  fireEvent.pointerDown(separator, { button: 0, clientX: 100, pointerId: 1 });
  fireEvent.pointerMove(separator, { clientX: 150, pointerId: 1 });
  fireEvent[event](separator, { pointerId: 1 });
  expect(onPreview).toHaveBeenLastCalledWith(null);
  expect(onCommit).not.toHaveBeenCalled();
  expect(document.body.style.cursor).toBe("");
});

it("unmounting mid-drag clears the preview and restores the page", () => {
  document.body.style.userSelect = "text";
  const { separator, onPreview, onCommit, unmount } = setup();
  fireEvent.pointerDown(separator, { button: 0, clientX: 100, pointerId: 1 });
  expect(document.body.style.userSelect).toBe("none");
  unmount();
  expect(onPreview).toHaveBeenLastCalledWith(null);
  expect(onCommit).not.toHaveBeenCalled();
  expect(document.body.style.cursor).toBe("");
  expect(document.body.style.userSelect).toBe("text");
});

it("ignores buttons other than the primary one", () => {
  const { separator, onPreview } = setup();
  fireEvent.pointerDown(separator, { button: 2, clientX: 100, pointerId: 1 });
  fireEvent.pointerMove(separator, { clientX: 150, pointerId: 1 });
  expect(onPreview).not.toHaveBeenCalled();
  expect(document.body.style.cursor).toBe("");
});
