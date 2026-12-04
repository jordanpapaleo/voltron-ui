// The narrow column shown when the left panel is closed. The app supplies the
// items (tiles, settings, expand); Spacer pushes later items to the bottom, and
// `footer` is a bordered bottom row matching SidePanel's footer.
import type { ReactNode } from "react";

export function IconRail({
  label = "Navigation rail",
  className = "",
  footer,
  children,
}: {
  label?: string;
  className?: string;
  /** A fixed bottom row (e.g. the Settings gear), with a top border like SidePanel's footer. */
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <nav
      aria-label={label}
      className={`vt-border relative flex w-[52px] shrink-0 flex-col items-center gap-1 border-r py-2 ${className}`}
    >
      {children}
      {footer != null && (
        <div
          data-vt-rail-footer
          className="vt-border mt-auto flex w-full flex-col items-center gap-1 border-t pt-2"
        >
          {footer}
        </div>
      )}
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
