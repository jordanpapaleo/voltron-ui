// Dock: a pane layout whose panes are tab groups. Pure functions only.
// Group ids are the pane ids of the layout.
import {
  closePane,
  type Edge,
  type LayoutNode,
  movePane,
  type PaneLayoutState,
  paneIds,
  setActive,
  singlePane,
  splitPane,
  validatePaneLayout,
} from "../panes/model";

export interface DockTab {
  id: string;
  /** The app's tool id (what kind of content this tab shows). */
  tool: string;
  /** App-owned JSON, e.g. which note a Note tab shows. */
  data?: unknown;
}

export interface DockGroup {
  tabs: DockTab[];
  activeTabId: string | null;
}

export interface DockState {
  layout: PaneLayoutState;
  groups: Record<string, DockGroup>;
}

export type SplitEdge = Exclude<Edge, "center">;

/**
 * Whether a tool's windows are locked (e.g. an app header). A locked window
 * can't be closed, moved, split or merged, and nothing can be dropped into it.
 * Every operation that takes one defaults to "nothing is locked".
 */
export type IsLocked = (toolId: string) => boolean;

const NOTHING_LOCKED: IsLocked = () => false;

export function emptyDock(groupId: string): DockState {
  return { layout: singlePane(groupId), groups: { [groupId]: { tabs: [], activeTabId: null } } };
}

export function groupIds(state: DockState): string[] {
  return paneIds(state.layout);
}

export function findTab(
  state: DockState,
  predicate: (tab: DockTab) => boolean,
): { groupId: string; tab: DockTab } | null {
  for (const groupId of groupIds(state)) {
    const tab = state.groups[groupId]?.tabs.find(predicate);
    if (tab) return { groupId, tab };
  }
  return null;
}

const groupOf = (state: DockState, tabId: string) =>
  findTab(state, (t) => t.id === tabId)?.groupId ?? null;

/** A window is locked when it holds a tab of a locked tool. */
export function isGroupLocked(
  state: DockState,
  groupId: string,
  isLocked: IsLocked = NOTHING_LOCKED,
): boolean {
  return state.groups[groupId]?.tabs.some((t) => isLocked(t.tool)) ?? false;
}

const tabLocked = (state: DockState, tabId: string, isLocked: IsLocked) =>
  findTab(state, (t) => t.id === tabId && isLocked(t.tool)) !== null;

function withGroup(state: DockState, groupId: string, group: DockGroup): DockState {
  return { ...state, groups: { ...state.groups, [groupId]: group } };
}

/** Removes a tab from its group; the tab at the same position (or the last) becomes active. */
function withoutTab(group: DockGroup, tabId: string): DockGroup {
  const index = group.tabs.findIndex((t) => t.id === tabId);
  if (index < 0) return group;
  const tabs = group.tabs.filter((t) => t.id !== tabId);
  const activeTabId =
    group.activeTabId === tabId
      ? (tabs[Math.min(index, tabs.length - 1)]?.id ?? null)
      : group.activeTabId;
  return { tabs, activeTabId };
}

/**
 * Removes an empty group from the layout, unless it's the only group, or the
 * only unlocked one (so an empty window with "+" stays beside locked windows).
 */
function dropIfEmpty(
  state: DockState,
  groupId: string,
  isLocked: IsLocked = NOTHING_LOCKED,
): DockState {
  const group = state.groups[groupId];
  if (!group || group.tabs.length > 0) return state;
  const others = groupIds(state).filter((id) => id !== groupId);
  if (!others.some((id) => !isGroupLocked(state, id, isLocked))) return state;
  const groups = { ...state.groups };
  delete groups[groupId];
  return { layout: closePane(state.layout, groupId), groups };
}

/** A window id not used yet, based on `base`. */
function freeGroupId(state: DockState, base: string): string {
  let id = base;
  for (let n = 1; state.groups[id]; n++) id = `${base}-${n}`;
  return id;
}

