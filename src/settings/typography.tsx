// Settings › Typography, shared by every app: font, text size and line height.
// Saved in localStorage ("voltron.typography") and applied as CSS variables on
// :root (`--vt-font-family`, `--vt-font-size`, `--vt-line-height`). Applying
// also sets `data-vt-typography` on :root, which opts the page into styles.css's
// typography rules (body text, `.vt-text` surfaces, chat prose).
import { useState } from "react";
import type { ToolSettings } from "../tools/tool";
import { SettingRange, SettingSelect } from "./controls";

export const TYPOGRAPHY_KEY = "voltron.typography";

/** The faces on offer. System and Mono follow the app's own sans and mono stacks. */
export const TYPOGRAPHY_FONTS = [
  {
    id: "system",
    label: "System",
    family: "var(--font-sans, ui-sans-serif, system-ui, sans-serif)",
  },
  {
    id: "serif",
    label: "Serif",
    family: 'Iowan Old Style, Palatino, "Palatino Linotype", Georgia, serif',
  },
  { id: "mono", label: "Mono", family: "var(--font-mono, ui-monospace, monospace)" },
] as const;

export type TypographyFont = (typeof TYPOGRAPHY_FONTS)[number]["id"];

export interface TypographyValues {
  font: TypographyFont;
  /** Pixels. */
  fontSize: number;
  /** Unitless multiple of the font size. */
  lineHeight: number;
}

export const TYPOGRAPHY_FONT_SIZE = { min: 12, max: 24, step: 1 } as const;
export const TYPOGRAPHY_LINE_HEIGHT = { min: 1.2, max: 2.2, step: 0.1 } as const;

export const DEFAULT_TYPOGRAPHY: TypographyValues = {
  font: "system",
  fontSize: 14,
  lineHeight: 1.6,
};

export interface TypographyOptions {
  /** The app's own defaults (what Restore Defaults goes back to). */
  defaults?: Partial<TypographyValues>;
  /**
   * Copies the app's old saved values the first time (nothing saved under
   * `voltron.typography` yet). Invalid values are dropped. Runs once: the
   * result, even an empty one, is saved.
   */
  migrateFrom?: () => Partial<TypographyValues> | null | undefined;
}

const isFont = (value: unknown): value is TypographyFont =>
  TYPOGRAPHY_FONTS.some((f) => f.id === value);

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const clampSize = (n: number) =>
  clamp(Math.round(n), TYPOGRAPHY_FONT_SIZE.min, TYPOGRAPHY_FONT_SIZE.max);
const clampLine = (n: number) =>
  clamp(Math.round(n * 10) / 10, TYPOGRAPHY_LINE_HEIGHT.min, TYPOGRAPHY_LINE_HEIGHT.max);
const isNumber = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/** Keeps only valid values (numbers clamped into range); anything else is dropped. */
export function validateTypography(value: unknown): Partial<TypographyValues> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const raw = value as Record<string, unknown>;
  const out: Partial<TypographyValues> = {};
  if (isFont(raw.font)) out.font = raw.font;
  if (isNumber(raw.fontSize)) out.fontSize = clampSize(raw.fontSize);
  if (isNumber(raw.lineHeight)) out.lineHeight = clampLine(raw.lineHeight);
  return out;
}

/** The options the app passed to applyTypography: the default for everything else. */
let configured: TypographyOptions = {};
const listeners = new Set<(values: TypographyValues) => void>();

function read(): Partial<TypographyValues> | null {
  try {
    const raw = localStorage.getItem(TYPOGRAPHY_KEY);
    return raw === null ? null : validateTypography(JSON.parse(raw));
  } catch {
    return {};
  }
}

const write = (values: Partial<TypographyValues>) =>
  localStorage.setItem(TYPOGRAPHY_KEY, JSON.stringify(values));

function withDefaults(defaults: Partial<TypographyValues> | undefined): TypographyValues {
  return { ...DEFAULT_TYPOGRAPHY, ...validateTypography(defaults ?? {}) };
}

/** The saved values over the defaults (the app's, as given to applyTypography). */
export function getTypography(defaults = configured.defaults): TypographyValues {
  return { ...withDefaults(defaults), ...(read() ?? {}) };
}

export const fontFamilyOf = (font: TypographyFont) =>
  (TYPOGRAPHY_FONTS.find((f) => f.id === font) ?? TYPOGRAPHY_FONTS[0]).family;

