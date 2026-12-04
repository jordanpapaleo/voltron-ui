/**
 * What the `/` menu offers: the session's slash commands (built-ins, the
 * user's commands, skills), or — before the first reply — the user's
 * ~/.agents commands and skills.
 */
import type { AgentsConfig } from "./types";

export interface SlashItem {
  name: string;
  kind: "command" | "skill";
}

interface SessionLike {
  skills: string[];
  slashCommands: string[];
}

export function slashItems(
  session: SessionLike | undefined,
  agents: AgentsConfig | null,
): SlashItem[] {
  if (session && session.slashCommands.length > 0) {
    const skills = new Set(session.skills);
    return session.slashCommands.map((name) => ({
      name,
      kind: skills.has(name) ? "skill" : "command",
    }));
  }
  if (!agents?.exists) return [];
  // Items the app loads itself (source "Forge") are namespaced by its plugin.
  const named = (i: { name: string; source: string }) =>
    i.source === "Forge" ? `agents:${i.name}` : i.name;
  return [
    ...agents.commands.map((c) => ({ name: named(c), kind: "command" as const })),
    ...agents.skills.map((s) => ({ name: named(s), kind: "skill" as const })),
  ];
}

/** Case-insensitive match; names starting with the query come first. */
export function filterSlash(items: SlashItem[], query: string): SlashItem[] {
  const q = query.toLowerCase();
  const hits = items.filter((i) => i.name.toLowerCase().includes(q));
  return [
    ...hits.filter((i) => i.name.toLowerCase().startsWith(q)),
    ...hits.filter((i) => !i.name.toLowerCase().startsWith(q)),
  ];
}
