# Voltron UI — Reusable tools, starting with Terminal

Date: 2026-12-03 · Status: approved in conversation (Jordan chose option A: a shared Rust Tauri plugin).

## Why

Everything will become a reusable tool that any app can place in a region. The Terminal comes first. A tool has to be **100% the same in every app**, including the engine that runs the shell, so it's defined once in Voltron. Each app configures which tools it allows and which regions (left, center, right) each may go in.

## Goals

- **A standard tool definition** (`ToolDefinition`) and per-app **tool configuration** (`ToolConfig`: allowed tools per region). The Dock's "+" lists the tools allowed in its region, and each tool renders its own tabs. Apps can still use the Dock's render function for their own content during the transition.
- **The Terminal tool:** each tab is one shell session, and opening it again from "+" opens another (`multiple`). The session keeps running while its tab is hidden or moved. Closing the tab ends the session. After an app restart, a tab whose session is gone starts a fresh shell.
- **One shell engine for all apps:** `tauri-plugin-voltron-terminal`, a Rust crate in this repo. It is Forge's PTY manager, generalized with an app-chosen `scope` in place of Forge's workspace. Apps add the crate, register the plugin, and grant `voltron-terminal:default`.
- **The core library stays free of Tauri.** The Terminal UI talks to a `TerminalBackend` interface. The Tauri adapter lives in a separate entry point, and xterm only in the terminal entry.

## Non-goals (this step)

- Left and center regions as Docks. The config describes them now; they become Docks in later steps.
- Converting Forge's other right-panel tools (Files, Changes, …) to shared tools.
- Terminal tabs, splits or search inside one terminal.

## Design

### Tool definitions

```ts
type Region = "left" | "center" | "right";
interface ToolDefinition {
  id: string; label: string; icon?: ReactNode; multiple?: boolean;
  render(tab: DockTab, ctx: ToolContext): ReactElement<DockTabProps>;  // a <Dock.Tab>
  onClose?(tab: DockTab): void;        // e.g. end the shell
}
interface ToolContext { setData(data: unknown): void }                  // save tab state (e.g. session id)
type ToolConfig = Partial<Record<Region, string[]>>;                    // allowed tool ids per region, in "+" order
toolsFor(region, definitions, config): ToolDefinition[]
```

- `Dock` accepts `tools: (DockTool | ToolDefinition)[]`. A tab whose tool has `render` is drawn by that tool; otherwise the Dock's `children` render function draws it (the existing app tools).
- Closing a tab (its ×, or closing its group) calls the tool's `onClose`.
- The model gains `setTabData(state, tabId, data)`, and the store `setTabData(tabId, data)`.

### Terminal (front end): `@jordanpapaleo/voltron-ui/terminal`

```ts
interface TerminalBackend {
  open(opts: { scope: string; cwd?: string; command?: string }): Promise<{ id: string }>;
  write(id: string, data: string): Promise<void>;
  resize(id: string, cols: number, rows: number): Promise<void>;
  close(id: string): Promise<void>;
  buffer(id: string): Promise<string>;            // replay on remount
  exists(id: string, scope: string): Promise<boolean>;
  onOutput(id: string, cb: (data: string) => void): () => void;
  onExit(cb: (id: string, code: number | null) => void): () => void;
}
terminalTool({ backend, scope, cwd?, label? = "Terminal" }): ToolDefinition   // id "terminal", multiple
```

- **The tab title** is "Terminal", or the command it runs.
- **Content** is an xterm view (fit addon, theme from CSS variables, monospace font from `--font-mono`). On mount it reuses the tab's session (replaying its buffer) or opens a new one, then saves the session id in the tab's data.
- **When the shell exits,** the view says so and offers "Restart".

### Terminal (Tauri adapter): `@jordanpapaleo/voltron-ui/terminal/tauri`

`tauriTerminalBackend()` invokes `plugin:voltron-terminal|open|write|resize|close|list|buffer` and listens to the `voltron-terminal://output` and `voltron-terminal://exit` events.

### Rust plugin: `crates/tauri-plugin-voltron-terminal`

- **`PtyManager`:** ported from `forge_core::pty`, with `workspace_id` → `scope` and no `ts_rs`. It also gains `login_path()`, Forge's capped login-shell PATH lookup.
- **Commands:** `open { scope, cwd?, command? }`, where `cwd` defaults to the home directory and `command` runs instead of the login shell; plus `write`, `resize`, `close`, `list { scope }` and `buffer`.
- **Events:** `voltron-terminal://output {id,data}` and `voltron-terminal://exit {id,code}`.
- **State:** the manager is managed Tauri state (`Terminals`), so an app's own Rust code can use the same sessions. Forge does.
- **Permissions:** `default` allows all six commands.
- **Linking:** apps depend on the crate by path while linked (`../../voltron-ui/crates/…`) and by git tag at release.
- **Tests:** `cargo test` covers open/write/read, buffer, resize, close, list by scope, and the exit event.

### Apps

| App | Right-panel tools (`ToolConfig.right`) | Terminal scope / cwd |
| --- | --- | --- |
| Compass | chat, terminal | "compass" / home |
| Helm | its tools, note, terminal | the active vault / vault root |
| Judgement | terminal | "judgement" / home |
| Forge | todo, terminal (shared), files, browser, usage, changes, pr, plus a Forge "agent" tool (the agent's commands for the chat) | workspace id / primary folder; the dev server and PR/Git commands open a shared Terminal tab with that command |

Forge's own `term_*` commands and `forge_core::pty` are replaced by the plugin. Forge's Rust code that starts command sessions uses the plugin's `Terminals` state.

## Testing

- **Library:** tool config and `toolsFor`; Dock rendering through tool definitions, `onClose`, `setTabData`; the Terminal view with a fake backend (open, write, resize, replay, exit and restart, close ends the session); the Tauri adapter with mocked invoke and listen.
- **Rust:** `cargo test` on the plugin.
- **Apps:** the right panel offers Terminal under "+" and opens a session through the (mocked) backend; the existing suites stay green; each app's `cargo test` passes.
- **Manual:** in each running app, open two terminals, type, split, move, close.
