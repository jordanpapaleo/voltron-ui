// The window frame: a full-height column (toolbar, then the body row). It
// shares what its side panels need: the window width and how much room each
// side panel takes, so a panel can grow until the main area would drop below
// MAIN_MIN_WIDTH. Side panels never hide themselves: only the user closes them.
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";
import type { Side } from "./bounds";
import { useWindowWidth } from "./use-window-width";

/** The main area never shrinks below this when a side panel is resized. */
export const MAIN_MIN_WIDTH = 320;

interface FrameContextValue {
  /** Window width; Infinity outside a frame. */
  width: number;
  /** Room each side panel currently takes (panel + divider, or its rail). */
  occupied: Record<Side, number>;
  report: (side: Side, px: number) => void;
}

const FrameContext = createContext<FrameContextValue>({
  width: Number.POSITIVE_INFINITY,
  occupied: { left: 0, right: 0 },
  report: () => {},
});

/** The frame's sizing info, for side panels. */
export function useFrame(): FrameContextValue {
  return useContext(FrameContext);
}

export function AppFrame({
  className = "",
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const width = useWindowWidth();
  const [occupied, setOccupied] = useState<Record<Side, number>>({ left: 0, right: 0 });
  const report = useCallback(
    (side: Side, px: number) =>
      setOccupied((current) => (current[side] === px ? current : { ...current, [side]: px })),
    [],
  );
  const value = useMemo(() => ({ width, occupied, report }), [width, occupied, report]);
  return (
    <FrameContext.Provider value={value}>
      <div
        className={`vt-frame flex h-screen min-w-0 flex-col overflow-hidden bg-base-100 text-base-content ${className}`}
      >
        {children}
      </div>
    </FrameContext.Provider>
  );
}

function Body({ className = "", children }: { className?: string; children: ReactNode }) {
  return (
    <div className={`flex min-h-0 min-w-0 flex-1 overflow-hidden ${className}`}>{children}</div>
  );
}

AppFrame.Body = Body;
