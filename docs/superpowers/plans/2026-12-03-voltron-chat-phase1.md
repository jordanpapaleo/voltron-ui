# Voltron Chat — Phase 1 (shared engine and UI; Forge adopts) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move Forge's chat (agent engine, sign-in and UI) into Voltron as a Rust plugin and a Chat tool, and switch Forge onto it with no change in behavior and no lost history.

**Architecture:** `crates/tauri-plugin-voltron-chat` holds Forge's runtime, supervisor, connections and secrets, plus its own SQLite chat store. Apps add their extras through `ChatHooks`. `@jordanpapaleo/voltron-ui/chat` holds the chat view, the Chat tool, the Models settings section and the tool-settings mechanism; `/chat/tauri` is the adapter. Forge keeps workspaces, To do, Git, GitHub and files, and plugs its extras in through hooks and UI slots.

**Tech Stack:** Rust (Tauri 2, rusqlite as in Forge, serde), React 19, TypeScript, Vitest, Biome. Library additions: react-markdown and remark-gfm (chat entry only).

**Spec:** `docs/superpowers/specs/2026-12-03-voltron-chat-design.md` (phase 1). Phases 2 (Helm, Compass, Judgement) and 3 (Compass gateway) get their own plans.

## Global Constraints

- **Parity:** Forge's chat behaves exactly as today. Forge's existing chat tests (Rust and UI) move into the crate or library and must pass there, and Forge's remaining suites must pass.
- **No lost history:** Forge's chats and events are copied into the plugin store on first launch. The old tables stay untouched for one release.
- **Core library rules hold:** no Tauri, Zustand, xterm or markdown dependencies in the core entry. Chat code lives in the `chat` / `chat/tauri` entries.
- **Names:** the plugin is `voltron-chat`, with commands `plugin:voltron-chat|<name>`, events `voltron-chat://event` / `voltron-chat://updated` / `voltron-chat://access`, and permission `voltron-chat:default`.
- **The chat MCP tool** is named `request_folder_access(path: string, reason: string)`.
- **Tool settings:** `ToolDefinition.settings?: { id: string; label: string; icon?: ReactNode; render(): ReactNode }` and `toolSettingsSections(defs)`.
- **Commits:** one per task in the repo the task changes, when Jordan says commit (commit gates are his). Forge's adoption commits go on `voltron-ui-migration`.

## Review Focus

1. **A migrated chat still opens.** An old Forge chat whose workspace has since lost folders, or whose session id refers to a deleted agent session, must open read-only with its history and continue from a new session, not crash. Test: Task 3.
2. **The agent asks for a folder that doesn't exist, or one already in the chat.** The card says the folder doesn't exist (Allow disabled), or the request is auto-answered "already available". Test: Task 4.
3. **The app quits mid-turn.** Agent processes end (no orphans), and the chat shows as stopped on next launch. Test: Task 4.
4. **A connection loses its key** (Keychain entry deleted). Sending says "needs its API key — add it in Settings › Models" and doesn't spawn the agent. Ported Forge test, Task 2.
5. **Two windows or tabs on the same chat.** Both receive the same events in order, and sending from one shows in both. Test: Task 6.

---

## File structure

```
voltron-ui/crates/
  voltron-env/                     # login_path, run_with_timeout, output_with_timeout, which (+ tests)
  tauri-plugin-voltron-terminal/   # now depends on voltron-env
  tauri-plugin-voltron-chat/
    src/lib.rs        # plugin: init_with(hooks), commands, events, Chats state
    src/hooks.rs      # ChatHooks, ChatContext, DefaultHooks
    src/store/        # ChatStore: chats, events, settings; migrate_from_forge()
    src/supervisor.rs # from forge_core (Store → ChatStore + hooks)
    src/runtime/      # from forge_core (claude, codex) — unchanged
    src/events.rs     # ForgeEvent → ChatEvent
    src/{connections,secrets,agents_config,attachments}.rs  # from forge_core
    src/mcp.rs        # request_folder_access server; maybe_run()
    tests/            # Forge's tests, ported
voltron-ui/src/
  chrome/{ContextMenu,MenuButton,InlineRename}.tsx    # promoted from Forge (core)
  tools/tool.ts                                        # + settings, toolSettingsSections
  chat/  backend.ts, store.ts, turns.ts, models.ts, slash.ts, usage.ts,
         ChatView.tsx, AgentTurn.tsx, Composer.tsx, UserBubble.tsx, ChatMenu.tsx,
         ContextBar.tsx, AccessCard.tsx, chat-tool.tsx,
         models/ModelsSection.tsx, ConnectionsCard.tsx, ConnectionForm.tsx, index.ts
  chat/tauri.ts
  terminal/terminal-tool.tsx                           # + settings (font, size)
```

## Tasks

### Task 1: `voltron-env` crate

