// A saved Dock. Create one per region (or per context, e.g. Forge workspace)
// and render it with <Dock>. Every change is saved under `storageKey`.
import { useSyncExternalStore } from "react";
import { type Edge, resizeSplit, setActive, toggleMaximize } from "../panes/model";
import {
  activateTab,
  closeGroup,
  closeTab,
  type DockState,
  type DockTab,
  ensureLocked,
  ensurePinned,
  findTab,
  groupIds,
  type IsLocked,
  isGroupLocked,
  moveGroup,
  moveTab,
  openTab,
  type SplitEdge,
  separatorTouchesLocked,
  setTabData,
  splitTab,
  validateDock,
} from "./model";

export interface DockOptions {
  storageKey: string;
  initial: DockState;
  /**
   * Locked tabs (e.g. an app header whose ToolDefinition has `locked: true`).
   * Their tools' windows can't be closed, moved, split, merged or dropped
   * onto, and on load each one missing from a saved dock is put back at the
   * top (see `ensureLocked`). Match them to the tools' `locked` flag.
   */
  locked?: DockTab[];
  /**
   * Pinned tabs (e.g. an app's primary view; match them to the tools'
   * `pinned` flag). A pinned tab can't be closed: closing its window closes
   * only the window's other tabs. It still moves and splits like any tab. On
   * load each one missing from a saved dock is put back first in the active
   * window (see `ensurePinned`).
   */
  pinned?: DockTab[];
  /**
   * Every tool id the app can render. On load, tabs in a saved dock whose
   * tool isn't listed (a tool removed or renamed since it was saved, or one
   * not available in this build) are closed, see `pruneUnknownTools`. Pass
   * the full set of valid ids, including tools that are only sometimes
   * usable (e.g. one that needs an open folder), or their saved tabs are
   * lost. Omit to keep every saved tab.
   */
  knownTools?: Iterable<string>;
}

/** What openTool needs to know about a tool. */
export interface ToolRef {
  id: string;
  /** Allow several tabs of this tool. Otherwise opening it again focuses the existing tab. */
  multiple?: boolean;
}

export interface DockStore {
  getState(): DockState;
  /** Whether a tool's windows are locked (from `DockOptions.locked`). */
  isLocked(toolId: string): boolean;
  /** Whether a tool's tabs are pinned (from `DockOptions.pinned`). */
  isPinned(toolId: string): boolean;
  /**
   * Whether a tab came back from saved state when the dock was created (an
   * app restart), rather than being opened since or from `initial`.
   */
  wasRestored(tabId: string): boolean;
  subscribe(listener: () => void): () => void;
  /** Opens a tool as a new tab (or focuses its tab, for single-instance tools). Returns the tab id. */
  openTool(tool: ToolRef, options?: { data?: unknown; groupId?: string }): string;
  openTab(tab: DockTab, groupId?: string): void;
  activateTab(tabId: string): void;
  /** Activates the existing tab of a tool and its window. False when the tool isn't open. */
  focusTool(toolId: string): boolean;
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
  /**
   * Window ids, most recently active first (open windows only; not saved).
   * E.g. an Editor opens files in the last-used Editor window.
   */
  recentGroups(): string[];
}

