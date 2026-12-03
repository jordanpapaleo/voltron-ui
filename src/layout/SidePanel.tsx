// A resizable side panel. Controlled: the app owns open/width (often through
// `usePanelLayout`). A drag previews locally and reports once via `onResize`.
import { type ReactNode, useState } from "react";
import { useFrameNarrow } from "./AppFrame";
import type { Side } from "./bounds";
import { PanelSeparator } from "./PanelSeparator";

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
  /** Shown instead of the panel when it is closed or the window is narrow, e.g. an `IconRail`. */
  collapsed?: ReactNode;
  /** Keep the content mounted (hidden) while closed or narrow, so its state survives. */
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
  keepMounted = false,
  className = "",
  children,
}: SidePanelProps) {
  const narrow = useFrameNarrow();
  const [preview, setPreview] = useState<number | null>(null);
  const visible = open && !narrow;
  const shown = preview ?? width;
  // The rail shows whenever the panel doesn't (closed or narrow): navigation stays reachable.
  const rail = visible ? null : (collapsed ?? null);
  const separator =
    visible && bounds.min !== bounds.max ? (
      <PanelSeparator
        label={label}
        width={shown}
        bounds={bounds}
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
        className={`min-h-0 shrink-0 ${className}`}
      >
        {children}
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