**Files:**
- Create `crates/voltron-env/{Cargo.toml,src/lib.rs}`. Move `login_path`, `run_with_timeout`, `output_with_timeout` and `which` here, with their tests (from Forge's `core/src/env.rs`).
- Modify the terminal crate to depend on it, and delete its `env.rs`.

**Interfaces:** produces `voltron_env::{login_path() -> String, run_with_timeout(&mut Command, Duration) -> Option<(bool, Vec<u8>, String)>, output_with_timeout(&mut Command, Duration) -> Option<String>, which(&str, &str) -> Option<PathBuf>}`.

- [ ] Move the tests first, and watch them fail (crate missing).
- [ ] Move the code. Run `cargo test` in both crates; both pass, and clippy reports no warnings.

### Task 2: Chat crate — moved modules (no Tauri)

**Files:**
- Create the crate skeleton (Cargo: tauri, rusqlite, serde, serde_json, ulid, portable deps used by runtime; `voltron-env`).
- Move from `forge/src-tauri/core/src`: `events.rs` (rename `ForgeEvent` → `ChatEvent`), `runtime/**`, `connections.rs`, `secrets.rs`, `agents_config.rs` and `attachments.rs`.
- Tests: port `claude_parser.rs`, `codex_driver.rs`, `codex_status.rs`, `connections.rs` and `agents_config.rs` from `core/tests`, with the fake scripts and fixtures.

**Interfaces:** produces the same public items as in Forge, under `tauri_plugin_voltron_chat::{events, runtime, connections, secrets, agents_config, attachments}`. `connections` reads and writes the `settings` table through a `SettingsStore` trait (`get(&str) -> Option<String>`, `set(&str, &str)`), which `ChatStore` implements.

- [ ] Copy the tests and watch them fail to compile.
- [ ] Move the modules. Replace Forge's `Store` with `&dyn SettingsStore` in `connections`. Drop `ts_rs` derives (the library hand-writes its types).
- [ ] Run `cargo test`: every ported test passes.

### Task 3: Chat store and Forge migration

**Files:**
- Create `src/store/{mod,chats,events,settings}.rs`.
- Tests: port `store_events.rs` and the chat parts of `store.rs`; add a new `migrate.rs`.

**Interfaces:**
- **Store:** `ChatStore::open(path) -> Result<Self>`.
- **`Chat`:** `{ id, scope, title, runtime, runtime_session_id, model, connection, status, primary_folder: Option<PathBuf>, folders: Vec<PathBuf>, updated_at, extra: serde_json::Value }`.
- **Methods:** `create_chat(scope, runtime, primary, folders)`, `get_chat`, `list_chats(scope)`, `rename_chat`, `delete_chat`, `set_folders`, `set_extra`, `append_event`, `events_after(chat_id, seq)`, `set_status`, `set_session`, plus `SettingsStore`.
- **Migration:** `migrate_from_forge(&self, forge_db: &Path) -> Result<usize>` copies chats (`workspace_id` → `scope`; PR fields → `extra.{prNumber,prUrl,prState}`; folders left empty, since Forge's hooks supply them), events and the `connections` setting. It runs only when the chat store is empty, and is idempotent.

- [ ] **Write failing tests:**
  - Each store method round-trips its data.
  - The migration copies two chats with events and PR fields from a fixture Forge database, preserving event order.
  - A second migration run copies nothing.
  - **Review Focus 1:** a migrated chat whose `runtime_session_id` points at a missing session opens, and the next send starts a new session.
- [ ] Implement the store. Reuse Forge's SQL wherever the schema matches.
- [ ] Run `cargo test`: all pass.

### Task 4: Supervisor with hooks, folders and access requests

**Files:**
- Create `src/hooks.rs`, `src/supervisor.rs` (from Forge) and `src/mcp.rs`.
- Tests: port `supervisor.rs`; add `access.rs`.

**Interfaces:**
- **`ChatContext`:** `{ primary: PathBuf, folders: Vec<PathBuf>, standing_instructions: Vec<String>, mcp_servers: Vec<(String, Vec<String>, Vec<(String, String)>)>, env: Vec<(String, String)> }`.
- **`ChatHooks`:** a `Send + Sync` trait with `fn context(&self, chat: &Chat) -> Result<ChatContext, String>` (default: the chat's own folders) and `fn chat_deleted(&self, chat: &Chat)` (default: no-op).
- **`Supervisor::new(store: Arc<ChatStore>, sink: Arc<dyn Sink>, hooks: Arc<dyn ChatHooks>)`**, with Forge's builders (`with_claude_path`, `with_codex_path`, `with_path_env`, `with_env`, `with_agents_config`, `with_secrets`, `with_idle_timeout`) and methods (`send`, `stop`, `steer`, `close_chat`, `close_if_idle`, `shutdown_all`, `spawn_reaper`).
- **Access requests:**
  - `Sink::access(chat_id, AccessRequest { id, path, reason, exists })` notifies the UI.
  - `Supervisor::respond_access(chat_id, request_id, allow) -> Result<(), String>`. Allow adds the folder through `set_folders` and respawns the process when it is idle.
  - `mcp::maybe_run() -> bool` runs the `request_folder_access` server when started with `--voltron-chat-mcp`. It reaches the app over a local socket path passed in env `VOLTRON_CHAT_SOCKET`.

- [ ] **Write failing tests:**
  - Forge's supervisor tests, ported, using a test hook that returns a temporary folder.
  - The launch arguments include `--add-dir` for each added folder (Claude) and writable roots (Codex).
  - An access request for an existing outside folder reaches the sink, and allowing it adds the folder and respawns.
  - **Review Focus 2:** a missing folder → `exists: false`, and allowing it fails with "That folder doesn't exist"; a folder already in the chat → answered "already available" with no card.
  - **Review Focus 3:** `shutdown_all` mid-turn leaves no child processes, and the chat status is `stopped`.
- [ ] Implement. Forge's workspace, notes and To do lookups move into a hook (Forge's, Task 8).
- [ ] Run `cargo test` and `cargo clippy -D warnings`: clean.

### Task 5: Plugin layer

**Files:** `src/lib.rs`, `build.rs`, `permissions/default.toml`.

**Interfaces:**
- **`init_with<R>(hooks: Arc<dyn ChatHooks>) -> TauriPlugin<R>`:** opens `ChatStore` in the app data folder (`chats.sqlite`), builds the `Supervisor`, and manages `Chats(Arc<Supervisor>, Arc<ChatStore>)`.
- **`init<R>()`:** the same, with default hooks.
- **Commands (camelCase args):**

  | Group | Commands |
  | --- | --- |
  | Chats | `chat_create {scope, runtime, primary?, folders?}` · `chat_list {scope}` · `chat_get {id}` · `chat_rename {id, title}` · `chat_delete {id}` |
  | Turns | `chat_events {id, after?}` · `chat_send {id, text, attachments, opts}` · `chat_stop {id}` · `chat_steer {id, text}` · `chat_set_runtime {id, runtime}` · `chat_set_extra {id, extra}` |
  | Folders and access | `chat_folders_set {id, primary, folders}` · `access_respond {id, request, allow}` |
  | Files | `attachment_save {name, bytes}` |
  | Sign-in | `agents_status` (Claude and Codex) · `codex_login_start` · `codex_login_cancel` · `codex_login_url` |
  | Connections | `connections_list` · `connection_save` · `connection_delete` · `connection_test` |

- **Events:** `voltron-chat://event {chatId, event}` · `voltron-chat://updated {chat}` · `voltron-chat://access {chatId, request}`.
- **Exit:** `shutdown_all` on app exit.

- [ ] **Write failing tests:**
  - Command handlers call the store and supervisor; they are plain functions tested without a window.
  - Permissions are generated for every command.
- [ ] Implement.
- [ ] Run `cargo test` and `cargo clippy`: clean.

### Task 6: Library — shared menus, chat store, backend and view

**Files:**
- **Promote to the core library:** `chrome/ContextMenu.tsx`, `MenuButton.tsx` and `InlineRename.tsx` from Forge, with their tests.
- **Create in `src/chat`:** `backend.ts`, `store.ts` (`useSyncExternalStore`), `turns.ts`, `models.ts`, `slash.ts` and `usage.ts` (ported), plus `ChatView`, `AgentTurn`, `Composer`, `UserBubble`, `ChatMenu`, `ContextBar` and `AccessCard`.
- **Tests:** port Forge's `ChatView.test`, `Composer.test`, `messages.test`, `ChatMenu.test` and the `turns`/`slash`/`usage`/`models` tests, each against a fake `ChatBackend`.

**Interfaces:**
- **`ChatBackend`:** methods mirroring Task 5's commands (async), plus `onEvent(chatId, cb)`, `onUpdated(cb)`, `onAccess(cb)` (each returns an unsubscribe), `pickFolder(): Promise<string | null>`, `openUrl(url)`, `confirm(message): Promise<boolean>` and `fileUrl(path)` (for attachment previews).
- **`createChatStore(backend)`:** `{ getState, subscribe, load(chatId), send, stop, steer, … }`. One store per backend, shared by every view of a chat (**Review Focus 5**).
- **`ChatView`'s props:**
  - Data: `chatId`, `backend`, `store`, `modelOptions` (from `useModelOptions(backend)`).
  - Slots: `headerActions?`, `menuItems?(chat)`, `turnActions?(step)`, `beforeComposer?`.
  - Callbacks: `onError?(message, error)`.

- [ ] Port the tests and watch them fail.
- [ ] Port the code. Forge-only pieces (workspace lookup, `openPanel`, toasts, review) become slots or callbacks. The context bar shows the primary folder and added folders as chips, with **Add folder…** (`backend.pickFolder` → `chat_folders_set`). `AccessCard` shows "Allow access to `<path>`?" (Allow / Deny; Allow disabled with "doesn't exist" when `exists` is false).
- [ ] **Add:** two `ChatView`s on one chat both show a sent message and streamed events in order (**Review Focus 5**).
- [ ] Run `npm test`, `test:types` and `lint`: green.

### Task 7: Library — Chat tool, tool settings, Models section, Tauri adapter

**Files:**
- `tools/tool.ts`: add `settings`, and `toolSettingsSections(defs): { id, label, icon?, render }[]`.
- `chat/chat-tool.tsx`.
- `chat/models/{ModelsSection,ConnectionsCard,ConnectionForm}.tsx`, ported with their tests.
- `chat/tauri.ts` and its test.
- `terminal/terminal-tool.tsx`: settings for font and text size, saved in `localStorage` under `voltron.terminal` and applied as CSS variables `--terminal-font-size` / `--font-mono`.
- Build entries `chat` and `chat-tauri`; package exports `./chat` and `./chat/tauri`.

**Interfaces:**
- **`chatTool({ backend, store, scope, defaultFolder?, runtime? = "claude-code" })`** returns a `ToolDefinition` (id `chat`, `multiple`, `settings` = Models). Each tab is one chat in `data.chatId`; a new tab calls `chat_create`. The tab title is the chat's title.
- **`tauriChatBackend()`** returns a `ChatBackend`.

- [ ] **Write failing tests:**
  - `toolSettingsSections` returns sections for the allowed tools only, in config order.
  - The Chat tool creates a chat for a new tab and reopens it after a remount.
  - `ModelsSection` matches Forge's Models tab tests.
  - The adapter maps every method to its command and routes the events.
  - Terminal settings apply the CSS variables and persist.
- [ ] Implement.
- [ ] Build. Pack check: the core entry has no `react-markdown`, `@tauri-apps` or `@xterm` imports.
- [ ] Run all library checks: green.

### Task 8: Forge — Rust adoption

**Files:**
- Forge `src-tauri`:
  - Add `ForgeHooks`: `context` gives workspace folders (primary first), the project-notes folder and instruction, and the To do MCP server; `chat_deleted` removes the chat's to-dos.
  - Register `tauri_plugin_voltron_chat::init_with(hooks)`, and call `mcp::maybe_run()` in `main` beside Forge's To do server mode.
  - Run `migrate_from_forge` at startup.
  - Grant `voltron-chat:default`.
  - Remove the moved modules from `forge_core` and the moved commands.
  - `chat_set_pr` → `chat_set_extra`.
  - Workspace delete → delete its chats through the plugin (Forge's To do cleanup runs through `chat_deleted`).
- Forge tests that stay: `todos`, `git`, `github`, `files` and `store` (workspaces).

**Interfaces:** consumes Tasks 3–5.

- [ ] **Write failing tests:** `ForgeHooks::context` returns the workspace folders, notes and To do server for a fixture workspace; a missing primary folder gives Forge's existing error.
- [ ] Implement.
- [ ] Run `cargo test --workspace` and `cargo clippy -D warnings`: green.
- [ ] **Manual:** `npm run tauri dev`. Your existing chats are listed and open with their history, and a new message runs.

### Task 9: Forge — UI adoption

**Files:**
- Forge `src`: the main area renders `ChatView` from `@jordanpapaleo/voltron-ui/chat` for the open chat, with Forge's slots:
  - header pills
  - menu items: review, PR
  - turn actions: "Open in Terminal" → Agent tool
  - `beforeComposer`: the PR bar
- The left nav's chat rows read from the shared store.
- **Settings:**
  - **Models** = `ModelsSection`, through `toolSettingsSections(FORGE_TOOLS…)`.
  - **Terminal** section (moved from Typography).
- **Remove** Forge's chat components, the chat and codex stores, `model-options`, `models`, `turns`, `slash`, `usage` and the connections UI, along with their tests (they now live in the library).
- `lib/api.ts` drops the moved commands.

- [ ] **Write failing tests:**
  - Forge's app-level tests: opening a chat from the left nav shows its messages in the shared view; review and PR menu items appear through slots; Settings has Models and Terminal sections.
- [ ] Implement.
- [ ] Run all four gates: green.
- [ ] **Jordan validates:** chats with Claude Code and Codex, a connection model, add folder, an access request, Codex sign-in, review, PR bar, and the terminal settings.

## After phase 1

**Phase 2** plan: Helm, Compass and Judgement adopt the Chat tool and the tool settings sections; Helm's assistants and Writer, and Compass's chat, are removed. **Phase 3:** the Compass gateway option.
