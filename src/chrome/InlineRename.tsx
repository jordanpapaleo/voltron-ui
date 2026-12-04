// A text field that replaces a row's label while renaming: Enter or blur
// saves (if non-empty and changed), Escape cancels.
import { useRef } from "react";

export function InlineRename({
  label,
  value,
  onSave,
  onDone,
}: {
  label: string;
  value: string;
  onSave: (next: string) => void;
  onDone: () => void;
}) {
  const finished = useRef(false);
  const finish = (save: boolean, next: string) => {
    if (finished.current) return;
    finished.current = true;
    const trimmed = next.trim();
    if (save && trimmed && trimmed !== value) onSave(trimmed);
    onDone();
  };
  return (
    <input
      aria-label={label}
      defaultValue={value}
      // biome-ignore lint/a11y/noAutofocus: the user just chose Rename
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      className="input input-xs w-full"
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(true, e.currentTarget.value);
        if (e.key === "Escape") {
          e.stopPropagation();
          finish(false, "");
        }
      }}
      onBlur={(e) => finish(true, e.currentTarget.value)}
    />
  );
}
