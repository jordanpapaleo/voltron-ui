// The "+" menu: every tool the app offers. Arrow keys move, Enter picks,
// Escape closes and gives focus back to the button. The menu renders in a
// portal on <body> at a fixed position measured from the button, so a window's
// rounded, overflow-hidden card never clips it; it flips above the button and
// clamps into the viewport when there's no room.
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconButton } from "../chrome/IconButton";

/** Space between the button and the menu, and the menu and the viewport edge. */
const GAP = 4;
const MARGIN = 4;

interface Box {
  top: number;
  bottom: number;
  right: number;
}

/**
 * Where the menu goes: below the trigger with right edges aligned; above it
 * when it doesn't fit below and does above; always inside the viewport.
 */
export function placeMenu(
  trigger: Box,
  menu: { width: number; height: number },
  viewport: { width: number; height: number },
): { top: number; left: number } {
  const below = trigger.bottom + GAP;
  const above = trigger.top - GAP - menu.height;
  const fitsBelow = below + menu.height <= viewport.height - MARGIN;
  let top = fitsBelow || above < MARGIN ? below : above;
  top = Math.max(MARGIN, Math.min(top, viewport.height - MARGIN - menu.height));
  const left = Math.max(
    MARGIN,
    Math.min(trigger.right - menu.width, viewport.width - MARGIN - menu.width),
  );
  return { top, left };
}

export interface ToolMenuItem {
  id: string;
  label: string;
  icon?: ReactNode;
  /** Shortcut hint shown on the right. */
  shortcut?: string;
  /** Why it can't be opened right now; shown greyed with this reason. */
  disabled?: string;
}

function PlusIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function ToolMenu({
  tools,
  onPick,
}: {
  tools: ToolMenuItem[];
  onPick: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const items = () =>
    Array.from(menu.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []);

  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menu.current?.contains(target) && !button.current?.contains(target)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  // Measure after render (before paint), and again when the window resizes or
  // anything scrolls, so the menu stays on its button.
  useLayoutEffect(() => {
    if (!open) {
      setAt(null);
      return;
    }
    const place = () => {
      const trigger = button.current?.getBoundingClientRect();
      const box = menu.current?.getBoundingClientRect();
      if (!trigger || !box) return;
      setAt(
        placeMenu(
          trigger,
          { width: box.width, height: box.height },
          { width: window.innerWidth, height: window.innerHeight },
        ),
      );
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  // Focus the first item once the menu is placed: until then it is
  // visibility:hidden, which can't take focus in a browser.
  const placed = at !== null;
  useEffect(() => {
    if (open && placed) menu.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
  }, [open, placed]);

  const pick = (tool: ToolMenuItem) => {
    if (tool.disabled) return;
    close();
    onPick(tool.id);
  };

  return (
    <div>
      <IconButton
        ref={button}
        size="sm"
        label="Add tool"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <PlusIcon />
      </IconButton>
      {open &&
        createPortal(
          <div
            ref={menu}
            role="menu"
            aria-label="Tools"
            data-vt-tool-menu=""
            className="vt-tool-menu z-50 flex min-w-56 flex-col py-1"
            style={{
              position: "fixed",
              top: at?.top ?? 0,
              left: at?.left ?? 0,
              visibility: at ? undefined : "hidden",
            }}
            onKeyDown={(event) => {
              const list = items();
              const index = list.indexOf(document.activeElement as HTMLElement);
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const step = event.key === "ArrowDown" ? 1 : -1;
                list[(index + step + list.length) % list.length]?.focus();
              } else if (event.key === "Escape") {
                event.preventDefault();
                close();
              } else if (event.key === "Tab") {
                // The menu lives on <body>: Tab returns to the button rather than
                // jumping to the end of the page.
                event.preventDefault();
                close();
              }
            }}
          >
            {tools.map((tool) => (
              <button
                key={tool.id}
                type="button"
                role="menuitem"
                aria-disabled={tool.disabled ? "true" : undefined}
                className="vt-tool-menu-item"
                onClick={() => pick(tool)}
              >
                {tool.icon}
                <span className="flex-1 text-left">{tool.label}</span>
                {tool.disabled ? (
                  <span className="text-[11px] opacity-60">{tool.disabled}</span>
                ) : (
                  tool.shortcut && <span className="text-[11px] opacity-60">{tool.shortcut}</span>
                )}
              </button>
            ))}
            {tools.length === 0 && <p className="px-3 py-2 text-xs opacity-60">No tools yet</p>}
          </div>,
          document.body,
        )}
    </div>
  );
}