/**
 * Opens a tab in `groupId` (default: the active group). Aimed at a locked
 * window, it opens in the first unlocked window instead, or in a new window
 * below when every window is locked.
 */
export function openTab(
  state: DockState,
  tab: DockTab,
  groupId?: string,
  isLocked: IsLocked = NOTHING_LOCKED,
): DockState {
  let target = groupId ?? state.layout.activeId;
  if (!state.groups[target] || findTab(state, (t) => t.id === tab.id)) return state;
  if (isGroupLocked(state, target, isLocked)) {
    const ids = groupIds(state);
    const unlocked = ids.find((id) => !isGroupLocked(state, id, isLocked));
    if (unlocked) target = unlocked;
    else {
      const newId = freeGroupId(state, tab.id);
      return {
        layout: splitPane(state.layout, ids[ids.length - 1], "column", newId),
        groups: { ...state.groups, [newId]: { tabs: [tab], activeTabId: tab.id } },
      };
    }
  }
  const group = state.groups[target];
  const next = withGroup(state, target, { tabs: [...group.tabs, tab], activeTabId: tab.id });
  return { ...next, layout: reveal(next.layout, target) };
}

/**
 * Makes `groupId` the active window and makes sure it is visible: another
 * window's maximize would hide it, so that is cleared. Its own maximize stays.
 */
function reveal(layout: PaneLayoutState, groupId: string): PaneLayoutState {
  const shown =
    layout.maximizedId !== null && layout.maximizedId !== groupId
      ? { ...layout, maximizedId: null }
      : layout;
  return setActive(shown, groupId);
}

export function activateTab(state: DockState, tabId: string): DockState {
  const groupId = groupOf(state, tabId);
  if (!groupId) return state;
  const group = state.groups[groupId];
  const layout = reveal(state.layout, groupId);
  if (group.activeTabId === tabId && layout === state.layout) return state;
  return { ...withGroup(state, groupId, { ...group, activeTabId: tabId }), layout };
}

export function closeTab(
  state: DockState,
  tabId: string,
  isLocked: IsLocked = NOTHING_LOCKED,
): DockState {
  const groupId = groupOf(state, tabId);
  if (!groupId || tabLocked(state, tabId, isLocked)) return state;
  return dropIfEmpty(
    withGroup(state, groupId, withoutTab(state.groups[groupId], tabId)),
    groupId,
    isLocked,
  );
}

export function moveTab(
  state: DockState,
  tabId: string,
  targetGroupId: string,
  index?: number,
  isLocked: IsLocked = NOTHING_LOCKED,
): DockState {
  const sourceId = groupOf(state, tabId);
  const target = state.groups[targetGroupId];
  if (!sourceId || !target) return state;
  if (tabLocked(state, tabId, isLocked) || isGroupLocked(state, targetGroupId, isLocked)) {
    return state;
  }
  const tab = state.groups[sourceId].tabs.find((t) => t.id === tabId) as DockTab;
  let next = withGroup(state, sourceId, withoutTab(state.groups[sourceId], tabId));
  const tabs = [...next.groups[targetGroupId].tabs];
  tabs.splice(
    index === undefined ? tabs.length : Math.max(0, Math.min(index, tabs.length)),
    0,
    tab,
  );
  next = withGroup(next, targetGroupId, { tabs, activeTabId: tabId });
  next = { ...next, layout: setActive(next.layout, targetGroupId) };
  return sourceId === targetGroupId ? next : dropIfEmpty(next, sourceId, isLocked);
}

/**
 * Moves a tab into a new group beside `targetGroupId` (default: its own group).
 * Splitting a tab out of its own group needs at least one other tab there; a
 * source group the tab leaves empty is removed. A locked tab can't be split
 * out, and nothing splits beside a locked window.
 */
