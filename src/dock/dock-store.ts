// A saved Dock. Create one per region (or per context, e.g. Forge workspace)
// and render it with <Dock>. Every change is saved under `storageKey`.
import { useSyncExternalStore } from "react";
import { type Edge, movePane, resizeSplit, toggleMaximize } from "../panes/model";
import {
  activateTab,
  closeGroup,
  closeTab,
  type DockState,
  type DockTab,
  findTab,
  mergeGroup,
  moveTab,
  openTab,
  type SplitEdge,
  setTabData,
  splitTab,
  validateDock,
} from "./model";

export interface DockOptions {
  storageKey: string;
  initial: DockState;
}

/** What openTool needs to know about a tool. */
export interface ToolRef {
  id: string;
  /** Allow several tabs of this tool. Otherwise opening it again focuses the existing tab. */
  multiple?: boolean;
}

export interface DockStore {
  getState(): DockState;
  subscribe(listener: () => void): () => void;
  /** Opens a tool as a new tab (or focuses its tab, for single-instance tools). Returns the tab id. */
  openTool(tool: ToolRef, options?: { data?: unknown; groupId?: string }): string;
  openTab(tab: DockTab, groupId?: string): void;
  activateTab(tabId: string): void;
  closeTab(tabId: string): void;
  /** Replaces a tab's app data (saved with the dock). */
  setTabData(tabId: string, data: unknown): void;
  moveTab(tabId: string, groupId: string, index?: number): void;
  splitTab(tabId: string, edge: SplitEdge, targetGroupId?: string): void;
  closeGroup(groupId: string): void;
  activateGroup(groupId: string): void;
  toggleMaximizeGroup(groupId: string): void;
  /** Moves a whole group beside another (edge), or merges it into that group (center). */
  moveGroup(groupId: string, targetGroupId: string, edge: Edge): void;
  resizeGroups(splitId: string, index: number, delta: number): void;
}

let counter = 0;
export const newDockId = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}${(counter++).toString(36)}`;

function load({ storageKey, initial }: DockOptions): DockState {
  try {
    const text = localStorage.getItem(storageKey);
    return text === null ? initial : validateDock(JSON.parse(text), initial);
  } catch {
    return initial;
  }
}

export function createDock(options: DockOptions): DockStore {
  let state = load(options);
  const listeners = new Set<() => void>();
  const apply = (next: DockState) => {
    if (next === state) return;
    state = next;
    try {
      localStorage.setItem(options.storageKey, JSON.stringify(state));
    } catch {
      /* The dock keeps working in memory when storage is unavailable. */
    }
    for (const listener of listeners) listener();
  };
  const withLayout = (layout: DockState["layout"]) =>
    layout === state.layout ? state : { ...state, layout };
  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    openTool(tool, { data, groupId } = {}) {
      if (!tool.multiple) {
        const existing = findTab(state, (t) => t.tool === tool.id);
        if (existing) {
          apply(activateTab(state, existing.tab.id));
          return existing.tab.id;
        }
      }
      const id = newDockId(tool.id);
      apply(
        openTab(
          state,
          data === undefined ? { id, tool: tool.id } : { id, tool: tool.id, data },
          groupId,
        ),
      );
      return id;
    },
    openTab: (tab, groupId) => apply(openTab(state, tab, groupId)),
    activateTab: (tabId) => apply(activateTab(state, tabId)),
    closeTab: (tabId) => apply(closeTab(state, tabId)),
    setTabData: (tabId, data) => apply(setTabData(state, tabId, data)),
    moveTab: (tabId, groupId, index) => apply(moveTab(state, tabId, groupId, index)),
    splitTab: (tabId, edge, targetGroupId) =>
      apply(splitTab(state, tabId, edge, newDockId("group"), targetGroupId)),
    closeGroup: (groupId) => apply(closeGroup(state, groupId)),
    activateGroup: (groupId) => {
      const { layout } = state;
      if (layout.activeId === groupId || !state.groups[groupId]) return;
      apply(withLayout({ ...layout, activeId: groupId }));
    },
    toggleMaximizeGroup: (groupId) => apply(withLayout(toggleMaximize(state.layout, groupId))),
    moveGroup: (groupId, targetGroupId, edge) =>
      apply(
        edge === "center"
          ? mergeGroup(state, groupId, targetGroupId)
          : withLayout(movePane(state.layout, groupId, targetGroupId, edge)),
      ),
    resizeGroups: (splitId, index, delta) =>
      apply(withLayout(resizeSplit(state.layout, splitId, index, delta))),
  };
}

export function useDock(dock: DockStore): DockState {
  return useSyncExternalStore(dock.subscribe, dock.getState, dock.getState);
}
