// The narrow column shown when the left panel is closed. The app supplies the
// items (tiles, settings, expand); Spacer pushes later items to the bottom.
import type { ReactNode } from "react";

export function IconRail({
  label = "Navigation rail",
  className = "",
  children,
}: {
  label?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <nav
      aria-label={label}
      className={`vt-border relative flex w-[52px] shrink-0 flex-col items-center gap-1 border-r py-2 ${className}`}
    >
      {children}
    </nav>
  );
}

function Spacer() {
  return <div className="flex-1" />;
}

function Divider() {
  return <div aria-hidden="true" className="my-1 h-px w-6 bg-base-300" />;
}

IconRail.Spacer = Spacer;
IconRail.Divider = Divider;