export function splitTab(
  state: DockState,
  tabId: string,
  edge: SplitEdge,
  newGroupId: string,
  targetGroupId?: string,
  isLocked: IsLocked = NOTHING_LOCKED,
): DockState {
  const sourceId = groupOf(state, tabId);
  const targetId = targetGroupId ?? sourceId;
  if (!sourceId || !targetId || !state.groups[targetId] || state.groups[newGroupId]) return state;
  if (tabLocked(state, tabId, isLocked) || isGroupLocked(state, targetId, isLocked)) return state;
  if (targetId === sourceId && state.groups[sourceId].tabs.length < 2) return state;
  const tab = state.groups[sourceId].tabs.find((t) => t.id === tabId) as DockTab;
  const direction = edge === "left" || edge === "right" ? "row" : "column";
  const place = edge === "left" || edge === "top" ? "before" : "after";
  const next: DockState = {
    layout: splitPane(state.layout, targetId, direction, newGroupId, place),
    groups: {
      ...state.groups,
      [sourceId]: withoutTab(state.groups[sourceId], tabId),
      [newGroupId]: { tabs: [tab], activeTabId: tab.id },
    },
  };
  return sourceId === targetId ? next : dropIfEmpty(next, sourceId, isLocked);
}

/** Replaces a tab's app data (e.g. the terminal session it shows). */
export function setTabData(state: DockState, tabId: string, data: unknown): DockState {
  const groupId = groupOf(state, tabId);
  if (!groupId) return state;
  const group = state.groups[groupId];
  const tabs = group.tabs.map((t) => (t.id === tabId ? { ...t, data } : t));
  return withGroup(state, groupId, { ...group, tabs });
}

/** Moves every tab of `sourceId` into `targetId` (its active tab stays active) and removes the source. */
export function mergeGroup(
  state: DockState,
  sourceId: string,
  targetId: string,
  isLocked: IsLocked = NOTHING_LOCKED,
): DockState {
  const source = state.groups[sourceId];
  const target = state.groups[targetId];
  if (!source || !target || sourceId === targetId) return state;
  if (isGroupLocked(state, sourceId, isLocked) || isGroupLocked(state, targetId, isLocked)) {
    return state;
  }
  const groups = { ...state.groups };
  delete groups[sourceId];
  groups[targetId] = {
    tabs: [...target.tabs, ...source.tabs],
    activeTabId: source.activeTabId ?? target.activeTabId,
  };
  const layout = closePane(state.layout, sourceId);
  return { layout: setActive(layout, targetId), groups };
}

/** Moves a whole group beside another (an edge), or merges it into that group (center). */
export function moveGroup(
  state: DockState,
  groupId: string,
  targetGroupId: string,
  edge: Edge,
  isLocked: IsLocked = NOTHING_LOCKED,
): DockState {
  if (edge === "center") return mergeGroup(state, groupId, targetGroupId, isLocked);
  if (isGroupLocked(state, groupId, isLocked) || isGroupLocked(state, targetGroupId, isLocked)) {
    return state;
  }
  const layout = movePane(state.layout, groupId, targetGroupId, edge);
  return layout === state.layout ? state : { ...state, layout };
}

export function closeGroup(
  state: DockState,
  groupId: string,
  isLocked: IsLocked = NOTHING_LOCKED,
): DockState {
  if (!state.groups[groupId] || isGroupLocked(state, groupId, isLocked)) return state;
  return dropIfEmpty(withGroup(state, groupId, { tabs: [], activeTabId: null }), groupId, isLocked);
}

/**
 * Windows stacked top to bottom, one per tab (each window's id is its tab's
 * id), sized by `ratios` (any positive numbers, one per tab; otherwise equal).
 * A locked window's ratio is ignored when it is drawn: it sizes to its
 * content (see `contentSizedEdges`). No tabs gives one empty window.
 */
