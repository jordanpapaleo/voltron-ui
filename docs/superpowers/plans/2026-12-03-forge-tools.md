# Forge Side-Panel Tools Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**
- Everything in Forge's side-panel "+" menu is a Voltron library tool: Chat, To do, Terminal, Files, Usage, Changes and PR.
- Agent, Browser and Dev server are removed.

**Architecture:**
- Files, Changes and PR become tools in a new library entry, `@jordanpapaleo/voltron-ui/code`.
- Usage becomes a tool in the `chat` entry, because it reads a chat's usage.
- Each tool takes a backend interface. Forge implements those interfaces over its existing Rust commands (git, gh, files), the same way it implements `ChatBackend`.
- No Rust moves. Only Forge consumes these tools for now.

**Tech Stack:** React 19, TypeScript, Vitest, Biome. Library rules hold: no Tauri, Zustand or markdown dependencies in any library entry's core code.

**Spec:** none. This follows the Voltron UI principles Jordan set: everything is a reusable tool in a region, and app-specific behaviour goes in options and callbacks. Phase 1 (`2026-12-03-voltron-chat-phase1.md`) is the pattern to follow. `src/chat` and `src/terminal` show how an entry, its backend and its tool fit together.

## Global Constraints

- **Repos:**
  - voltron-ui is on `main`.
  - Forge is on `voltron-ui-migration`.
  - Implementers leave all changes uncommitted.
- **Order:** Forge's "+" order becomes Chat, To do, Terminal, Files, Usage, Changes, PR. To do stays Forge's own tool.
- **Library export:** a new export `./code`, with its own build entry, follows the `terminal` and `chat` pattern in package.json, the vite config and the core-deps test.
- **Tool ids:** `files`, `changes`, `pr`, `usage`. Labels: "Files", "Changes", "PR", "Usage".
- **Forge-only behaviour stays in Forge:** workspace lookup, toasts, `openPanel`, review start, chat PR linking and scoped refresh. Forge supplies these as options or callbacks.
- **Gates, all green:**
  - voltron-ui: `npm test`, `npm run test:types`, `npm run lint`, `npm run build`.
  - Forge: `npm test`, `npm run test:types`, `npm run lint`, and `(cd src-tauri && cargo test --workspace && cargo clippy --workspace -- -D warnings)` if Rust changes.

## Review Focus

1. **Saved Forge docks:** docks saved with `agent`, `browser` or `dev` tabs load with those tabs dropped. There is no crash and no blank tab.
2. **Behaviour parity:** each moved panel behaves exactly as Forge's did:
   - Files: tree, preview, reveal in Finder, changed-file markers.
   - Changes: per-folder diffs, commit and push, start review.
   - PR: gh status and sign-in, create PR, recent PRs, review comments, linking a PR to the chat.
   - Usage: per-chat tokens and cost.
3. **Workspace switching:** a tool shows the current workspace's data, and stale data from the previous workspace never shows.
4. **No workspace or no chat:** each tool shows the empty message Forge shows today.

---

### Task 1: Forge removes Agent, Browser and Dev server

**Files (Forge):**
- `src/store/dock.ts`:
  - Drop `browser` from `FORGE_TOOLS`.
  - Drop `dev`, `agent` and `browser` from `FORGE_TOOL_CONFIG.right`.
- `src/components/layout/RightPanel.tsx`:
  - Remove the Dev server and Agent definitions and the Browser fallback.
  - Drop saved tabs whose tool is no longer offered, in `dockFor`.
- Delete `src/components/panel/AgentTab.tsx` and its tests.
- **Ruling:** Chat's "Open in Terminal" turn action used the Agent tool. It now opens a new Terminal tab in the workspace running that command, through Forge's existing `openTerminalTab`. Every other reference to `"agent"` (ForgeChatView, TodoTab, PrTab, UsageTab) is updated to match.
- **Dev command:** the workspace's dev command field in the New/Edit Workspace dialog and Setup is removed, if Dev server was its only use. The Rust and DB field stays, so no migration is needed.

