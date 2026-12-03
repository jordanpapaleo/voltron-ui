// Drag and arrow-key resizing for a side panel's divider. The width is
// previewed while dragging and committed once on release, so app stores
// aren't written on every pointer move.
import { type HTMLAttributes, useEffect, useRef } from "react";

export interface PanelResizeOptions {
  width: number;
  bounds: { min: number; max: number };
  /** 1 when dragging right grows the panel (left panel), -1 for a right panel. */
  direction?: 1 | -1;
  /** Arrow-key step in px. Default 10. */
  step?: number;
  onPreview: (width: number | null) => void;
  onCommit: (width: number) => void;
}

export function usePanelResize({
  width,
  bounds,
  direction = 1,
  step = 10,
  onPreview,
  onCommit,
}: PanelResizeOptions): { separatorProps: HTMLAttributes<HTMLDivElement> } {
  const drag = useRef<{ x: number; width: number; value: number } | null>(null);
  const restore = useRef<(() => void) | null>(null);
  const previewCallback = useRef(onPreview);
  previewCallback.current = onPreview;

  useEffect(
    () => () => {
      restore.current?.();
      restore.current = null;
      if (drag.current) previewCallback.current(null);
      drag.current = null;
    },
    [],
  );

  const clamp = (value: number) => Math.max(bounds.min, Math.min(bounds.max, value));
  const end = () => {
    drag.current = null;
    restore.current?.();
    restore.current = null;
    onPreview(null);
  };

  return {
    separatorProps: {
      role: "separator",
      tabIndex: 0,
      "aria-orientation": "vertical",
      "aria-valuemin": bounds.min,
      "aria-valuemax": bounds.max,
      "aria-valuenow": Math.round(width),
      onKeyDown(event) {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        const value = clamp(width + (event.key === "ArrowRight" ? step : -step) * direction);
        if (value !== width) onCommit(value);
      },
      onPointerDown(event) {
        if (event.button !== 0 || drag.current) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, width, value: width };
        const { cursor, userSelect } = document.body.style;
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
        restore.current = () => {
          document.body.style.cursor = cursor;
          document.body.style.userSelect = userSelect;
        };
      },
      onPointerMove(event) {
        if (!drag.current) return;
        const value = clamp(drag.current.width + (event.clientX - drag.current.x) * direction);
        drag.current.value = value;
        onPreview(value);
      },
      onPointerUp(event) {
        if (!drag.current) return;
        const { value, width: initial } = drag.current;
        event.currentTarget.releasePointerCapture(event.pointerId);
        end();
        if (value !== initial) onCommit(value);
      },
      onPointerCancel() {
        if (drag.current) end();
      },
      onLostPointerCapture() {
        if (drag.current) end();
      },
    },
  };
}
