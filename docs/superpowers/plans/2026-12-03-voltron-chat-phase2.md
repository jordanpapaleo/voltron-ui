# Voltron Chat — Phase 2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Helm, Judgement and Compass offer Voltron's Chat under "+" in their right-panel Dock, with the same Models and Terminal settings as Forge. Helm's assistants and Writer, and Compass's own chat, are removed.

**Architecture:** Each app registers `tauri_plugin_voltron_chat::init()`, which uses the default hooks: chats live in their stored folders. Its `main` runs the access-request MCP mode first. Its UI builds one `tauriChatBackend()` and `createChatStore(backend)`, adds `chatTool(...)` to its right-panel tools, and renders `toolSettingsSections(...)` beside its own Settings sections. No library or crate changes are expected. A needed change goes in voltron-ui with its own tests, and the report must call it out.

**Tech Stack:**
- Tauri 2, React 19, TypeScript, Vitest, Biome.
- `@jordanpapaleo/voltron-ui`, consumed as `file:../voltron-ui`, through its `chat`, `chat/tauri` and `terminal` entries.
- `tauri-plugin-voltron-chat`, consumed by path, like the terminal plugin.

**Spec:** `/Users/jordan/Dropbox/Projects/jp/voltron-ui/docs/superpowers/specs/2026-12-03-voltron-chat-design.md`. Its Apps table and Phase 2 apply.

**Phase 1 reference:** Forge is the working example of everything here:
- `forge/src/store/chats.ts`: the backend and store singletons.
- `forge/src/components/layout/RightPanel.tsx`: `chatTool` under "+".
- `forge/src/lib/tool-settings.tsx`: the settings sections.
- `forge/src-tauri/src/main.rs`: `mcp::maybe_run`.
- `forge/src/main.tsx`: `applyTerminalSettings()` at boot.

The library API is described in `voltron-ui/.superpowers/sdd/2026-12-03-voltron-chat-phase1/task-6-report.md` and `task-7-report.md`.

## Global Constraints

- **Names:**
  - Plugin `voltron-chat`.
  - Permission `voltron-chat:default`.
  - Tool id `chat`, label "Chat".
  - Chat `scope` is the app: `"helm"`, `"judgement"`, `"compass"`.
- **Chat placement:** Chat is the **first** item under "+" in each app's right panel, and allows multiple tabs. Each tab is one chat, and a remounted tab reopens its chat.
- **Default folder for new chats:**
  - Helm: the active vault's path. Chat is offered only while a vault is active.
  - Judgement and Compass: the user's home folder.
- **Settings:** each app shows **Models** (from the Chat tool) and **Terminal** (from the Terminal tool) through `toolSettingsSections`, rendered as `SettingsDialog.Section`s beside its own sections.
- **Terminal settings at boot:** each app calls `applyTerminalSettings()` before the first render.
- **Startup:** each app's `main` starts with `if tauri_plugin_voltron_chat::mcp::maybe_run() { return; }`. It must come before single-instance, detach or any GUI setup.
- **Plugins and permissions:**
  - Each app registers `tauri_plugin_dialog` and `tauri_plugin_opener`.
  - Each app grants `voltron-chat:default`, `dialog:allow-open`, `dialog:allow-message`, `opener:default` and `opener:allow-open-url` in its main window's capability.
