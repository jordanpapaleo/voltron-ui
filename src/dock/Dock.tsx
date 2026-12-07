// Dock: a pane workspace whose panes are tab groups (Herdr tabs / VS Code
// editor groups). Each group has a tab strip, a "+" menu of the app's tools,
// and the shared pane actions. Tab content renders flat, keyed by tab id, so
// activating, moving or splitting a tab never remounts it.
import {
  isValidElement,
  type ReactElement,
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { IconButton } from "../chrome/IconButton";
import { type PaneControlSet, type PaneControls, resolveControls } from "../panes/context";
import { CloseIcon, CollapseIcon, ExpandIcon, SplitDownIcon, SplitRightIcon } from "../panes/icons";
import { computeRects, type Rect, resizeSplit } from "../panes/model";
import { PaneDivider } from "../panes/PaneDivider";
import { usePaneDrag } from "../panes/use-pane-drag";
import type { ToolDefinition } from "../tools/tool";
import { type DockStore, useDock } from "./dock-store";
import { contentSizedEdges, type DockState, type DockTab, separatorTouchesLocked } from "./model";
import { ToolMenu, type ToolMenuItem } from "./ToolMenu";
import { type TabDrop, useTabDrag } from "./use-tab-drag";

export interface DockTool extends ToolMenuItem {
  /** Allow several tabs of this tool; otherwise opening it again focuses its tab. */
  multiple?: boolean;
  /** A fixed window (see ToolDefinition.locked). */
  locked?: true;
  /** Its tab can't be closed and isn't offered in "+" (see ToolDefinition.pinned). */
  pinned?: true;
  /** A reusable tool draws its own tabs (see ToolDefinition); otherwise the Dock's children do. */
  render?: ToolDefinition["render"];
  onClose?: ToolDefinition["onClose"];
  confirmClose?: ToolDefinition["confirmClose"];
  confirmCloseTabs?: ToolDefinition["confirmCloseTabs"];
}

export interface DockTabProps {
  title: string;
  icon?: ReactNode;
  /** Small count or marker after the title (e.g. changed files). */
  badge?: ReactNode;
  /** Accessible name when title + badge don't say it well (e.g. "To do, 2 open"). */
  label?: string;
  /** Name of the tab's × button. Default "Close <title>". */
  closeLabel?: string;
  /** A preview tab (e.g. a file opened with one click): its title is in italics. */
  preview?: boolean;
  /** The tab was double-clicked (e.g. to keep a preview tab). */
  onDoubleClick?: () => void;
  /**
   * Small icon buttons for this tab's own window header, before the Dock's
   * controls (compact and full headers; the active tab's, in a multi-tab window).
   * Locked windows have no header, so none.
   */
  actions?: ReactNode;
  children: ReactNode;
}

/** Returned by Dock's render function for each tab; never rendered on its own. */
function Tab(_props: DockTabProps): null {
  return null;
}

export interface DockProps {
  dock: DockStore;
  /** The tools "+" offers: app tools, or reusable ToolDefinitions that render their own tabs. */
  tools: (DockTool | ToolDefinition)[];
  /** Draws tabs of tools without their own `render`. */
  children?: (tab: DockTab) => ReactElement<DockTabProps>;
  /** Shown in an empty group. */
  emptyState?: ReactNode;
  /** Extra buttons in every group header, before "+". */
  headerActions?: ReactNode;
  /**
   * Stacked windows (e.g. a left panel): a single-tab window in a vertical
   * stack shows a compact header (grip and group label) instead of a tab strip.
   */
  compact?: boolean;
  /** Header controls to show; all by default. Unavailable controls are always hidden. */
  controls?: PaneControls;
  className?: string;
}

const FULL: Rect = { x: 0, y: 0, width: 1, height: 1 };
/** Header heights: full tab strip, compact group label, locked (none). */
const HEADER = { full: 32, compact: 24, none: 0 } as const;
type HeaderKind = keyof typeof HEADER;
/** Gutter (4px) + border (1px) around each group's body. */
const INSET = 5;
const pct = (n: number) => `${n * 100}%`;

function readTab(element: ReactElement<DockTabProps> | null): DockTabProps {
  if (isValidElement(element) && element.type === Tab) return element.props;
  return { title: "Untitled", children: element };
}

function bodyStyle(rect: Rect, header: HeaderKind) {
  const top = HEADER[header];
  return {
    left: `calc(${pct(rect.x)} + ${INSET}px)`,
    top: `calc(${pct(rect.y)} + ${INSET + top}px)`,
    width: `calc(${pct(rect.width)} - ${INSET * 2}px)`,
    height: `calc(${pct(rect.height)} - ${INSET * 2 + top}px)`,
  };
}

export function Dock({
  dock,
  tools,
  children,
  emptyState,
  headerActions,
  compact = false,
  controls,
  className = "",
}: DockProps) {
  const shown = resolveControls(controls);
  const state = useDock(dock);
  const ref = useRef<HTMLDivElement>(null);
  const workspace = useCallback(() => ref.current, []);
  // A panel this change hid can't keep focus: WebKit doesn't focus a clicked
  // tab button, so keys would still reach the hidden tool (e.g. ⌃C a chat).
  // biome-ignore lint/correctness/useExhaustiveDependencies: after each dock change
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.closest("[hidden]")) active.blur();
  }, [state]);
  const toolById = new Map<string, DockTool>(tools.map((t) => [t.id, t]));
  // Locked windows: the store enforces them; a tool's own flag only hides more.
  const isLockedTool = (toolId: string) =>
    dock.isLocked(toolId) || toolById.get(toolId)?.locked === true;
  const lockedGroup = (groupId: string) =>
    state.groups[groupId]?.tabs.some((t) => isLockedTool(t.tool)) ?? false;
  // Pinned tabs: the store keeps them; a tool's own flag only hides more.
  const isPinnedTool = (toolId: string) =>
    dock.isPinned(toolId) || toolById.get(toolId)?.pinned === true;
  const isPinnedTab = (tab: DockTab) => isPinnedTool(tab.tool);
  // A divider drag in progress: drawn from this, committed to the store once
  // on release (so no store write, storage write or tool render per move).
  const [preview, setPreview] = useState<{
    splitId: string;
    index: number;
    delta: number;
  } | null>(null);
  // Locked windows at the top and bottom of the stack size to their content;
  // the other windows share the rest of the height by ratio.
  const savedEdges = contentSizedEdges(state, isLockedTool);
  const hasEdges = savedEdges.top.length + savedEdges.bottom.length > 0;
  // `rest` drops the top edge from the outer column: map its separators back.
  const realIndex = (splitId: string, index: number) =>
    hasEdges && splitId === state.layout.root.id ? index + savedEdges.top.length : index;
  // A divider moves in `rest`'s fractions. In the outer column with locked
  // edges, `rest` renormalized the retained windows' sizes, so convert back.
  const realDelta = (splitId: string, delta: number) => {
    const { root } = state.layout;
    if (!hasEdges || root.type !== "split" || splitId !== root.id) return delta;
    const retained = root.sizes
      .slice(savedEdges.top.length, root.sizes.length - savedEdges.bottom.length)
      .reduce((a, b) => a + b, 0);
    return delta * retained;
  };
  const shownState = preview
    ? {
        ...state,
        layout: resizeSplit(
          state.layout,
          preview.splitId,
          realIndex(preview.splitId, preview.index),
          realDelta(preview.splitId, preview.delta),
        ),
      }
    : state;
  const edges = preview ? contentSizedEdges(shownState, isLockedTool) : savedEdges;
  const { rest } = edges;
  const { panes: groupRects, dividers } = useMemo(
    () => (rest ? computeRects(rest) : { panes: [], dividers: [] }),
    [rest],
  );
  const resizeGroups = (splitId: string, index: number, delta: number) =>
    dock.resizeGroups(splitId, realIndex(splitId, index), realDelta(splitId, delta));
  const previewGroups = (splitId: string, index: number, delta: number | null) =>
    setPreview(delta === null ? null : { splitId, index, delta });
  // Separators bordering a locked window are not drawn (and the store refuses them).
  const shownDividers = dividers.filter(
    (d) => !separatorTouchesLocked(state, d.splitId, realIndex(d.splitId, d.index), isLockedTool),
  );
  const several = groupRects.length + edges.top.length + edges.bottom.length > 1;
  const maximized = state.layout.maximizedId;
  const rectOf = (groupId: string) =>
    maximized === groupId ? FULL : (groupRects.find((g) => g.id === groupId)?.rect ?? FULL);
  const contentSized = new Set([...edges.top, ...edges.bottom]);

  const headerOf = (groupId: string): HeaderKind => {
    if (lockedGroup(groupId)) return "none";
    const stacked = hasEdges || rectOf(groupId).height < 1;
    return compact && stacked && state.groups[groupId]?.tabs.length === 1 ? "compact" : "full";
  };
  const offered = tools.filter(
    (t) => !t.locked && !dock.isLocked(t.id) && !t.pinned && !dock.isPinned(t.id),
  );

  const groupDrag = usePaneDrag((groupId, target) => {
    if (!lockedGroup(target.targetId)) dock.moveGroup(groupId, target.targetId, target.edge);
  });
  const drag = useTabDrag((tabId, drop: TabDrop) => {
    if (lockedGroup(drop.groupId)) return;
    if (drop.kind === "strip" || drop.edge === "center") dock.moveTab(tabId, drop.groupId);
    else dock.splitTab(tabId, drop.edge, drop.groupId);
  });

  // Every tab's strip entry and content, rendered once (by its tool, or the
  // Dock's children). Memoized on the dock state, so a divider preview (which
  // only re-renders the Dock) does not re-render any tool.
  const views = useMemo(() => {
    const byId = new Map<string, DockTool>(tools.map((t) => [t.id, t]));
    const map = new Map<string, DockTabProps>();
    for (const group of Object.values(state.groups)) {
      for (const tab of group.tabs) {
        const tool = byId.get(tab.tool);
        const element = tool?.render
          ? tool.render(tab, {
              setData: (data) => dock.setTabData(tab.id, data),
              dock,
              restored: dock.wasRestored(tab.id),
            })
          : (children?.(tab) ?? null);
        map.set(tab.id, readTab(element));
      }
    }
    return map;
  }, [state, tools, children, dock]);
  // Closing tabs asks their tools first (e.g. unsaved edits), then tells them
  // (e.g. a terminal ends its session). Questions come one at a time (a tool
  // with confirmCloseTabs is asked once for all its tabs) and the first "no"
  // stops. Without a question it closes at once; after an awaited answer,
  // `close(true)` closes only the tabs that were asked about.
  const whenAllowed = (tabs: DockTab[], close: (afterAsking: boolean) => void) => {
    const asks: (() => boolean | Promise<boolean>)[] = [];
    const byTool = new Map<string, DockTab[]>();
    for (const tab of tabs) byTool.set(tab.tool, [...(byTool.get(tab.tool) ?? []), tab]);
    for (const [toolId, toolTabs] of byTool) {
      const tool = toolById.get(toolId);
      if (tool?.confirmCloseTabs) {
        const ask = tool.confirmCloseTabs.bind(tool);
        asks.push(() => ask(toolTabs));
      } else if (tool?.confirmClose) {
        const ask = tool.confirmClose.bind(tool);
        for (const tab of toolTabs) asks.push(() => ask(tab));
      }
    }
    for (let i = 0; i < asks.length; i++) {
      const answer = asks[i]();
      if (answer === false) return;
      if (answer === true) continue;
      const rest = asks.slice(i + 1);
      void (async () => {
        if (!(await answer)) return;
        for (const ask of rest) if (!(await ask())) return;
        close(true);
      })().catch(() => {});
      return;
    }
    close(false);
  };
  const tabById = (tabId: string) =>
    Object.values(dock.getState().groups)
      .flatMap((g) => g.tabs)
      .find((t) => t.id === tabId);
  const closeTab = (tabId: string) => {
    const found = tabById(tabId);
    if (found && isPinnedTab(found)) return;
    whenAllowed(found ? [found] : [], () => {
      if (found) toolById.get(found.tool)?.onClose?.(found);
      dock.closeTab(tabId);
    });
  };
  const closeGroup = (groupId: string) => {
    if (lockedGroup(groupId)) return;
    const all = state.groups[groupId]?.tabs ?? [];
    // A pinned tab stays: only the window's other tabs are asked about and closed.
    const pinnedHere = all.some(isPinnedTab);
    const tabs = all.filter((t) => !isPinnedTab(t));
    if (pinnedHere && tabs.length === 0) return;
    whenAllowed(tabs, (afterAsking) => {
      const now = (dock.getState().groups[groupId]?.tabs ?? []).filter((t) => !isPinnedTab(t));
      const unchanged = now.length === tabs.length && now.every((t, i) => t.id === tabs[i].id);
      if (!pinnedHere && (!afterAsking || unchanged)) {
        for (const tab of tabs) toolById.get(tab.tool)?.onClose?.(tab);
        dock.closeGroup(groupId);
        return;
      }
      // Tabs came or went while asking: close only those that were asked about.
      for (const tab of tabs) {
        if (!tabById(tab.id)) continue;
        toolById.get(tab.tool)?.onClose?.(tab);
        dock.closeTab(tab.id);
      }
    });
  };
  const pick = (groupId: string) => (toolId: string) => {
    const tool = toolById.get(toolId);
    if (tool && !tool.disabled) dock.openTool(tool, { groupId });
  };

  const workspaceBody = (
    <>
      {groupRects.map(({ id }) => (
        <GroupFrame
          key={id}
          id={id}
          state={state}
          rect={rectOf(id)}
          hidden={maximized !== null && maximized !== id}
          several={several}
          controls={shown}
          header={headerOf(id)}
          dock={dock}
          views={views}
          tools={offered}
          onPick={pick(id)}
          onCloseTab={closeTab}
          onCloseGroup={closeGroup}
          isPinnedTab={isPinnedTab}
          emptyState={emptyState}
          headerActions={headerActions}
          dragTarget={drag.dragging?.drop?.groupId === id ? drag.dragging.drop : null}
          groupDropEdge={
            groupDrag.dragging?.target?.targetId === id ? groupDrag.dragging.target.edge : null
          }
          onTabPointerDown={drag.start}
          onGripPointerDown={(event) => groupDrag.start(id, event)}
        />
      ))}
      {Object.entries(state.groups).flatMap(([groupId, group]) =>
        contentSized.has(groupId)
          ? []
          : group.tabs.map((tab) => {
              const view = views.get(tab.id);
              const visible =
                group.activeTabId === tab.id && (maximized === null || maximized === groupId);
              const header = headerOf(groupId);
              // A locked window has no tab to label its panel; its group's region names it.
              // Its body renders outside the frame, so it is marked "no drop" too.
              const panel =
                header === "none"
                  ? { "data-vt-no-drop": "" }
                  : { role: "tabpanel", "aria-labelledby": `vt-dock-tab-${tab.id}` };
              return (
                <div
                  key={tab.id}
                  id={`vt-dock-panel-${tab.id}`}
                  {...panel}
                  data-vt-dock-tab={tab.id}
                  hidden={!visible}
                  className="absolute z-[1] flex min-h-0 min-w-0 flex-col overflow-hidden"
                  style={bodyStyle(rectOf(groupId), header)}
                  onPointerDownCapture={() => dock.activateGroup(groupId)}
                  onFocusCapture={() => dock.activateGroup(groupId)}
                >
                  {view?.children}
                </div>
              );
            }),
      )}
      {maximized === null &&
        shownDividers.map((divider) => (
          <PaneDivider
            key={`${divider.splitId}:${divider.index}`}
            divider={divider}
            workspace={workspace}
            onResize={resizeGroups}
            onPreview={previewGroups}
          />
        ))}
    </>
  );

  if (!hasEdges) {
    return (
      <div ref={ref} data-vt-workspace className={`relative min-h-0 min-w-0 flex-1 ${className}`}>
        {workspaceBody}
      </div>
    );
  }
  const lockedFrame = (id: string) => (
    <ContentFrame key={id} id={id} state={state} views={views} hidden={maximized !== null} />
  );
  return (
    <div data-vt-dock-stack className={`flex min-h-0 min-w-0 flex-1 flex-col ${className}`}>
      {edges.top.map(lockedFrame)}
      <div ref={ref} data-vt-workspace className="relative min-h-0 min-w-0 flex-1">
        {workspaceBody}
      </div>
      {edges.bottom.map(lockedFrame)}
    </div>
  );
}