export function stackLayout(tabs: DockTab[], ratios?: number[]): DockState {
  if (tabs.length === 0) return emptyDock("main");
  const groups: Record<string, DockGroup> = {};
  for (const tab of tabs) groups[tab.id] = { tabs: [tab], activeTabId: tab.id };
  if (tabs.length === 1) return { layout: singlePane(tabs[0].id), groups };
  const usable = ratios?.length === tabs.length && ratios.every((r) => Number.isFinite(r) && r > 0);
  const total = usable ? ratios.reduce((a, b) => a + b, 0) : tabs.length;
  const root: LayoutNode = {
    type: "split",
    id: "stack",
    direction: "column",
    children: tabs.map((tab) => ({ type: "pane", id: tab.id })),
    sizes: tabs.map((_, i) => (usable ? ratios[i] : 1) / total),
  };
  return { layout: { root, activeId: tabs[0].id, maximizedId: null }, groups };
}

/**
 * The locked windows that size to their content: those at the top and bottom
 * of the dock's outer column (where `stackLayout` and `ensureLocked` put a
 * header), or a lone locked window. `rest` is the remaining layout, sharing
 * what's left by its own ratios (the locked windows' saved ratios are
 * ignored), or null when nothing remains. Without locked edges, `rest` is the
 * layout's root as is.
 */
export function contentSizedEdges(
  state: DockState,
  isLocked: IsLocked = NOTHING_LOCKED,
): { top: string[]; bottom: string[]; rest: LayoutNode | null } {
  const { root } = state.layout;
  const lockedPane = (node: LayoutNode) =>
    node.type === "pane" && isGroupLocked(state, node.id, isLocked);
  if (root.type === "pane") {
    return lockedPane(root)
      ? { top: [root.id], bottom: [], rest: null }
      : { top: [], bottom: [], rest: root };
  }
  if (root.direction !== "column") return { top: [], bottom: [], rest: root };
  let start = 0;
  while (start < root.children.length && lockedPane(root.children[start])) start++;
  let end = root.children.length;
  while (end > start && lockedPane(root.children[end - 1])) end--;
  if (start === 0 && end === root.children.length) return { top: [], bottom: [], rest: root };
  const top = root.children.slice(0, start).map((c) => c.id);
  const bottom = root.children.slice(end).map((c) => c.id);
  const children = root.children.slice(start, end);
  const sizes = root.sizes.slice(start, end);
  const total = sizes.reduce((a, b) => a + b, 0);
  const rest: LayoutNode | null =
    children.length === 0
      ? null
      : children.length === 1
        ? children[0]
        : { ...root, children, sizes: sizes.map((s) => s / total) };
  return { top, bottom, rest };
}

/**
 * Whether the separator between children `index` and `index + 1` of split
 * `splitId` borders a locked window (which separators never resize).
 */
export function separatorTouchesLocked(
  state: DockState,
  splitId: string,
  index: number,
  isLocked: IsLocked = NOTHING_LOCKED,
): boolean {
  const find = (node: LayoutNode): boolean => {
    if (node.type === "pane") return false;
    if (node.id === splitId) {
      return [node.children[index], node.children[index + 1]].some(
        (c) => c?.type === "pane" && isGroupLocked(state, c.id, isLocked),
      );
    }
    return node.children.some(find);
  };
  return find(state.layout.root);
}

/** Puts `groupId` (a new pane) at the top of the layout with `size` of its height. */
function stackOnTop(state: DockState, groupId: string, size: number): PaneLayoutState {
  const pane: LayoutNode = { type: "pane", id: groupId };
  const { root } = state.layout;
  const next: LayoutNode =
    root.type === "split" && root.direction === "column"
      ? {
          ...root,
          children: [pane, ...root.children],
          sizes: [size, ...root.sizes.map((s) => s * (1 - size))],
        }
      : {
          type: "split",
          id: `${groupId}-stack`,
          direction: "column",
          children: [pane, root],
          sizes: [size, 1 - size],
        };
  return { ...state.layout, root: next };
}

/**
 * Makes sure each locked tab's tool has a window of its own: a missing one is
 * put back at the top (in the given order) with `size` of the height (a
 * window the Dock sizes to its content ignores it), and one
 * that shares a window is moved out to the top. Matched by tool, so a saved
 * tab with another id counts. Unchanged state is returned as is.
 */
