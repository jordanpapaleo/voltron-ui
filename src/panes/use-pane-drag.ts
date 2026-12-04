// Drag a pane by its header onto another pane: an edge moves it beside that
// pane, the center swaps them. Pointer events (not HTML5 drag-and-drop, which
// Tauri windows with file drop enabled swallow).
import { type PointerEvent, useCallback, useEffect, useRef, useState } from "react";
import { setDragCursor } from "./drag-cursor";
import type { Edge } from "./model";

const THRESHOLD = 4;
/** Central share of a pane (each axis) that means "center" (swap / merge). */
const CENTER = 0.5;

export interface DropTarget {
  targetId: string;
  edge: Edge;
}

/** Which zone of a pane's box a point falls in. */
export function dropEdge(
  box: { left: number; top: number; width: number; height: number },
  x: number,
  y: number,
): Edge {
  const fx = (x - box.left) / box.width;
  const fy = (y - box.top) / box.height;
  const lo = (1 - CENTER) / 2;
  if (fx >= lo && fx <= 1 - lo && fy >= lo && fy <= 1 - lo) return "center";
  const distances: [Edge, number][] = [
    ["left", fx],
    ["right", 1 - fx],
    ["top", fy],
    ["bottom", 1 - fy],
  ];
  distances.sort((a, b) => a[1] - b[1]);
  return distances[0][0];
}

/**
 * The pane under the point, or — in the gutter between panes — the nearest
 * pane of the same workspace. The dragged pane itself is a valid target too
 * (dropping there changes nothing). A pane marked `data-vt-no-drop` (a locked
 * Dock window) is never a target.
 */
export function paneAt(x: number, y: number): HTMLElement | null {
  const hit = document.elementFromPoint(x, y);
  // Over a "no drop" pane or its content (which may render outside the pane): no target.
  if (hit?.closest("[data-vt-no-drop]")) return null;
  const direct = hit?.closest<HTMLElement>("[data-vt-pane]");
  if (direct) return direct;
  const workspace = hit?.closest<HTMLElement>("[data-vt-workspace]");
  if (!workspace) return null;
  let best: HTMLElement | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const pane of workspace.querySelectorAll<HTMLElement>(":scope > [data-vt-pane]")) {
    if (pane.hidden || pane.hasAttribute("data-vt-no-drop")) continue;
    const box = pane.getBoundingClientRect();
    const dx = Math.max(box.left - x, 0, x - box.right);
    const dy = Math.max(box.top - y, 0, y - box.bottom);
    const distance = Math.hypot(dx, dy);
    if (distance < bestDistance) {
      best = pane;
      bestDistance = distance;
    }
  }
  return best;
}

function targetAt(x: number, y: number): DropTarget | null {
  const el = paneAt(x, y);
  const id = el?.dataset.vtPane;
  if (!el || !id) return null;
  return { targetId: id, edge: dropEdge(el.getBoundingClientRect(), x, y) };
}

export function usePaneDrag(onDrop: (id: string, target: DropTarget) => void) {
  const [state, setState] = useState<{ id: string; target: DropTarget | null } | null>(null);
  const pending = useRef<{ id: string; x: number; y: number } | null>(null);
  const dropRef = useRef(onDrop);
  dropRef.current = onDrop;

  const cancel = useCallback(() => {
    pending.current = null;
    setDragCursor(false);
    setState(null);
  }, []);

  useEffect(() => {
    const move = (event: globalThis.PointerEvent) => {
      const p = pending.current;
      if (!p) return;
      setState((current) => {
        if (!current && Math.hypot(event.clientX - p.x, event.clientY - p.y) < THRESHOLD) {
          return current;
        }
        setDragCursor(true);
        return { id: p.id, target: targetAt(event.clientX, event.clientY) };
      });
    };
    const up = (event: globalThis.PointerEvent) => {
      const p = pending.current;
      if (!p) return;
      pending.current = null;
      setDragCursor(false);
      setState((current) => {
        if (current) {
          const target = targetAt(event.clientX, event.clientY);
          // Dropping on itself is allowed and changes nothing.
          if (target && target.targetId !== p.id)
            queueMicrotask(() => dropRef.current(p.id, target));
        }
        return null;
      });
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && pending.current) cancel();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key);
    return () => {
      if (pending.current) setDragCursor(false);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key);
    };
  }, [cancel]);

  const start = useCallback((id: string, event: PointerEvent<HTMLElement>) => {
    // Header buttons don't start a drag, except a dedicated drag handle (a grip).
    const button = (event.target as HTMLElement).closest("button");
    if (event.button !== 0 || (button && !button.hasAttribute("data-vt-drag-handle"))) return;
    pending.current = { id, x: event.clientX, y: event.clientY };
    // A grip grabs right away; a header waits for real movement so clicks stay clicks.
    if (button) setDragCursor(true);
  }, []);

  return { dragging: state, start };
}
