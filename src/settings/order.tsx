// One Settings order for every app: General first, then the sections every app
// shares, then the app's own in the order it gives them.
import type { ToolSettings } from "../tools/tool";
import { ThemePicker } from "./ThemePicker";
import type { Theme } from "./themes";

/** The common sections, by section id, in the order every app shows them. */
export const COMMON_SETTINGS_ORDER = [
  "general",
  "typography",
  "themes",
  "models",
  "terminal",
] as const;

/**
 * Orders Settings sections: General, then Typography, Themes, Models and
 * Terminal (those present), then every other section in the order given.
 * Returns a new array. Pass `idOf` for items whose id isn't `.id`.
 */
export function orderSettingsSections<T>(
  sections: T[],
  idOf: (section: T) => string = (section) => (section as { id: string }).id,
): T[] {
  const rank = (section: T) => {
    const index = (COMMON_SETTINGS_ORDER as readonly string[]).indexOf(idOf(section));
    return index === -1 ? COMMON_SETTINGS_ORDER.length : index;
  };
  // Array.prototype.sort is stable, so the app's own keep their order.
  return [...sections].sort((a, b) => rank(a) - rank(b));
}

export function PaletteIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <circle cx="13.5" cy="6.5" r=".5" fill="currentColor" />
      <circle cx="17.5" cy="10.5" r=".5" fill="currentColor" />
      <circle cx="8.5" cy="7.5" r=".5" fill="currentColor" />
      <circle cx="6.5" cy="12.5" r=".5" fill="currentColor" />
      <path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z" />
    </svg>
  );
}

/**
 * The Themes section around ThemePicker. The app still owns where the choice
 * is saved: build it during render with the current value.
 */
export function themesSettingsSection({
  value,
  onChange,
  themes,
}: {
  value: string;
  onChange: (id: string) => void;
  themes?: Theme[];
}): ToolSettings {
  return {
    id: "themes",
    label: "Themes",
    icon: <PaletteIcon />,
    render: () => <ThemePicker value={value} onChange={onChange} themes={themes} />,
  };
}