export function ensureLocked(state: DockState, locked: DockTab[], size = 0.1): DockState {
  const lockedTools = new Set(locked.map((t) => t.tool));
  const isLocked: IsLocked = (tool) => lockedTools.has(tool);
  let next = state;
  for (const wanted of [...locked].reverse()) {
    const found = findTab(next, (t) => t.tool === wanted.tool);
    if (found && next.groups[found.groupId].tabs.length === 1) continue;
    let tab = wanted;
    if (found) {
      tab = found.tab;
      const group = withoutTab(next.groups[found.groupId], tab.id);
      next = withGroup(next, found.groupId, group);
    }
    if (findTab(next, (t) => t.id === tab.id)) continue;
    const groupId = freeGroupId(next, tab.id);
    next = {
      layout: stackOnTop(next, groupId, size),
      groups: { ...next.groups, [groupId]: { tabs: [tab], activeTabId: tab.id } },
    };
  }
  // Keep the active window an unlocked one when there is one.
  if (next !== state && isGroupLocked(next, next.layout.activeId, isLocked)) {
    const unlocked = groupIds(next).find((id) => !isGroupLocked(next, id, isLocked));
    if (unlocked) next = { ...next, layout: setActive(next.layout, unlocked) };
  }
  return next;
}

/**
 * Makes sure each pinned tab's tool has a tab: a missing one is put back first
 * in the active window (and made active there only when the window was
 * empty). Matched by tool, so a saved tab with another id counts. Unchanged
 * state is returned as is.
 */
export function ensurePinned(state: DockState, pinned: DockTab[]): DockState {
  let next = state;
  for (const wanted of [...pinned].reverse()) {
    if (findTab(next, (t) => t.tool === wanted.tool || t.id === wanted.id)) continue;
    const groupId = next.groups[next.layout.activeId] ? next.layout.activeId : groupIds(next)[0];
    const group = next.groups[groupId];
    if (!group) continue;
    next = withGroup(next, groupId, {
      tabs: [wanted, ...group.tabs],
      activeTabId: group.activeTabId ?? wanted.id,
    });
  }
  return next;
}

function validGroup(raw: unknown, seen: Set<string>): DockGroup | null {
  if (!raw || typeof raw !== "object") return null;
  const data = raw as Record<string, unknown>;
  if (!Array.isArray(data.tabs)) return null;
  const tabs: DockTab[] = [];
  for (const t of data.tabs) {
    if (!t || typeof t !== "object") return null;
    const { id, tool, data: payload } = t as Record<string, unknown>;
    if (typeof id !== "string" || !id || typeof tool !== "string" || !tool || seen.has(id)) {
      return null;
    }
    seen.add(id);
    tabs.push(payload === undefined ? { id, tool } : { id, tool, data: payload });
  }
  const activeTabId =
    typeof data.activeTabId === "string" && tabs.some((t) => t.id === data.activeTabId)
      ? data.activeTabId
      : (tabs[0]?.id ?? null);
  return { tabs, activeTabId };
}

/** Checks saved dock data; anything malformed returns `fallback`. */
export function validateDock(raw: unknown, fallback: DockState): DockState {
  if (!raw || typeof raw !== "object") return fallback;
  const data = raw as Record<string, unknown>;
  const invalid = singlePane("\u0000invalid");
  const layout = validatePaneLayout(data.layout, invalid);
  if (layout === invalid) return fallback;
  const rawGroups = (data.groups && typeof data.groups === "object" ? data.groups : {}) as Record<
    string,
    unknown
  >;
  const seen = new Set<string>();
  const groups: Record<string, DockGroup> = {};
  for (const id of paneIds(layout)) {
    const group = validGroup(rawGroups[id], seen);
    if (!group) return fallback;
    groups[id] = group;
  }
  return { layout, groups };
}
