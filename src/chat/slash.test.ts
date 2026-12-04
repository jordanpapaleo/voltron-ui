import { filterSlash, slashItems } from "./slash";
import type { AgentsConfig } from "./types";

const session = {
  model: "m",
  skills: ["helm-notes", "agents:research-plan"],
  mcpServers: [],
  runtimeVersion: "1",
  slashCommands: ["compact", "clear", "code-review", "helm-notes", "agents:research-plan"],
};

it("builds items from the session, marking skills", () => {
  const items = slashItems(session, null);
  expect(items).toEqual([
    { name: "compact", kind: "command" },
    { name: "clear", kind: "command" },
    { name: "code-review", kind: "command" },
    { name: "helm-notes", kind: "skill" },
    { name: "agents:research-plan", kind: "skill" },
  ]);
});

it("before the session starts, falls back to ~/.agents (Forge-loaded items are agents:-prefixed)", () => {
  const agents = {
    root: "/r",
    exists: true,
    skills: [
      { name: "helm-notes", path: "/a", source: "ClaudeLink" },
      { name: "research-plan", path: "/b", source: "Forge" },
    ],
    agents: [],
    commands: [{ name: "code-review", path: "/c", source: "ClaudeLink" }],
    agentsMd: null,
  } as AgentsConfig;
  expect(slashItems(undefined, agents)).toEqual([
    { name: "code-review", kind: "command" },
    { name: "helm-notes", kind: "skill" },
    { name: "agents:research-plan", kind: "skill" },
  ]);
});

it("filters case-insensitively, prefix matches first", () => {
  const items = slashItems(session, null);
  expect(filterSlash(items, "CO").map((i) => i.name)).toEqual(["compact", "code-review"]);
  expect(filterSlash(items, "plan").map((i) => i.name)).toEqual(["agents:research-plan"]);
  expect(filterSlash(items, "").length).toBe(5);
});
