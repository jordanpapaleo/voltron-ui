// A resizable side panel. Controlled: the app owns open/width (often through
// `usePanelLayout`). A drag previews locally and reports once via `onResize`.
// It shows exactly when `open`: a narrow window clamps it, never closes it.
import { type ReactNode, useLayoutEffect, useState } from "react";
import { MAIN_MIN_WIDTH, useFrame } from "./AppFrame";
import type { Side } from "./bounds";
import { PanelSeparator } from "./PanelSeparator";

const SEPARATOR_WIDTH = 4;
/** The icon rail's width (IconRail). */
const RAIL_WIDTH = 52;

export interface SidePanelProps {
  side: Side;
  /** Wrapper id, for `PanelToggle`'s aria-controls. Default `vt-panel-<side>`. */
  id?: string;
  open: boolean;
  width: number;
  bounds: { min: number; max: number };
  onResize: (width: number) => void;
  /** Divider's accessible name. Default `Resize <side> panel`. */
  label?: string;
  /** Shown instead of the panel while it is closed, e.g. an `IconRail`. */
  collapsed?: ReactNode;
  /**
   * A fixed row below the content (e.g. the Settings gear): never part of a
   * Dock, so closing windows never hides it. Shown while the panel is open.
   */
  footer?: ReactNode;
  /** Keep the content mounted (hidden) while closed, so its state survives. */
  keepMounted?: boolean;
  className?: string;
  children: ReactNode;
}

export function SidePanel({
  side,
  id = `vt-panel-${side}`,
  open,
  width,
  bounds,
  onResize,
  label = `Resize ${side} panel`,
  collapsed,
  footer,
  keepMounted = false,
  className = "",
  children,
}: SidePanelProps) {
  const { width: windowWidth, occupied, report } = useFrame();
  const [preview, setPreview] = useState<number | null>(null);
  const visible = open;
  // No fixed maximum: grow until the main area would drop below MAIN_MIN_WIDTH.
  // Each side reports the room it *wants* (not its clamped width), so the two
  // sides never feed back into each other; together they still fit.
  const other = occupied[side === "left" ? "right" : "left"];
  const max = Math.max(bounds.min, Math.min(bounds.max, windowWidth - MAIN_MIN_WIDTH - other));
  const wanted = preview ?? width;
  const shown = Math.min(wanted, max);
  const fixed = bounds.min === bounds.max;
  const hasRail = !visible && collapsed != null;
  const taken = visible ? wanted + (fixed ? 0 : SEPARATOR_WIDTH) : hasRail ? RAIL_WIDTH : 0;
  useLayoutEffect(() => {
    report(side, taken);
  }, [report, side, taken]);
  useLayoutEffect(() => () => report(side, 0), [report, side]);
  // The rail shows whenever the panel is closed: navigation stays reachable.
  const rail = visible ? null : (collapsed ?? null);
  const separator =
    visible && !fixed ? (
      <PanelSeparator
        label={label}
        width={shown}
        bounds={{ min: bounds.min, max }}
        direction={side === "left" ? 1 : -1}
        onPreview={setPreview}
        onCommit={onResize}
      />
    ) : null;
  const panel =
    visible || keepMounted ? (
      <div
        id={id}
        hidden={!visible}
        style={{ width: shown }}
        className={`min-h-0 shrink-0 ${footer != null ? "flex flex-col" : ""} ${className}`}
      >
        {footer != null ? (
          <>
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
            <div
              data-vt-panel-footer
              className="vt-border flex shrink-0 items-center justify-start gap-1 border-t p-2"
            >
              {footer}
            </div>
          </>
        ) : (
          children
        )}
      </div>
    ) : null;
  // Fixed slot order keeps the content mounted while the rail and divider come and go.
  return side === "left" ? (
    <>
      {rail}
      {panel}
      {separator}
    </>
  ) : (
    <>
      {separator}
      {panel}
      {rail}
    </>
  );
}