Dock.Tab = Tab;

/**
 * A locked window that sizes to its content: in flow, no header or controls,
 * never a drop target. Locked windows never move, so its content renders here
 * rather than flat with the other tabs.
 */
function ContentFrame({
  id,
  state,
  views,
  hidden,
}: {
  id: string;
  state: DockState;
  views: Map<string, DockTabProps>;
  hidden: boolean;
}) {
  const group = state.groups[id];
  if (!group) return null;
  const activeTitle = group.activeTabId ? views.get(group.activeTabId)?.title : undefined;
  return (
    <div
      data-vt-dock-group={id}
      data-vt-pane={id}
      data-vt-no-drop=""
      data-vt-dock-header="none"
      data-vt-dock-size="content"
      hidden={hidden}
      className="shrink-0 p-1"
    >
      <section
        aria-label={activeTitle ?? "Empty group"}
        className="vt-pane flex min-h-0 min-w-0 flex-col"
      >
        {group.tabs.map((tab) => (
          <div
            key={tab.id}
            id={`vt-dock-panel-${tab.id}`}
            data-vt-dock-tab={tab.id}
            hidden={group.activeTabId !== tab.id}
            className="flex min-h-0 min-w-0 flex-col overflow-hidden"
          >
            {views.get(tab.id)?.children}
          </div>
        ))}
      </section>
    </div>
  );
}

