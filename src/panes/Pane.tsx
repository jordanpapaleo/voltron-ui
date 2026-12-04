// The one pane frame: header (icon, title, context, actions) and body.
// Clicking or focusing inside activates the pane.
import type { ReactNode } from "react";
import { IconButton } from "../chrome/IconButton";
import { usePaneContext } from "./context";
import { CloseIcon, CollapseIcon, ExpandIcon, SplitDownIcon, SplitRightIcon } from "./icons";

/** Which pane actions this content supports. All default to false. */
export interface PaneCapabilities {
  split?: boolean;
  close?: boolean;
  maximize?: boolean;
  move?: boolean;
}

export interface PaneProps {
  title: string;
  /** Muted text after the title, e.g. a path or state. */
  context?: ReactNode;
  icon?: ReactNode;
  /** Extra header buttons, before the pane actions. */
  actions?: ReactNode;
  can?: PaneCapabilities;
  className?: string;
  children: ReactNode;
}

export function Pane({
  title,
  context,
  icon,
  actions,
  can = {},
  className = "",
  children,
}: PaneProps) {
  const pane = usePaneContext();
  // Unavailable controls are hidden, never shown disabled.
  const { controls } = pane;
  const canSplit = controls.split && !!can.split && pane.canSplit;
  const canClose = controls.close && !!can.close && pane.several;
  const canMaximize = controls.maximize && !!can.maximize && (pane.several || pane.maximized);
  const canMove = !!can.move && pane.several && !pane.maximized;
  return (
    <section
      aria-label={title}
      className={`vt-pane flex h-full min-h-0 min-w-0 flex-col ${className}`}
      onPointerDownCapture={pane.activate}
      onFocusCapture={pane.activate}
    >
      <header
        className={`vt-pane-header flex h-8 shrink-0 items-center gap-2 px-2 ${canMove ? "cursor-grab" : ""}`}
        onPointerDown={canMove ? pane.startDrag : undefined}
      >
        {icon}
        <span className="truncate text-[12px] font-semibold">{title}</span>
        {context !== undefined && (
          <span className="min-w-0 truncate text-[12px] opacity-60">{context}</span>
        )}
        <span className="flex-1" />
        {actions}
        {canSplit && (
          <>
            <IconButton size="sm" label="Split right" onClick={() => pane.split("row")}>
              <SplitRightIcon />
            </IconButton>
            <IconButton size="sm" label="Split down" onClick={() => pane.split("column")}>
              <SplitDownIcon />
            </IconButton>
          </>
        )}
        {canMaximize && (
          <IconButton
            size="sm"
            label={pane.maximized ? "Collapse pane" : "Expand pane"}
            onClick={pane.toggleMaximize}
          >
            {pane.maximized ? <CollapseIcon /> : <ExpandIcon />}
          </IconButton>
        )}
        {canClose && (
          <IconButton size="sm" label="Close pane" onClick={pane.close}>
            <CloseIcon />
          </IconButton>
        )}
      </header>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">{children}</div>
    </section>
  );
}
