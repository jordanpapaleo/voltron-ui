// Dock: a pane workspace whose panes are tab groups (Herdr tabs / VS Code
// editor groups). Each group has a tab strip, a "+" menu of the app's tools,
// and the shared pane actions. Tab content renders flat, keyed by tab id, so
// activating, moving or splitting a tab never remounts it.
import {
  isValidElement,
  type ReactElement,
  type ReactNode,
  useCallback,
  useMemo,
  useRef,
} from "react";
import { IconButton } from "../chrome/IconButton";
import { CloseIcon, CollapseIcon, ExpandIcon, SplitDownIcon, SplitRightIcon } from "../panes/icons";
import { computeRects, type Rect } from "../panes/model";
import { PaneDivider } from "../panes/PaneDivider";
import { usePaneDrag } from "../panes/use-pane-drag";
import type { ToolDefinition } from "../tools/tool";
import { type DockStore, useDock } from "./dock-store";
import type { DockState, DockTab } from "./model";
import { ToolMenu, type ToolMenuItem } from "./ToolMenu";
import { type TabDrop, useTabDrag } from "./use-tab-drag";

export interface DockTool extends ToolMenuItem {
  /** Allow several tabs of this tool; otherwise opening it again focuses its tab. */
  multiple?: boolean;
  /** A reusable tool draws its own tabs (see ToolDefinition); otherwise the Dock's children do. */
  render?: ToolDefinition["render"];
  onClose?: ToolDefinition["onClose"];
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
  className?: string;
}

const FULL: Rect = { x: 0, y: 0, width: 1, height: 1 };
const HEADER = 32;
/** Gutter (4px) + border (1px) around each group's body. */
const INSET = 5;
const pct = (n: number) => `${n * 100}%`;

function readTab(element: ReactElement<DockTabProps> | null): DockTabProps {
  if (isValidElement(element) && element.type === Tab) return element.props;
  return { title: "Untitled", children: element };
}

function bodyStyle(rect: Rect) {
  return {
    left: `calc(${pct(rect.x)} + ${INSET}px)`,
    top: `calc(${pct(rect.y)} + ${INSET + HEADER}px)`,
    width: `calc(${pct(rect.width)} - ${INSET * 2}px)`,
    height: `calc(${pct(rect.height)} - ${INSET * 2 + HEADER}px)`,
  };
}