/**
 * A window's own actions, then a thin divider, so they never read as part of
 * the Dock's controls (its "+" especially).
 */
function TabActions({ actions }: { actions: ReactNode }) {
  if (actions === undefined || actions === null || actions === false) return null;
  return (
    <>
      <div data-vt-dock-actions="" className="vt-dock-actions">
        {actions}
      </div>
      <span data-vt-dock-divider="" aria-hidden="true" className="vt-dock-divider" />
    </>
  );
}

function GripIcon() {
  return (
    <svg width="12" height="14" viewBox="0 0 12 14" fill="currentColor" aria-hidden="true">
      <circle cx="3.5" cy="3" r="1.2" />
      <circle cx="8.5" cy="3" r="1.2" />
      <circle cx="3.5" cy="7" r="1.2" />
      <circle cx="8.5" cy="7" r="1.2" />
      <circle cx="3.5" cy="11" r="1.2" />
      <circle cx="8.5" cy="11" r="1.2" />
    </svg>
  );
}

function GroupFrame({
  id,
  state,
  rect,
  hidden,
  several,
  controls,
  header,
  dock,
  views,
  tools,
  onPick,
  emptyState,
  headerActions,
  dragTarget,
  groupDropEdge,
  onTabPointerDown,
  onGripPointerDown,
  onCloseTab,
  onCloseGroup,
  isPinnedTab,
}: {
  id: string;
  state: DockState;
  rect: Rect;
  hidden: boolean;
  several: boolean;
  controls: Required<PaneControlSet>;
  header: HeaderKind;
  dock: DockStore;
  views: Map<string, DockTabProps>;
  tools: DockTool[];
  onPick: (toolId: string) => void;
  emptyState?: ReactNode;
  headerActions?: ReactNode;
  dragTarget: TabDrop | null;
  groupDropEdge: string | null;
  onTabPointerDown: (tabId: string, event: React.PointerEvent<HTMLElement>) => void;
  onGripPointerDown: (event: React.PointerEvent<HTMLElement>) => void;
  onCloseTab: (tabId: string) => void;
  onCloseGroup: (groupId: string) => void;
  isPinnedTab: (tab: DockTab) => boolean;
}) {
  const group = state.groups[id];
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  if (!group) return null;
  const isMax = state.layout.maximizedId === id;
  const canSplit = group.tabs.length > 1 && group.activeTabId !== null;
  const step = (delta: number) => {
    const index = group.tabs.findIndex((t) => t.id === group.activeTabId);
    const next = group.tabs[(index + delta + group.tabs.length) % group.tabs.length];
    if (!next) return;
    dock.activateTab(next.id);
    tabRefs.current[next.id]?.focus();
  };
  const activeTitle = group.activeTabId ? views.get(group.activeTabId)?.title : undefined;
  const locked = header === "none";
  const only = group.tabs.length === 1 ? group.tabs[0] : null;
  const onlyView = only ? views.get(only.id) : undefined;
  const activeActions = group.activeTabId ? views.get(group.activeTabId)?.actions : undefined;
  // Close group does something only when the window has a tab that can close.
  const closable = group.tabs.filter((t) => !isPinnedTab(t)).length;
  const fullHeader = (
    <header className="vt-pane-header flex h-8 shrink-0 items-center gap-1 pr-1">
      {controls.grip && (
        <IconButton
          size="sm"
          label="Move group"
          title="Drag to move this group"
          className="vt-dock-grip ml-0.5"
          data-vt-drag-handle
          onPointerDown={onGripPointerDown}
        >
          <GripIcon />
        </IconButton>
      )}
      <div
        role="tablist"
        aria-label="Tabs"
        data-vt-dock-strip={id}
        className="flex h-full min-w-0 flex-1 items-stretch overflow-x-auto"
      >
        {group.tabs.map((tab) => {
          const view = views.get(tab.id);
          const selected = group.activeTabId === tab.id;
          return (
            <div key={tab.id} className="vt-dock-tab" data-selected={selected}>
              <button
                ref={(el) => {
                  tabRefs.current[tab.id] = el;
                }}
                type="button"
                role="tab"
                id={`vt-dock-tab-${tab.id}`}
                aria-controls={`vt-dock-panel-${tab.id}`}
                aria-selected={selected}
                aria-label={view?.label}
                tabIndex={selected ? 0 : -1}
                className="flex min-w-0 items-center gap-1.5"
                data-preview={view?.preview ? "true" : undefined}
                onClick={() => dock.activateTab(tab.id)}
                onDoubleClick={view?.onDoubleClick}
                onPointerDown={(event) => onTabPointerDown(tab.id, event)}
                onKeyDown={(event) => {
                  if (event.key === "ArrowRight") step(1);
                  if (event.key === "ArrowLeft") step(-1);
                }}
              >
                {view?.icon}
                <span className={`truncate ${view?.preview ? "italic" : ""}`}>{view?.title}</span>
                {view?.badge !== undefined && view.badge !== null && (
                  <span className="vt-dock-badge">{view.badge}</span>
                )}
              </button>
              {controls.close && !isPinnedTab(tab) && (
                <IconButton
                  size="sm"
                  label={view?.closeLabel ?? `Close ${view?.title ?? "tab"}`}
                  className="vt-dock-tab-close"
                  onClick={() => onCloseTab(tab.id)}
                >
                  <CloseIcon />
                </IconButton>
              )}
            </div>
          );
        })}
      </div>
      <TabActions actions={activeActions} />
      {headerActions}
      {controls.add && <ToolMenu tools={tools} onPick={onPick} />}
      {controls.split && canSplit && (
        <>
          <IconButton
            size="sm"
            label="Split right"
            onClick={() => group.activeTabId && dock.splitTab(group.activeTabId, "right")}
          >
            <SplitRightIcon />
          </IconButton>
          <IconButton
            size="sm"
            label="Split down"
            onClick={() => group.activeTabId && dock.splitTab(group.activeTabId, "bottom")}
          >
            <SplitDownIcon />
          </IconButton>
        </>
      )}
      {controls.maximize && (several || isMax) && (
        <IconButton
          size="sm"
          label={isMax ? "Collapse group" : "Expand group"}
          onClick={() => dock.toggleMaximizeGroup(id)}
        >
          {isMax ? <CollapseIcon /> : <ExpandIcon />}
        </IconButton>
      )}
      {controls.close && (closable > 0 || (several && group.tabs.length === 0)) && (
        <IconButton size="sm" label="Close group" onClick={() => onCloseGroup(id)}>
          <CloseIcon />
        </IconButton>
      )}
    </header>
  );
  // A single-tab window in a stack: the grip (moves the window, like the full
  // header's), then its title as a group label, dragged like a tab.
  const compactHeader = only && (
    <header
      data-vt-dock-compact
      className="vt-pane-header flex h-6 shrink-0 items-center gap-1 pr-1"
    >
      {controls.grip && (
        <IconButton
          size="sm"
          label="Move group"
          title="Drag to move this group"
          className="vt-dock-grip ml-0.5"
          data-vt-drag-handle
          onPointerDown={onGripPointerDown}
        >
          <GripIcon />
        </IconButton>
      )}
      <div
        role="tablist"
        aria-label="Tabs"
        data-vt-dock-strip={id}
        className="flex h-full min-w-0 flex-1 items-stretch"
      >
        <button
          type="button"
          role="tab"
          id={`vt-dock-tab-${only.id}`}
          aria-controls={`vt-dock-panel-${only.id}`}
          aria-selected
          aria-label={onlyView?.label}
          className="vt-dock-label flex min-w-0 items-center gap-1.5"
          data-preview={onlyView?.preview ? "true" : undefined}
          onClick={() => dock.activateTab(only.id)}
          onDoubleClick={onlyView?.onDoubleClick}
          onPointerDown={(event) => onTabPointerDown(only.id, event)}
        >
          {onlyView?.icon}
          <span className={`truncate ${onlyView?.preview ? "italic" : ""}`}>{onlyView?.title}</span>
          {onlyView?.badge !== undefined && onlyView.badge !== null && (
            <span className="vt-dock-badge">{onlyView.badge}</span>
          )}
        </button>
      </div>
      <TabActions actions={onlyView?.actions} />
      {headerActions}
      {controls.add && <ToolMenu tools={tools} onPick={onPick} />}
      {controls.maximize && (several || isMax) && (
        <IconButton
          size="sm"
          label={isMax ? "Collapse group" : "Expand group"}
          onClick={() => dock.toggleMaximizeGroup(id)}
        >
          {isMax ? <CollapseIcon /> : <ExpandIcon />}
        </IconButton>
      )}
      {controls.close && !isPinnedTab(only) && (
        <IconButton
          size="sm"
          label={onlyView?.closeLabel ?? `Close ${onlyView?.title ?? "tab"}`}
          onClick={() => onCloseTab(only.id)}
        >
          <CloseIcon />
        </IconButton>
      )}
    </header>
  );
  return (
    <div
      data-vt-dock-group={id}
      data-vt-pane={id}
      data-vt-no-drop={locked ? "" : undefined}
      data-vt-dock-header={header}
      hidden={hidden}
      className="absolute p-1"
      style={{
        left: pct(rect.x),
        top: pct(rect.y),
        width: pct(rect.width),
        height: pct(rect.height),
      }}
    >
      <section
        aria-label={activeTitle ?? "Empty group"}
        className="vt-pane flex h-full min-h-0 min-w-0 flex-col"
        onPointerDownCapture={() => dock.activateGroup(id)}
      >
        {locked ? null : header === "compact" ? compactHeader : fullHeader}
        <div className="flex min-h-0 flex-1 items-center justify-center text-sm opacity-60">
          {group.tabs.length === 0 && (emptyState ?? "Open a tool with +")}
        </div>
      </section>
      {!locked && groupDropEdge && (
        <div aria-hidden="true" className={`vt-pane-drop vt-pane-drop-${groupDropEdge}`} />
      )}
      {!locked && dragTarget?.kind === "group" && (
        <div aria-hidden="true" className={`vt-pane-drop vt-pane-drop-${dragTarget.edge}`} />
      )}
      {!locked && dragTarget?.kind === "strip" && (
        <div aria-hidden="true" className="vt-pane-drop vt-pane-drop-strip" />
      )}
    </div>
  );
}