let counter = 0;
export const newDockId = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}${(counter++).toString(36)}`;

/**
 * Closes every tab whose tool isn't in `toolIds`. Windows left empty close
 * too, except the last one. Returns the same state when nothing is unknown.
 * Ignores locks: a locked tab of an unknown tool can't be rendered either.
 */
export function pruneUnknownTools(state: DockState, toolIds: Iterable<string>): DockState {
  const known = new Set(toolIds);
  const unknown = Object.values(state.groups).flatMap((g) =>
    g.tabs.filter((t) => !known.has(t.tool)).map((t) => t.id),
  );
  let next = state;
  for (const id of unknown) next = closeTab(next, id);
  return next;
}

function load({ storageKey, initial, knownTools }: DockOptions): {
  state: DockState;
  saved: boolean;
  /** Unknown tool tabs were removed, so the state differs from storage. */
  pruned: boolean;
} {
  try {
    const text = localStorage.getItem(storageKey);
    if (text === null) return { state: initial, saved: false, pruned: false };
    const valid = validateDock(JSON.parse(text), initial);
    if (valid === initial) return { state: initial, saved: false, pruned: false };
    const state = knownTools ? pruneUnknownTools(valid, knownTools) : valid;
    return { state, saved: true, pruned: state !== valid };
  } catch {
    return { state: initial, saved: false, pruned: false };
  }
}

export function createDock(options: DockOptions): DockStore {
  const locked = options.locked ?? [];
  const lockedTools = new Set(locked.map((t) => t.tool));
  const isLocked: IsLocked = (toolId) => lockedTools.has(toolId);
  const loaded = load(options);
  // Tabs that came back from saved state (not opened since, nor the app's initial layout).
  const restored = new Set(
    loaded.saved ? Object.values(loaded.state.groups).flatMap((g) => g.tabs.map((t) => t.id)) : [],
  );
  let state = locked.length > 0 ? ensureLocked(loaded.state, locked) : loaded.state;
  // A locked window is never the active group (stackLayout makes the first window active).
  if (isGroupLocked(state, state.layout.activeId, isLocked)) {
    const unlocked = groupIds(state).find((id) => !isGroupLocked(state, id, isLocked));
    if (unlocked) state = { ...state, layout: setActive(state.layout, unlocked) };
  }
  const pinnedTools = new Set((options.pinned ?? []).map((t) => t.tool));
  const isPinned = (toolId: string) => pinnedTools.has(toolId);
  if (options.pinned?.length) state = ensurePinned(state, options.pinned);
  const listeners = new Set<() => void>();
  const save = () => {
    try {
      localStorage.setItem(options.storageKey, JSON.stringify(state));
    } catch {
      /* The dock keeps working in memory when storage is unavailable. */
    }
  };
  // Pruned tabs leave storage now, not on the next change.
  if (loaded.pruned) save();
  let recent = [state.layout.activeId];
  const apply = (next: DockState) => {
    if (next === state) return;
    state = next;
    const active = state.layout.activeId;
    if (recent[0] !== active) recent = [active, ...recent.filter((id) => id !== active)];
    save();
    for (const listener of listeners) listener();
  };
  const withLayout = (layout: DockState["layout"]) =>
    layout === state.layout ? state : { ...state, layout };
  const lockedGroup = (groupId: string) => isGroupLocked(state, groupId, isLocked);
  return {
    getState: () => state,
    wasRestored: (tabId) => restored.has(tabId),
    isLocked,
    isPinned,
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
          isLocked,
        ),
      );
      return id;
    },
    openTab: (tab, groupId) => apply(openTab(state, tab, groupId, isLocked)),
    activateTab: (tabId) => apply(activateTab(state, tabId)),
    focusTool(toolId) {
      const existing = findTab(state, (t) => t.tool === toolId);
      if (!existing) return false;
      apply(activateTab(state, existing.tab.id));
      return true;
    },
    closeTab: (tabId) => {
      if (findTab(state, (t) => t.id === tabId && isPinned(t.tool))) return;
      apply(closeTab(state, tabId, isLocked));
    },
    setTabData: (tabId, data) => apply(setTabData(state, tabId, data)),
    moveTab: (tabId, groupId, index) => apply(moveTab(state, tabId, groupId, index, isLocked)),
    splitTab: (tabId, edge, targetGroupId) =>
      apply(splitTab(state, tabId, edge, newDockId("group"), targetGroupId, isLocked)),
    // A window with a pinned tab keeps it: only its other tabs close.
    closeGroup: (groupId) => {
      const tabs = state.groups[groupId]?.tabs ?? [];
      if (!tabs.some((t) => isPinned(t.tool))) {
        apply(closeGroup(state, groupId, isLocked));
        return;
      }
      let next = state;
      for (const tab of tabs) if (!isPinned(tab.tool)) next = closeTab(next, tab.id, isLocked);
      apply(next);
    },
    // A locked window never becomes the active group, so tools open beside it.
    activateGroup: (groupId) => {
      const { layout } = state;
      if (layout.activeId === groupId || !state.groups[groupId] || lockedGroup(groupId)) return;
      apply(withLayout({ ...layout, activeId: groupId }));
    },
    toggleMaximizeGroup: (groupId) => {
      if (!lockedGroup(groupId)) apply(withLayout(toggleMaximize(state.layout, groupId)));
    },
    moveGroup: (groupId, targetGroupId, edge) =>
      apply(moveGroup(state, groupId, targetGroupId, edge, isLocked)),
    // A locked window is fixed: no separator resizes it.
    resizeGroups: (splitId, index, delta) => {
      if (separatorTouchesLocked(state, splitId, index, isLocked)) return;
      apply(withLayout(resizeSplit(state.layout, splitId, index, delta)));
    },
    recentGroups: () => {
      const open = new Set(groupIds(state));
      return recent.filter((id) => open.has(id));
    },
  };
}

export function useDock(dock: DockStore): DockState {
  return useSyncExternalStore(dock.subscribe, dock.getState, dock.getState);
}
