import { createContext, type PointerEvent, useContext } from "react";
import type { Direction } from "./model";

export interface PaneContextValue {
  id: string;
  active: boolean;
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
