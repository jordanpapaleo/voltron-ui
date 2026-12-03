// While a pane, group or tab is being dragged, the whole page shows a closed
// hand (`.vt-dragging` on <html>), even over buttons and text.
const CLASS = "vt-dragging";

export function setDragCursor(on: boolean): void {
  document.documentElement.classList.toggle(CLASS, on);
}
