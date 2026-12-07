// Theme grid: a swatch card per theme, rendered in that theme's own colors.
import { SORTED_THEMES, type Theme } from "./themes";

export function ThemePicker({
  value,
  onChange,
  themes = SORTED_THEMES,
}: {
  value: string;
  onChange: (id: string) => void;
  /** Shown in this order; default every theme, light first, then by name. */
  themes?: Theme[];
}) {
  return (
    <div role="radiogroup" aria-label="Theme" className="grid grid-cols-3 gap-3">
      {themes.map((t) => (
        <label
          key={t.id}
          data-theme={t.id}
          className={`flex cursor-pointer flex-col gap-2 rounded-lg border bg-base-100 p-2 text-base-content ${
            value === t.id ? "border-primary ring-2 ring-primary" : "border-base-300"
          }`}
        >
          <input
            type="radio"
            name="vt-theme"
            className="sr-only"
            checked={value === t.id}
            aria-label={t.name}
            onChange={() => onChange(t.id)}
          />
          <span aria-hidden="true" className="flex h-12 overflow-hidden rounded bg-base-100">
            <span className="w-1/4 bg-base-200" />
            <span className="flex flex-1 flex-col justify-center gap-1 px-2">
              <span className="h-1.5 w-3/4 rounded bg-base-content/60" />
              <span className="h-2 w-8 rounded bg-primary" />
            </span>
          </span>
          <span className="text-[12px] font-medium">{t.name}</span>
        </label>
      ))}
    </div>
  );
}
