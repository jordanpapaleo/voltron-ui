// The window frame: a full-height column (toolbar, then the body row). It
// shares one thing with its parts: whether the window is narrower than
// `collapseBelow`, in which case side panels hide.
import { createContext, type ReactNode, useContext } from "react";
import { useWindowWidth } from "./use-window-width";

const NarrowContext = createContext(false);

/** True inside an `AppFrame` whose window is narrower than its `collapseBelow`. */
export function useFrameNarrow(): boolean {
  return useContext(NarrowContext);
}

function NarrowProvider({ below, children }: { below: number; children: ReactNode }) {
  const narrow = useWindowWidth() < below;
  return <NarrowContext.Provider value={narrow}>{children}</NarrowContext.Provider>;
}

export function AppFrame({
  collapseBelow,
  className = "",
  children,
}: {
  /** Window width (px) below which side panels hide. Omit to never hide them. */
  collapseBelow?: number;
  className?: string;
  children: ReactNode;
}) {
  const frame = (
    <div
      className={`vt-frame flex h-screen min-w-0 flex-col overflow-hidden bg-base-100 text-base-content ${className}`}
    >
      {children}
    </div>
  );
  if (collapseBelow === undefined) return frame;
  return <NarrowProvider below={collapseBelow}>{frame}</NarrowProvider>;
}

function Body({ className = "", children }: { className?: string; children: ReactNode }) {
  return (
    <div className={`flex min-h-0 min-w-0 flex-1 overflow-hidden ${className}`}>{children}</div>
  );
}

AppFrame.Body = Body;