- **Sign-in:** the same as Forge. There is no per-app sign-in UI beyond `ModelsSection`.
- **Commits:** implementers leave changes uncommitted, because the user commits. Forge is not touched.
- **Gates per app, all green:**
  - `npm test`, `npm run test:types` (or the app's tsc script) and `npm run lint`.
  - `(cd src-tauri && cargo test)` and `cargo clippy -- -D warnings`.
- **Helm only:** `docs/FEATURE_MAP.md` is updated in the same task for every behavior added or removed (Helm's CLAUDE.md requires it).

## Review Focus

1. **Stale saved layout from removed tools:**
   - Helm docks saved with `openai-assistant` / `claude-assistant` tabs.
   - Compass docks saved with old `chat` tabs that have no `data.chatId`.

   These must load without a crash or an empty broken tab. Removed-tool tabs are dropped. An old Compass chat tab becomes a new chat on first show.
2. **Reopening the app:** a Chat tab reopens the same chat with its history in every app. It never creates a second chat.
3. **Helm vault switching:** a chat keeps the vault it was created in. A new Chat tab uses the vault active at that moment. With no vault, "+" has no Chat.
4. **MCP mode:** launching the app's executable with `--voltron-chat-mcp` serves MCP on stdio and opens no window. In Judgement this also means no single-instance focus and no autostart registration.
5. **Home folder lookup fails** (Judgement and Compass): the chat is still created without a primary folder, and an error is shown through the app's error path. It must not hang or throw unhandled.

---

### Task 1: Helm adopts Chat

**Files:**
- **Rust:**
  - `src-tauri/Cargo.toml`: add `tauri-plugin-voltron-chat = { path = "../../voltron-ui/crates/tauri-plugin-voltron-chat" }`.
  - `src-tauri/src/lib.rs`: register `.plugin(tauri_plugin_voltron_chat::init())`. Dialog and opener are already registered.
  - `src-tauri/src/main.rs`: `maybe_run` is the first line of `main`, before the `--version` check and `detach_from_terminal`.
  - `src-tauri/capabilities/default.json`: add the permissions from Global Constraints.
- **Chat module:** create `src/lib/chat.ts`. It exports `chatBackend()` and `chatStore()`, lazy singletons of `tauriChatBackend()` and `createChatStore(backend)`.
- **Right panel:** in `src/components/layout/RightPanel.tsx`, `chatTool({ backend, store, scope: "helm", defaultFolder: vaultPath, appName: "Helm", onError: reportError })` is the first tool. `"chat"` is first in `HELM_TOOL_CONFIG.right`. Omit Chat when no vault is active.
- **Settings:** in `src/components/settings/SettingsModal.tsx`, add the Models and Terminal sections through `toolSettingsSections`, placed after Helm's own sections.
- **Boot:** `src/main.tsx` calls `applyTerminalSettings()`.
- **Feature map:** `docs/FEATURE_MAP.md` §18 gets Chat (right panel), Models and Terminal settings.

**Interfaces:**
- **Consumes:**
  - `chatTool`, `createChatStore` and `toolSettingsSections` from `@jordanpapaleo/voltron-ui/chat` and the core library.
  - `tauriChatBackend` from `/chat/tauri`.
  - `applyTerminalSettings` from `/terminal`.
- **Produces:** `chatBackend(): ChatBackend` and `chatStore(): ChatStore` in `src/lib/chat.ts`. Task 2 keeps them.

- [ ] **Write failing tests:**
  - `RightPanel.test.tsx` "Chat is first under + and creates a chat in the active vault": open "+", the first item is "Chat". Click it, and `plugin:voltron-chat|chat_create` is invoked with `scope: "helm"` and `primary` = the vault path.
  - "no Chat without a vault": "+" has no Chat.
  - "a Chat tab reopens its chat after remount": render, create, unmount and render again. `chat_create` was called once, and `chat_get` ran for the saved id.
  - `SettingsModal.test.tsx` "has Models and Terminal sections": both nav entries exist, and Models shows the agents status (`agents_status` mocked).
  - `main.rs` has no unit test. Instead, the report shows the output of running the built debug binary with `--voltron-chat-mcp` and an `initialize` JSON-RPC line piped in. It must print a JSON response and exit with no window.
- [ ] Implement.
- [ ] Run all of Helm's gates: green.

### Task 2: Helm removes the assistants, Writer and Tools tab

**Files:**
- **Delete (Rust):**
  - `src-tauri/src/writer.rs` and `writer_api.rs`.
  - Their `mod`s, the `.manage(writer::WriterRequests…)`, the `writer::cancel_all` calls and the `writer_*` commands in `lib.rs`.
  - Any crate dependency used only by them.
- **Delete (UI):**
  - `src/components/tools/*`: AssistantChat, ClaudeAssistantPanel, ConnectionStatus, ExtensionPanelHeader, ToolHost and extensions, with their tests.
  - `src/components/settings/ToolsTab.tsx` and `ApiConnection.tsx`, with their tests.
  - `src/store/extensions.ts`, `src/store/writer.ts` and `src/tools/writer.ts`.
  - The Writer commands in `src/lib/tauri-commands.ts`.
- **Trim `src/store/tools.ts`:** it keeps only what Settings still uses. If nothing remains, `SettingsModal` drops it and opens on its first section.
- **Clean up the right panel:** `RightPanel.tsx` loses the extension tools and `useToolTabs`. A saved dock tab whose tool no longer exists is dropped on load. Check the library Dock's behavior for unknown tools first. If it doesn't drop them, filter the saved dock in Helm's dock setup.
- **Feature map:** `docs/FEATURE_MAP.md` §18 removes "Right-panel extensions" and "Writer (Settings → Tools)", and the Settings modal list loses "Tools".

**Interfaces:**
- **Consumes:** Task 1's chat module and right panel.
- **Produces:** none.

- [ ] **Write failing tests:**
  - `RightPanel.test.tsx` "drops saved assistant tabs": seed the dock's localStorage with an `openai-assistant` tab and a `terminal` tab, then render. Only the Terminal tab shows, with no error.
  - `SettingsModal.test.tsx` "has no Tools section". Its sections are Typography, Themes, General, Sync, Models and Terminal, in that order.
- [ ] Delete and trim. Remove now-unused icons from `BUNDLED_ICON_NAMES` only if `bundled-icons.test.tsx` requires it.
- [ ] Run all of Helm's gates: green. `grep -ri "writer\|assistant" src src-tauri/src` finds nothing except unrelated words.

**Ruling:** Writer API keys saved in the OS credential store are not migrated. The user re-adds a key in Models › Connections. The old credential entries are left alone.

### Task 3: Judgement adopts Chat

**Files:**
- **Rust:**
  - `src-tauri/Cargo.toml`: add the chat plugin by path, plus `tauri-plugin-dialog = "2"` and `tauri-plugin-opener = "2"`.
  - `src-tauri/src/lib.rs`: register the chat, dialog and opener plugins.
  - `src-tauri/src/main.rs`: `maybe_run` is first, before `judgement_app_lib::run()`, so the single-instance and autostart plugins never run in MCP mode.
  - `capabilities/default.json`: the permissions from Global Constraints.
  - `package.json`: add the `@tauri-apps/plugin-dialog` / `plugin-opener` npm packages only if the adapter needs them. It doesn't: it uses `invoke`.
- **Chat module:** `src/lib/chat.ts`, the same as Helm's.
- **Right panel:** `src/components/layout/RightPanel.tsx`. `JUDGEMENT_TOOLS` becomes a hook or memo that adds `chatTool({ …, scope: "judgement", defaultFolder: home, appName: "Judgement" })` first. `home` comes from `homeDir()` in `@tauri-apps/api/path`, resolved once. "chat" is first in `JUDGEMENT_TOOL_CONFIG.right`.
- **Settings:** `src/components/settings/SettingsModal.tsx` adds the Models and Terminal sections after Judgement's own sections.
- **Boot:** `src/main.tsx` calls `applyTerminalSettings()`.

- [ ] **Write failing tests:**
  - "Chat is first under + and creates a chat in the home folder", with `homeDir` mocked to `/Users/me`. `chat_create` gets `scope: "judgement"` and `primary: "/Users/me"`.
  - "a Chat tab reopens its chat after remount".
  - "a failed home lookup still creates the chat": `homeDir` rejects. `chat_create` has no `primary`, and the error is reported through Judgement's error path.
  - "Settings has Models and Terminal".
  - Report the same `--voltron-chat-mcp` check as Task 1.
- [ ] Implement.
- [ ] Run all of Judgement's gates: green.

### Task 4: Compass adopts Chat and drops its own

**Files:**
- **Rust:**
  - `src-tauri/Cargo.toml`: add the chat plugin. Dialog and opener exist already.
  - `src-tauri/src/lib.rs`: register `init()`.
  - `src-tauri/src/main.rs`: `maybe_run` is first, so no gateway sidecar starts in MCP mode.
  - `capabilities/default.json`: the permissions from Global Constraints.
- **Chat module:** `src/lib/chat.ts`, the same as Helm's.
- **Tools:** in `src/tools/index.tsx`, Compass's own `chatTool` is replaced by Voltron's `chatTool({ …, scope: "compass", defaultFolder: home, appName: "Compass" })`, with `home` resolved as in Task 3. The config stays `right: ["chat", "terminal"]`.
- **Delete:**
  - `src/components/Chat.tsx` and its tests.
  - The chat-only parts of `src/lib/gateway.ts`: `streamChat`, `ChatMsg` and `RoutedInfo`, if nothing else uses them. Gateway status, Providers and Routing log stay.
- **Settings:** `src/components/settings/SettingsModal.tsx` adds Models and Terminal after Typography and Themes.
- **Boot:** `src/main.tsx` calls `applyTerminalSettings()`.

- [ ] **Write failing tests:**
  - "Chat under + is Voltron's chat": clicking it invokes `chat_create` with `scope: "compass"` and the home folder.
  - "an old chat tab without a chatId opens a new chat": seed the saved dock with `{tool: "chat"}` and no data. Exactly one `chat_create` is made, and no error.
  - "a Chat tab reopens its chat after remount".
  - "Settings has Models and Terminal".
  - Report the same `--voltron-chat-mcp` check.
- [ ] Implement and delete.
- [ ] Run all of Compass's gates: green. Gateway, Providers and Routing log tests still pass.

## After phase 2

Phase 3 adds an option to route Compass's chats through its gateway, for example as a connection.