- [ ] **Write failing tests:**
  - `RightPanel.test.tsx`: the "+" order is exactly Chat, To do, Terminal, Files, Usage, Changes, PR.
  - `dock.test.ts`: a saved dock with `agent`, `browser` and `dev` tabs loads with only its other tabs.
  - `ForgeChatView.test.tsx`: "Open in Terminal" opens a Terminal tab with the command.
- [ ] Implement.
- [ ] Run Forge's gates: green.

### Task 2: Library: Files, Changes, PR and Usage tools

**Files (voltron-ui):**
- **Create `src/code/`:**
  - `backend.ts`: `CodeBackend`, with the methods those panels call today and types copied from Forge's bindings.
  - `FilesView.tsx`, `ChangesView.tsx`, `DiffView.tsx` and `PrView.tsx`, ported from forge `src/components/panel/{FilesTab,ChangesTab,DiffView,PrTab}.tsx`.
  - `tools.tsx`: `filesTool(opts)`, `changesTool(opts)` and `prTool(opts)`, each returning a `ToolDefinition`.
  - `index.ts`.
- **Usage:** `src/chat/UsageView.tsx` plus `usageTool(opts)` in the chat entry, ported from `UsageTab.tsx`.
- **Build:** package.json `exports["./code"]`, a vite build entry `code`, and the core-deps test covering the new entry.
- **Tests:** port FilesTab, ChangesTab, PrTab and UsageTab tests against a fake `CodeBackend` (`src/test/fake-code-backend.ts`) and the fake chat backend.

**Interfaces (produced for Task 3):**
- **`CodeBackend`:**
  - One async method per Forge command the panels use: folder listing and preview, reveal, git changes, commit and push, branch info, gh status, sign in, pr, recent PRs, review comments, create PR.
  - Plus `openUrl(url)`.
  - Exact names follow Forge's `api.*` names in camelCase. The implementer lists them in the report.
- **Tool options:** each tool takes:
  - `backend`
  - `scope: { id: string; folders: { path: string; name: string }[] } | null`, the current workspace.
  - `onError(message, error)`
  - and per tool, the Forge callbacks the panel needs:
    - Changes: `onReview?(folder, runtime)`, `refreshKey?`
    - PR: `chatId?`, `onPrLinked?(chatId, pr)`, `openTerminal?(command)`
    - Files: `touchedPaths?`
  - Exact names go in the report.
- **`usageTool({ backend: ChatBackend, store: ChatStore, chatId: string | null, onError })`.**

- [ ] **Write failing tests:** port each Forge test file named above, then add per tool:
  - "shows the empty message without a workspace" (or without a chat, for Usage).
  - "switching scope never shows the previous workspace's data".
- [ ] Implement.
- [ ] Run the library gates: green. The core-deps test passes.

### Task 3: Forge uses the library tools

**Files (Forge):**
- `src/lib/code-backend.ts`: `forgeCodeBackend: CodeBackend` over `api.*` and the opener.
- `src/components/layout/RightPanel.tsx`: Files, Changes, PR and Usage come from `filesTool`, `changesTool`, `prTool` and `usageTool`, with Forge's callbacks (toasts via `reportError`, review start, chat PR linking, scoped refresh, terminal open). `FORGE_TOOLS` keeps only `todo`.
- **Delete:** `src/components/panel/{FilesTab,ChangesTab,DiffView,PrTab,UsageTab}.tsx` and their tests.

- [ ] **Write failing tests:**
  - `RightPanel.test.tsx`: opening each of Files, Changes, PR and Usage renders the library view with the current workspace (backend calls mocked through `invoke`).
  - The To do and Changes badges still show their counts.
- [ ] Implement and delete.
- [ ] Run Forge's gates: green.
