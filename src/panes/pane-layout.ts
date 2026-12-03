// A pane layout that survives restarts. Create one per app (or per tab, later)
// at module level; `usePaneLayout` subscribes React to it.
import { useSyncExternalStore } from "react";
import {
  closePane,
  type Direction,
  type Edge,
  movePane,
  type PaneLayoutState,
  resizeSplit,
  setActive,
  splitPane,
  toggleMaximize,
  validatePaneLayout,
} from "./model";

export interface PaneLayoutOptions {
  storageKey: string;
  initial: PaneLayoutState;
}

export interface PaneLayout {
  getState(): PaneLayoutState;
  subscribe(listener: () => void): () => void;
  split(targetId: string, direction: Direction, newId: string, place?: "before" | "after"): void;
  close(id: string): void;
  move(id: string, targetId: string, edge: Edge): void;
  resize(splitId: string, index: number, delta: number): void;
  setActive(id: string): void;
  toggleMaximize(id: string): void;
}

function load({ storageKey, initial }: PaneLayoutOptions): PaneLayoutState {
  try {
    const text = localStorage.getItem(storageKey);
    return text === null ? initial : validatePaneLayout(JSON.parse(text), initial);
  } catch {
    return initial;
  }
}

export function createPaneLayout(options: PaneLayoutOptions): PaneLayout {
  let state = load(options);
  const listeners = new Set<() => void>();
  const apply = (next: PaneLayoutState) => {
    if (next === state) return;
    state = next;
    try {
      localStorage.setItem(options.storageKey, JSON.stringify(state));
    } catch {
      /* The layout keeps working in memory when storage is unavailable. */
    }
    for (const listener of listeners) listener();
  };
  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    split: (targetId, direction, newId, place) =>
      apply(splitPane(state, targetId, direction, newId, place)),
    close: (id) => apply(closePane(state, id)),
    move: (id, targetId, edge) => apply(movePane(state, id, targetId, edge)),
    resize: (splitId, index, delta) => apply(resizeSplit(state, splitId, index, delta)),
    setActive: (id) => apply(setActive(state, id)),
    toggleMaximize: (id) => apply(toggleMaximize(state, id)),
  };
}

export function usePaneLayout(layout: PaneLayout): PaneLayoutState {
  return useSyncExternalStore(layout.subscribe, layout.getState, layout.getState);
}