export function Dock({
  dock,
  tools,
  children,
  emptyState,
  headerActions,
  className = "",
}: DockProps) {
  const state = useDock(dock);
  const ref = useRef<HTMLDivElement>(null);
  const workspace = useCallback(() => ref.current, []);
  const { panes: groupRects, dividers } = useMemo(
    () => computeRects(state.layout.root),
    [state.layout.root],
  );
  const several = groupRects.length > 1;
  const maximized = state.layout.maximizedId;
  const rectOf = (groupId: string) =>
    maximized === groupId ? FULL : (groupRects.find((g) => g.id === groupId)?.rect ?? FULL);

  const groupDrag = usePaneDrag((groupId, target) =>
    dock.moveGroup(groupId, target.targetId, target.edge),
  );
  const drag = useTabDrag((tabId, drop: TabDrop) => {
    if (drop.kind === "strip" || drop.edge === "center") dock.moveTab(tabId, drop.groupId);
    else dock.splitTab(tabId, drop.edge, drop.groupId);
  });

  const toolById = new Map<string, DockTool>(tools.map((t) => [t.id, t]));
  // Every tab's strip entry and content, rendered once (by its tool, or the Dock's children).
  const views = new Map<string, DockTabProps>();
  for (const group of Object.values(state.groups)) {
    for (const tab of group.tabs) {
      const tool = toolById.get(tab.tool);
      const element = tool?.render
        ? tool.render(tab, { setData: (data) => dock.setTabData(tab.id, data) })
        : (children?.(tab) ?? null);
      views.set(tab.id, readTab(element));
    }
  }
  // Closing tabs tells their tools (e.g. a terminal ends its session).
  const closeTab = (tabId: string) => {
    const found = Object.values(state.groups)
      .flatMap((g) => g.tabs)
      .find((t) => t.id === tabId);
    if (found) toolById.get(found.tool)?.onClose?.(found);
    dock.closeTab(tabId);
  };
  const closeGroup = (groupId: string) => {
    for (const tab of state.groups[groupId]?.tabs ?? []) toolById.get(tab.tool)?.onClose?.(tab);
    dock.closeGroup(groupId);
  };
  const pick = (groupId: string) => (toolId: string) => {
    const tool = toolById.get(toolId);
    if (tool && !tool.disabled) dock.openTool(tool, { groupId });
  };

  return (
    <div ref={ref} data-vt-workspace className={`relative min-h-0 min-w-0 flex-1 ${className}`}>
      {groupRects.map(({ id }) => (
        <GroupFrame
          key={id}
          id={id}
          state={state}
          rect={rectOf(id)}
          hidden={maximized !== null && maximized !== id}
          several={several}
          dock={dock}
          views={views}
          tools={tools}
          onPick={pick(id)}
          onCloseTab={closeTab}
          onCloseGroup={closeGroup}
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
        group.tabs.map((tab) => {
          const view = views.get(tab.id);
          const visible =
            group.activeTabId === tab.id && (maximized === null || maximized === groupId);
          return (
            <div
              key={tab.id}
              id={`vt-dock-panel-${tab.id}`}
              role="tabpanel"
              aria-labelledby={`vt-dock-tab-${tab.id}`}
              data-vt-dock-tab={tab.id}
              hidden={!visible}
              className="absolute z-[1] flex min-h-0 min-w-0 flex-col overflow-hidden"
              style={bodyStyle(rectOf(groupId))}
              onPointerDownCapture={() => dock.activateGroup(groupId)}
              onFocusCapture={() => dock.activateGroup(groupId)}
            >
              {view?.children}
            </div>
          );
        }),
      )}
      {maximized === null &&
        dividers.map((divider) => (
          <PaneDivider
            key={`${divider.splitId}:${divider.index}`}
            divider={divider}
            workspace={workspace}
            onResize={dock.resizeGroups}
          />
        ))}
    </div>
  );
}

Dock.Tab = Tab;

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
}: {
  id: string;
  state: DockState;
  rect: Rect;
  hidden: boolean;
  several: boolean;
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
  return (
    <div
      data-vt-dock-group={id}
      data-vt-pane={id}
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
        <header className="vt-pane-header flex h-8 shrink-0 items-center gap-1 pr-1">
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
                    onClick={() => dock.activateTab(tab.id)}
                    onPointerDown={(event) => onTabPointerDown(tab.id, event)}
                    onKeyDown={(event) => {
                      if (event.key === "ArrowRight") step(1);
                      if (event.key === "ArrowLeft") step(-1);
                    }}
                  >
                    {view?.icon}
                    <span className="truncate">{view?.title}</span>
                    {view?.badge !== undefined && view.badge !== null && (
                      <span className="vt-dock-badge">{view.badge}</span>
                    )}
                  </button>
                  <IconButton
                    size="sm"
                    label={view?.closeLabel ?? `Close ${view?.title ?? "tab"}`}
                    className="vt-dock-tab-close"
                    onClick={() => onCloseTab(tab.id)}
                  >
                    <CloseIcon />
                  </IconButton>
                </div>
              );
            })}
          </div>
          {headerActions}
          <ToolMenu tools={tools} onPick={onPick} />
          <IconButton
            size="sm"
            label="Split right"
            disabled={!canSplit}
            onClick={() => group.activeTabId && dock.splitTab(group.activeTabId, "right")}
          >
            <SplitRightIcon />
          </IconButton>
          <IconButton
            size="sm"
            label="Split down"
            disabled={!canSplit}
            onClick={() => group.activeTabId && dock.splitTab(group.activeTabId, "bottom")}
          >
            <SplitDownIcon />
          </IconButton>
          <IconButton
            size="sm"
            label={isMax ? "Collapse group" : "Expand group"}
            disabled={!several && !isMax}
            onClick={() => dock.toggleMaximizeGroup(id)}
          >
            {isMax ? <CollapseIcon /> : <ExpandIcon />}
          </IconButton>
          <IconButton
            size="sm"
            label="Close group"
            disabled={!several && group.tabs.length === 0}
            onClick={() => onCloseGroup(id)}
          >
            <CloseIcon />
          </IconButton>
        </header>
        <div className="flex min-h-0 flex-1 items-center justify-center text-sm opacity-60">
          {group.tabs.length === 0 && (emptyState ?? "Open a tool with +")}
        </div>
      </section>
      {groupDropEdge && (
        <div aria-hidden="true" className={`vt-pane-drop vt-pane-drop-${groupDropEdge}`} />
      )}
      {dragTarget?.kind === "group" && (
        <div aria-hidden="true" className={`vt-pane-drop vt-pane-drop-${dragTarget.edge}`} />
      )}
      {dragTarget?.kind === "strip" && (
        <div aria-hidden="true" className="vt-pane-drop vt-pane-drop-strip" />
      )}
    </div>
  );
}
