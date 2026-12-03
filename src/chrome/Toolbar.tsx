// The title-bar strip. Children are the app's controls; `DragRegion` is the
// flexible middle that drags the window (Tauri) and holds the breadcrumb.
import type { ReactNode } from "react";

/** macOS draws the traffic lights over the toolbar's leading edge. */
function isMac() {
  return typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
}

export function Toolbar({
  label = "Workspace",
  className = "",
  children,
}: {
  label?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      role="toolbar"
      aria-label={label}
      data-tauri-drag-region
      className={`vt-border flex h-10 shrink-0 select-none items-center gap-1 border-b pr-2 ${isMac() ? "pl-[84px]" : "pl-2"} ${className}`}
    >
      {children}
    </div>
  );
}

function DragRegion({ className = "", children }: { className?: string; children?: ReactNode }) {
  return (
    <div
      data-tauri-drag-region
      className={`flex h-full min-w-0 flex-1 items-center justify-center ${className}`}
    >
      {children}
    </div>
  );
}

Toolbar.DragRegion = DragRegion;
