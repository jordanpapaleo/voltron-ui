// The draggable line between two panes of a split, in fractions. With
// `onPreview`, a drag previews (no store write) and commits once on release;
// a cancelled drag reverts. Without it, a drag resizes live. Keys commit per step.
import { useEffect, useRef } from "react";
import type { DividerRect } from "./model";

const STEP = 0.02;

export function PaneDivider({
  divider,
  workspace,
  onResize,
  onPreview,
}: {
  divider: DividerRect;
  /** The workspace element, to turn pixels into fractions. */
  workspace: () => HTMLElement | null;
  /** Commits a resize (keys, the end of a previewed drag, or each move without `onPreview`). */
  onResize: (splitId: string, index: number, delta: number) => void;
  /** Shows a drag's total delta without committing it; null ends the preview. */
  onPreview?: (splitId: string, index: number, delta: number | null) => void;
}) {
  const drag = useRef<{ start: number; applied: number; extent: number } | null>(null);
  const restore = useRef<(() => void) | null>(null);
  const preview = useRef(onPreview);
  preview.current = onPreview;
  const row = divider.direction === "row";
  const { rect, splitRect } = divider;
  const { splitId, index } = divider;
  const end = () => {
    const dragging = drag.current !== null;
    drag.current = null;
    restore.current?.();
    restore.current = null;
    if (dragging) preview.current?.(splitId, index, null);
  };
  // Unmounted mid-drag (e.g. the workspace switched): put the page back.
  // biome-ignore lint/correctness/useExhaustiveDependencies: unmount only; `end` reads refs
  useEffect(() => () => end(), []);
  return (
    // biome-ignore lint/a11y/useSemanticElements: focusable interactive splitter, not a thematic break
    <div
      role="separator"
      tabIndex={0}
      aria-label="Resize panes"
      aria-orientation={row ? "vertical" : "horizontal"}
      aria-valuenow={0}
      className={`vt-pane-divider absolute touch-none ${row ? "cursor-col-resize" : "cursor-row-resize"}`}
      style={
        row
          ? {
              left: `calc(${rect.x * 100}% - 4px)`,
              top: `${rect.y * 100}%`,
              width: 8,
              height: `${rect.height * 100}%`,
            }
          : {
              left: `${rect.x * 100}%`,
              top: `calc(${rect.y * 100}% - 4px)`,
              width: `${rect.width * 100}%`,
              height: 8,
            }
      }
      onKeyDown={(event) => {
        const forward = row ? "ArrowRight" : "ArrowDown";
        const back = row ? "ArrowLeft" : "ArrowUp";
        if (event.key !== forward && event.key !== back) return;
        event.preventDefault();
        onResize(divider.splitId, divider.index, event.key === forward ? STEP : -STEP);
      }}
      onPointerDown={(event) => {
        if (event.button !== 0 || drag.current) return;
        const box = workspace()?.getBoundingClientRect();
        if (!box) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        const extent = row ? box.width * splitRect.width : box.height * splitRect.height;
        drag.current = { start: row ? event.clientX : event.clientY, applied: 0, extent };
        const { cursor, userSelect } = document.body.style;
        document.body.style.cursor = row ? "col-resize" : "row-resize";
        document.body.style.userSelect = "none";
        restore.current = () => {
          document.body.style.cursor = cursor;
          document.body.style.userSelect = userSelect;
        };
      }}
      onPointerMove={(event) => {
        const d = drag.current;
        if (!d || d.extent <= 0) return;
        const total = ((row ? event.clientX : event.clientY) - d.start) / d.extent;
        if (onPreview) {
          d.applied = total;
          onPreview(splitId, index, total);
          return;
        }
        const delta = total - d.applied;
        if (delta === 0) return;
        d.applied = total;
        onResize(splitId, index, delta);
      }}
      onPointerUp={(event) => {
        const d = drag.current;
        if (!d) return;
        const total = d.applied;
        end();
        event.currentTarget.releasePointerCapture(event.pointerId);
        if (onPreview && total !== 0) onResize(splitId, index, total);
      }}
      onPointerCancel={end}
      onLostPointerCapture={() => drag.current && end()}
    />
  );
}
