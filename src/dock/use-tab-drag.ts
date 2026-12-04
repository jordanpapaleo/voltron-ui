// Drag a tab: onto another group's tab strip to move it there, onto a group's
// edge to split there, or onto its center to move it into that group.
// Pointer events, like pane drags (Tauri's file drop swallows HTML5 drag).
import { type PointerEvent, useCallback, useEffect, useRef, useState } from "react";
import { setDragCursor } from "../panes/drag-cursor";
import type { Edge } from "../panes/model";
import { dropEdge, paneAt } from "../panes/use-pane-drag";

const THRESHOLD = 4;

export type TabDrop =
  | { kind: "strip"; groupId: string }
  | { kind: "group"; groupId: string; edge: Edge };

function dropAt(x: number, y: number): TabDrop | null {
  const hit = document.elementFromPoint(x, y);
  // Over a locked window or its content: never a drop target.
  if (hit?.closest("[data-vt-no-drop]")) return null;
  const strip = hit?.closest<HTMLElement>("[data-vt-dock-strip]");
  if (strip?.dataset.vtDockStrip) return { kind: "strip", groupId: strip.dataset.vtDockStrip };
  const group = hit?.closest<HTMLElement>("[data-vt-dock-group]") ?? paneAt(x, y);
  // A locked window is never a drop target.
  if (!group?.dataset.vtDockGroup || group.hasAttribute("data-vt-no-drop")) return null;
  return {
    kind: "group",
    groupId: group.dataset.vtDockGroup,
    edge: dropEdge(group.getBoundingClientRect(), x, y),
  };
}

export function useTabDrag(onDrop: (tabId: string, drop: TabDrop) => void) {
  const [state, setState] = useState<{ tabId: string; drop: TabDrop | null } | null>(null);
  const pending = useRef<{ tabId: string; x: number; y: number } | null>(null);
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
        return { tabId: p.tabId, drop: dropAt(event.clientX, event.clientY) };
      });
    };
    const up = (event: globalThis.PointerEvent) => {
      const p = pending.current;
      if (!p) return;
      pending.current = null;
      setDragCursor(false);
      setState((current) => {
        if (current) {
          const drop = dropAt(event.clientX, event.clientY);
          if (drop) queueMicrotask(() => dropRef.current(p.tabId, drop));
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

  const start = useCallback((tabId: string, event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    pending.current = { tabId, x: event.clientX, y: event.clientY };
  }, []);

  return { dragging: state, start };
}