function apply(values: TypographyValues) {
  const root = document.documentElement;
  root.style.setProperty("--vt-font-family", fontFamilyOf(values.font));
  root.style.setProperty("--vt-font-size", `${values.fontSize}px`);
  root.style.setProperty("--vt-line-height", String(values.lineHeight));
  root.dataset.vtTypography = "";
  for (const l of listeners) l(values);
}

/**
 * Call at app boot, before the first render: runs `migrateFrom` once, then
 * applies the saved values (or the defaults) to :root. The options are
 * remembered as the defaults for the Settings section and Restore Defaults.
 */
export function applyTypography(options: TypographyOptions = {}): TypographyValues {
  configured = options;
  if (read() === null && options.migrateFrom) {
    let migrated: Partial<TypographyValues> = {};
    try {
      migrated = validateTypography(options.migrateFrom() ?? {});
    } catch {
      migrated = {};
    }
    write(migrated);
  }
  const values = getTypography();
  apply(values);
  return values;
}

/** Saves a change, applies it, and tells listeners. */
export function setTypography(
  patch: Partial<TypographyValues>,
  defaults = configured.defaults,
): TypographyValues {
  // Only what the user chose is saved, so the app's defaults can still change.
  write({ ...(read() ?? {}), ...validateTypography(patch) });
  const next = getTypography(defaults);
  apply(next);
  return next;
}

/** Restore Defaults: forgets the saved values (but never re-runs a migration). */
export function resetTypography(defaults = configured.defaults): TypographyValues {
  write({});
  const values = withDefaults(defaults);
  apply(values);
  return values;
}

/** Called after each change. */
export function onTypography(listener: (values: TypographyValues) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function TypographyIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <polyline points="4 7 4 4 20 4 20 7" />
      <line x1="9" y1="20" x2="15" y2="20" />
      <line x1="12" y1="4" x2="12" y2="20" />
    </svg>
  );
}

/** The Typography section's controls: font, size, line height, a preview, Restore Defaults. */
export function TypographySettings({
  defaults = configured.defaults,
}: {
  defaults?: Partial<TypographyValues>;
}) {
  const [values, setValues] = useState(() => getTypography(defaults));
  const update = (patch: Partial<TypographyValues>) => setValues(setTypography(patch, defaults));
  return (
    <>
      <SettingSelect
        label="Font"
        value={values.font}
        options={TYPOGRAPHY_FONTS.map((f) => ({ value: f.id, label: f.label }))}
        onChange={(font) => {
          if (isFont(font)) update({ font });
        }}
      />
      <SettingRange
        label="Font size"
        value={values.fontSize}
        min={TYPOGRAPHY_FONT_SIZE.min}
        max={TYPOGRAPHY_FONT_SIZE.max}
        step={TYPOGRAPHY_FONT_SIZE.step}
        onChange={(fontSize) => update({ fontSize })}
      />
      <SettingRange
        label="Line height"
        value={values.lineHeight}
        min={TYPOGRAPHY_LINE_HEIGHT.min}
        max={TYPOGRAPHY_LINE_HEIGHT.max}
        step={TYPOGRAPHY_LINE_HEIGHT.step}
        unit=""
        onChange={(lineHeight) => update({ lineHeight })}
      />
      <p
        data-testid="vt-typography-preview"
        className="vt-border w-full rounded-lg border bg-base-100 px-4 py-3 text-left"
        style={{
          fontFamily: "var(--vt-font-family)",
          fontSize: "var(--vt-font-size)",
          lineHeight: "var(--vt-line-height)",
        }}
      >
        The quick brown fox jumps over the lazy dog.
      </p>
      <div className="vt-border border-t pt-4">
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => setValues(resetTypography(defaults))}
        >
          Restore Defaults
        </button>
      </div>
    </>
  );
}

/**
 * The Typography section for an app's SettingsDialog (same shape as a tool's
 * `settings`): `<SettingsDialog.Section id={s.id} label={s.label} icon={s.icon}>{s.render()}</…>`.
 */
export function typographySettingsSection(
  options: Pick<TypographyOptions, "defaults"> = {},
): ToolSettings {
  return {
    id: "typography",
    label: "Typography",
    icon: <TypographyIcon />,
    render: () => <TypographySettings defaults={options.defaults ?? configured.defaults} />,
  };
}
