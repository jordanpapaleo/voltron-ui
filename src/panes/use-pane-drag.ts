// Drag a pane by its header onto another pane: an edge moves it beside that
// pane, the center swaps them. Pointer events (not HTML5 drag-and-drop, which
// Tauri windows with file drop enabled swallow).
import { type PointerEvent, useCallback, useEffect, useRef, useState } from "react";
import type { Edge } from "./model";

const THRESHOLD = 4;
/** Central share of a pane (each axis) that means "swap". */
const CENTER = 0.4;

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

function targetAt(x: number, y: number, dragging: string): DropTarget | null {
  const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-vt-pane]");
  const id = el?.dataset.vtPane;
  if (!el || !id || id === dragging) return null;
  return { targetId: id, edge: dropEdge(el.getBoundingClientRect(), x, y) };
}

export function usePaneDrag(onDrop: (id: string, target: DropTarget) => void) {
  const [state, setState] = useState<{ id: string; target: DropTarget | null } | null>(null);
  const pending = useRef<{ id: string; x: number; y: number } | null>(null);
  const dropRef = useRef(onDrop);
  dropRef.current = onDrop;

  const cancel = useCallback(() => {
    pending.current = null;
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
        return { id: p.id, target: targetAt(event.clientX, event.clientY, p.id) };
      });
    };
    const up = (event: globalThis.PointerEvent) => {
      const p = pending.current;
      if (!p) return;
      pending.current = null;
      setState((current) => {
        if (current) {
          const target = targetAt(event.clientX, event.clientY, p.id);
          if (target) queueMicrotask(() => dropRef.current(p.id, target));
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
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key);
    };
  }, [cancel]);

  const start = useCallback((id: string, event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest("button")) return;
    pending.current = { id, x: event.clientX, y: event.clientY };
  }, []);

  return { dragging: state, start };
}
