// Reusable tools: defined once in Voltron (or by an app), placed by each app
// into regions. A tool renders its own tabs in a Dock.
import type { ReactElement, ReactNode } from "react";
import type { DockTabProps } from "../dock/Dock";
import type { DockStore } from "../dock/dock-store";
import type { DockTab } from "../dock/model";

export type Region = "left" | "center" | "right";

export interface ToolContext {
  /** Saves state on this tab (kept with the dock), e.g. a terminal's session id. */
  setData(data: unknown): void;
  /** The Dock the tab is in (e.g. to open another tool beside it). */
  dock: DockStore;
  /**
   * The tab came back from saved state (an app restart), rather than being
   * opened in this run. E.g. a restored terminal never re-runs its command.
   */
  restored?: boolean;
}

/** A tool's own section in the app's Settings (e.g. Chat's Models). */
export interface ToolSettings {
  id: string;
  label: string;
  icon?: ReactNode;
  render(): ReactNode;
}

export interface ToolDefinition {
  id: string;
  label: string;
  icon?: ReactNode;
  /** Allow several tabs of this tool; otherwise opening it again focuses its tab. */
  multiple?: boolean;
  /** Why it can't be opened right now (greyed in "+"). */
  disabled?: string;
  /**
   * A fixed window (e.g. an app header): no tab strip or controls, never in
   * "+", and it can't be closed, moved, split, merged or dropped onto. Also
   * pass its tab to `createDock({ locked })`, which enforces it.
   */
  locked?: true;
  /**
   * The app's primary view (e.g. Forge's current chat): its tab has no close
   * button, isn't in "+", and closing its window closes only the other tabs.
   * Also pass its tab to `createDock({ pinned })`, which enforces it and puts
   * it back when a saved dock lacks it.
   */
  pinned?: true;
  /** Draws one tab: return a <Dock.Tab>. */
  render(tab: DockTab, context: ToolContext): ReactElement<DockTabProps>;
  /** Called when one of its tabs is closed (× or its group closed). */
  onClose?(tab: DockTab): void;
  /**
   * Asked before one of its tabs closes (× or its group closed), e.g. to
   * confirm discarding unsaved edits; false keeps the tab (and its group) open.
   */
  confirmClose?(tab: DockTab): boolean | Promise<boolean>;
  /**
   * Asked once for all of this tool's tabs closing together (their group
   * closed), instead of `confirmClose` per tab, e.g. one "Discard unsaved
   * changes to 3 files?" rather than three questions.
   */
  confirmCloseTabs?(tabs: DockTab[]): boolean | Promise<boolean>;
  /** Its section in Settings; tools sharing a section id show it once. */
  settings?: ToolSettings;
}

/** Which tools an app allows in each region, in "+" menu order. */
export type ToolConfig = Partial<Record<Region, string[]>>;

/** The tools a region allows, in the configured order (ToolDefinitions or app tools). */
export function toolsFor<T extends { id: string }>(
  region: Region,
  definitions: T[],
  config: ToolConfig,
): T[] {
  const byId = new Map(definitions.map((d) => [d.id, d]));
  return (config[region] ?? []).flatMap((id) => {
    const definition = byId.get(id);
    return definition ? [definition] : [];
  });
}

/**
 * The Settings sections of an app's tools, each once (by section id). With a
 * config, only tools it allows somewhere, in the order the config lists them;
 * render each as a `<SettingsDialog.Section>`.
 */
export function toolSettingsSections(
  definitions: ToolDefinition[],
  config?: ToolConfig,
): ToolSettings[] {
  const byId = new Map(definitions.map((d) => [d.id, d]));
  const ordered = config
    ? Object.values(config).flatMap((ids) => (ids ?? []).flatMap((id) => byId.get(id) ?? []))
    : definitions;
  const seen = new Set<string>();
  const sections: ToolSettings[] = [];
  for (const d of ordered) {
    if (!d.settings || seen.has(d.settings.id)) continue;
    seen.add(d.settings.id);
    sections.push(d.settings);
  }
  return sections;
}
