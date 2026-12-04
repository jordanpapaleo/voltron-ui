// Settings › Terminal: the terminal's font and text size. Saved in
// localStorage and applied as CSS variables on :root (`--font-mono`,
// `--terminal-font-size`), which new terminals read; open ones are updated.
import { useState } from "react";
import { SettingRange, SettingSelect } from "../settings/controls";

export const TERMINAL_SETTINGS_KEY = "voltron.terminal";
export const TERMINAL_TEXT_SIZE = { min: 10, max: 18, initial: 13 };
export const TERMINAL_FONTS = ["JetBrains Mono", "SF Mono", "Menlo"] as const;

export interface TerminalSettings {
  /** A monospace font name; null keeps the app's own. */
  font: string | null;
  /** Pixels. */
  fontSize: number;
}

const listeners = new Set<(settings: TerminalSettings) => void>();

const clampSize = (n: number) =>
  Math.max(TERMINAL_TEXT_SIZE.min, Math.min(TERMINAL_TEXT_SIZE.max, Math.round(n)));

/** The font stack a font name becomes. */
export const fontStack = (font: string) => `"${font}", ui-monospace, monospace`;

function saved(): Partial<TerminalSettings> | null {
  try {
    const raw = JSON.parse(localStorage.getItem(TERMINAL_SETTINGS_KEY) ?? "null");
    if (!raw || typeof raw !== "object") return null;
    const out: Partial<TerminalSettings> = {};
    if (typeof raw.font === "string" && raw.font) out.font = raw.font;
    if (typeof raw.fontSize === "number" && Number.isFinite(raw.fontSize)) {
      out.fontSize = clampSize(raw.fontSize);
    }
    return out;
  } catch {
    return null;
  }
}

function currentSize() {
  const css = Number.parseInt(
    getComputedStyle(document.documentElement).getPropertyValue("--terminal-font-size"),
    10,
  );
  return Number.isFinite(css) ? clampSize(css) : TERMINAL_TEXT_SIZE.initial;
}

/** The saved settings, else what the page uses now. */
export function getTerminalSettings(): TerminalSettings {
  const s = saved();
  return { font: s?.font ?? null, fontSize: s?.fontSize ?? currentSize() };
}

function apply(s: TerminalSettings) {
  const root = document.documentElement.style;
  root.setProperty("--terminal-font-size", `${s.fontSize}px`);
  if (s.font) root.setProperty("--font-mono", fontStack(s.font));
  else root.removeProperty("--font-mono");
}

/**
 * Applies saved settings (if any) to the page. Call it at app boot, before the
 * first render: `--font-mono` also styles the app's other mono text, which
 * would otherwise change font once a terminal or Settings loads. The Terminal
 * tool calls it too.
 */
export function applyTerminalSettings() {
  if (saved()) apply(getTerminalSettings());
}

/** Saves a change, applies it, and tells open terminals. */
export function setTerminalSettings(patch: Partial<TerminalSettings>): TerminalSettings {
  const next = { ...getTerminalSettings(), ...patch };
  next.fontSize = clampSize(next.fontSize);
  localStorage.setItem(TERMINAL_SETTINGS_KEY, JSON.stringify(next));
  apply(next);
  for (const l of listeners) l(next);
  return next;
}

/** Called after each change (open terminals restyle). */
export function onTerminalSettings(listener: (settings: TerminalSettings) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function TerminalSettingsSection() {
  const [s, setS] = useState(getTerminalSettings);
  return (
    <>
      <SettingSelect
        label="Font"
        value={s.font ?? ""}
        options={[{ value: "", label: "Default" }, ...TERMINAL_FONTS]}
        onChange={(font) => setS(setTerminalSettings({ font: font || null }))}
      />
      <SettingRange
        label="Text size"
        value={s.fontSize}
        min={TERMINAL_TEXT_SIZE.min}
        max={TERMINAL_TEXT_SIZE.max}
        onChange={(fontSize) => setS(setTerminalSettings({ fontSize }))}
      />
    </>
  );
}
