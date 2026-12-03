// The "+" menu: every tool the app offers. Arrow keys move, Enter picks,
// Escape closes and gives focus back to the button.
import { type ReactNode, useEffect, useRef, useState } from "react";
import { IconButton } from "../chrome/IconButton";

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
    menu.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menu.current?.contains(target) && !button.current?.contains(target)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  const pick = (tool: ToolMenuItem) => {
    if (tool.disabled) return;
    close();
    onPick(tool.id);
  };

  return (
    <div className="relative">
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
      {open && (
        <div
          ref={menu}
          role="menu"
          aria-label="Tools"
          className="vt-tool-menu absolute top-8 right-0 z-30 flex min-w-56 flex-col py-1"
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
        </div>
      )}
    </div>
  );
}
