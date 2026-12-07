// The center workspace: draws the layout tree with one frame per pane.
// Panes render flat, keyed by id, and are absolutely positioned, so moving or
// splitting never remounts their content.
import { type ReactNode, useCallback, useMemo, useRef, useState } from "react";
import { PaneContext, type PaneContextValue, type PaneControls, resolveControls } from "./context";
import { computeRects, type Direction, type Rect, resizeSplit } from "./model";
import { PaneDivider } from "./PaneDivider";
import type { PaneLayout } from "./pane-layout";
import { usePaneLayout } from "./pane-layout";
import { usePaneDrag } from "./use-pane-drag";

export interface PaneWorkspaceProps {
  layout: PaneLayout;
  /** Usually a `<Pane>` for the given pane id. */
  children: (paneId: string) => ReactNode;
  /** Returns the new pane's id, or null to decline. Without it, splitting is off. */
  onSplit?: (paneId: string, direction: Direction) => string | null;
  /** Header controls to show; all by default. `"none"` hides them (the title stays). */
  controls?: PaneControls;
  className?: string;
}

const FULL: Rect = { x: 0, y: 0, width: 1, height: 1 };
const pct = (n: number) => `${n * 100}%`;

export function PaneWorkspace({
  layout,
  children,
  onSplit,
  controls,
  className = "",
}: PaneWorkspaceProps) {
  const saved = usePaneLayout(layout);
  // A divider drag in progress: drawn from this, committed once on release.
  const [preview, setPreview] = useState<{
    splitId: string;
    index: number;
    delta: number;
  } | null>(null);
  const state = preview ? resizeSplit(saved, preview.splitId, preview.index, preview.delta) : saved;
  const ref = useRef<HTMLDivElement>(null);
  const { panes, dividers } = useMemo(() => computeRects(state.root), [state.root]);
  const several = panes.length > 1;
  const drag = usePaneDrag((id, target) => layout.move(id, target.targetId, target.edge));
  const workspace = useCallback(() => ref.current, []);

  const contextFor = (id: string): PaneContextValue => ({
    id,
    controls: resolveControls(controls),
    several,
    maximized: state.maximizedId === id,
    canSplit: !!onSplit,
    split: (direction) => {
      const newId = onSplit?.(id, direction);
      if (newId) layout.split(id, direction, newId);
    },
    close: () => layout.close(id),
    toggleMaximize: () => layout.toggleMaximize(id),
    activate: () => layout.setActive(id),
    startDrag: (event) => drag.start(id, event),
  });

  return (
    <div ref={ref} data-vt-workspace className={`relative min-h-0 min-w-0 flex-1 ${className}`}>
      {panes.map(({ id, rect: tree }) => {
        const hidden = state.maximizedId !== null && state.maximizedId !== id;
        const rect = state.maximizedId === id ? FULL : tree;
        const target = drag.dragging?.target?.targetId === id ? drag.dragging.target : null;
        return (
          <div
            key={id}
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
            <PaneContext.Provider value={contextFor(id)}>{children(id)}</PaneContext.Provider>
            {target && (
              <div aria-hidden="true" className={`vt-pane-drop vt-pane-drop-${target.edge}`} />
            )}
          </div>
        );
      })}
      {state.maximizedId === null &&
        dividers.map((divider) => (
          <PaneDivider
            key={`${divider.splitId}:${divider.index}`}
            divider={divider}
            workspace={workspace}
            onResize={layout.resize}
            onPreview={(splitId, index, delta) =>
              setPreview(delta === null ? null : { splitId, index, delta })
            }
          />
        ))}
    </div>
  );
}
