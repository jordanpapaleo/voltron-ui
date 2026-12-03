// Dock: a pane layout whose panes are tab groups. Pure functions only.
// Group ids are the pane ids of the layout.
import {
  closePane,
  type Edge,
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

/** Removes an empty group from the layout, unless it's the only group. */
function dropIfEmpty(state: DockState, groupId: string): DockState {
  const group = state.groups[groupId];
  if (!group || group.tabs.length > 0 || groupIds(state).length <= 1) return state;
  const groups = { ...state.groups };
  delete groups[groupId];
  return { layout: closePane(state.layout, groupId), groups };
}

export function openTab(state: DockState, tab: DockTab, groupId?: string): DockState {
  const target = groupId ?? state.layout.activeId;
  const group = state.groups[target];
  if (!group || findTab(state, (t) => t.id === tab.id)) return state;
  const next = withGroup(state, target, { tabs: [...group.tabs, tab], activeTabId: tab.id });
  return { ...next, layout: setActive(next.layout, target) };
}

export function activateTab(state: DockState, tabId: string): DockState {
  const groupId = groupOf(state, tabId);
  if (!groupId) return state;
  const group = state.groups[groupId];
  if (group.activeTabId === tabId && state.layout.activeId === groupId) return state;
  const next = withGroup(state, groupId, { ...group, activeTabId: tabId });
  return { ...next, layout: setActive(next.layout, groupId) };
}

export function closeTab(state: DockState, tabId: string): DockState {
  const groupId = groupOf(state, tabId);
  if (!groupId) return state;
  return dropIfEmpty(withGroup(state, groupId, withoutTab(state.groups[groupId], tabId)), groupId);
}

export function moveTab(
  state: DockState,
  tabId: string,
  targetGroupId: string,
  index?: number,
): DockState {
  const sourceId = groupOf(state, tabId);
  const target = state.groups[targetGroupId];
  if (!sourceId || !target) return state;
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
  return sourceId === targetGroupId ? next : dropIfEmpty(next, sourceId);
}

/**
 * Moves a tab into a new group beside `targetGroupId` (default: its own group).
 * Splitting a tab out of its own group needs at least one other tab there; a
 * source group the tab leaves empty is removed.
 */
export function splitTab(
  state: DockState,
  tabId: string,
  edge: SplitEdge,
  newGroupId: string,
  targetGroupId?: string,
): DockState {
  const sourceId = groupOf(state, tabId);
  const targetId = targetGroupId ?? sourceId;
  if (!sourceId || !targetId || !state.groups[targetId] || state.groups[newGroupId]) return state;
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
  return sourceId === targetId ? next : dropIfEmpty(next, sourceId);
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
export function mergeGroup(state: DockState, sourceId: string, targetId: string): DockState {
  const source = state.groups[sourceId];
  const target = state.groups[targetId];
  if (!source || !target || sourceId === targetId) return state;
  const groups = { ...state.groups };
  delete groups[sourceId];
  groups[targetId] = {
    tabs: [...target.tabs, ...source.tabs],
    activeTabId: source.activeTabId ?? target.activeTabId,
  };
  const layout = closePane(state.layout, sourceId);
  return { layout: setActive(layout, targetId), groups };
}

export function closeGroup(state: DockState, groupId: string): DockState {
  if (!state.groups[groupId]) return state;
  return dropIfEmpty(withGroup(state, groupId, { tabs: [], activeTabId: null }), groupId);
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
