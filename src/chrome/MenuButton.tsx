// A compact picker: a button showing the current choice that opens the shared
// menu (instead of a native <select>, whose pop-up DaisyUI leaves unstyled).
import { useRef, useState } from "react";
import { ContextMenu, type ContextMenuItem } from "./ContextMenu";
import { AngleDownIcon } from "./icons";

export interface MenuOption<T> {
  value: T;
  label: string;
  /** Options with a group are shown under that heading. */
  group?: string;
  /** A one-off action instead of a choice (e.g. "Sign in…"). */
  onSelect?: () => void;
}

function menuItems<T>(options: MenuOption<T>[], value: T, onChange: (v: T) => void) {
  const items: ContextMenuItem[] = [];
  let group: string | undefined;
  for (const o of options) {
    if (o.group && o.group !== group) {
      if (items.length > 0) items.push({ kind: "separator" });
      items.push({ kind: "header", label: o.group });
    }
    group = o.group;
    items.push({
      kind: "action",
      label: o.label,
      checked: o.onSelect ? undefined : o.value === value,
      onClick: () => (o.onSelect ? o.onSelect() : onChange(o.value)),
    });
  }
  return items;
}

export function MenuButton<T>({
  label,
  value,
  options,
  onChange,
  placeholder = "",
}: {
  label: string;
  value: T;
  options: MenuOption<T>[];
  onChange: (value: T) => void;
  /** Shown while no option matches `value`. */
  placeholder?: string;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const current = options.find((o) => !o.onSelect && o.value === value)?.label ?? placeholder;
  return (
    <>
      <button
        ref={ref}
        type="button"
        aria-label={`${label}: ${current}`}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        className="flex items-center gap-0.5 rounded-md px-2 py-1 text-[12px] hover:bg-base-200"
        onClick={() => {
          const r = ref.current?.getBoundingClientRect();
          // Open above the button: the composer sits at the bottom.
          setAt({
            x: r?.left ?? 0,
            y: Math.max(4, (r?.top ?? 0) - 8 - menuItems(options, value, onChange).length * 32),
          });
        }}
      >
        {current}
        <AngleDownIcon className="h-4 w-4 opacity-60" />
      </button>
      {at && (
        <ContextMenu
          x={at.x}
          y={at.y}
          onClose={() => setAt(null)}
          items={menuItems(options, value, onChange)}
        />
      )}
    </>
  );
}
