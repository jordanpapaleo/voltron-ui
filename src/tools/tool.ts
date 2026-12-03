// Reusable tools: defined once in Voltron (or by an app), placed by each app
// into regions. A tool renders its own tabs in a Dock.
import type { ReactElement, ReactNode } from "react";
import type { DockTabProps } from "../dock/Dock";
import type { DockTab } from "../dock/model";

export type Region = "left" | "center" | "right";

export interface ToolContext {
  /** Saves state on this tab (kept with the dock), e.g. a terminal's session id. */
  setData(data: unknown): void;
}

export interface ToolDefinition {
  id: string;
  label: string;
  icon?: ReactNode;
  /** Allow several tabs of this tool; otherwise opening it again focuses its tab. */
  multiple?: boolean;
  /** Why it can't be opened right now (greyed in "+"). */
  disabled?: string;
  /** Draws one tab: return a <Dock.Tab>. */
  render(tab: DockTab, context: ToolContext): ReactElement<DockTabProps>;
  /** Called when one of its tabs is closed (× or its group closed). */
  onClose?(tab: DockTab): void;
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
