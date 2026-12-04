import { createContext, type PointerEvent, useContext } from "react";
import type { Direction } from "./model";

/** Header controls a frame may show. Each defaults to true; `"none"` hides them all. */
export interface PaneControlSet {
  split?: boolean;
  maximize?: boolean;
  close?: boolean;
  /** Dock only: the "+" tool menu. */
  add?: boolean;
  /** Dock only: the move grip. */
  grip?: boolean;
}
export type PaneControls = PaneControlSet | "none";

/** Resolves a `controls` option: every control on unless turned off. */
export function resolveControls(controls: PaneControls | undefined): Required<PaneControlSet> {
  if (controls === "none")
    return { split: false, maximize: false, close: false, add: false, grip: false };
  return {
    split: controls?.split ?? true,
    maximize: controls?.maximize ?? true,
    close: controls?.close ?? true,
    add: controls?.add ?? true,
    grip: controls?.grip ?? true,
  };
}

export interface PaneContextValue {
  controls: Required<PaneControlSet>;
  id: string;
  /** More than one pane is open. */
  several: boolean;
  maximized: boolean;
  canSplit: boolean;
  split: (direction: Direction) => void;
  close: () => void;
  toggleMaximize: () => void;
  activate: () => void;
  /** Starts a header drag to move this pane. */
  startDrag: (event: PointerEvent<HTMLElement>) => void;
}

export const PaneContext = createContext<PaneContextValue | null>(null);

export function usePaneContext(): PaneContextValue {
  const value = useContext(PaneContext);
  if (!value) throw new Error("<Pane> must be rendered inside <PaneWorkspace>");
  return value;
}
