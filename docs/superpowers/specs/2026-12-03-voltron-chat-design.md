# Voltron UI — Chat as a reusable tool, with shared sign-in

Date: 2026-12-03 · Status: draft for Jordan's approval (questions answered)

## Why

The chat Jordan is using right now (Forge's main window) is a tool every app should have, and it should be **100% the same** in all of them: the conversation, the agents, the model picker and the sign-in. It replaces Compass's chat and Helm's assistants. Sign-in (Forge's Settings › Models: agent logins plus API connections with keys in the Keychain) becomes reusable too, so every app signs in the same way.

## Decisions so far (Jordan)

- **Full agent everywhere.** Claude Code or Codex runs in folders with tools, exactly like Forge. Helm's assistants can change notes.
- **The lightest folder model.** Each chat starts in the app's default folder (Helm: the vault). Folders are added from the chat ("Add folder…"), and the agent may **ask for access** mid-chat. Approving the request adds that folder to the chat.
- **Built like the Terminal:** a shared Rust plugin, a Chat tool in Voltron, and a separate entry point so the core stays light.
- **Order:** Forge first (parity, guarded by Forge's chat tests), then Helm, Compass and Judgement.
- **Helm's Writer** is replaced completely by what Forge has (the shared Chat and Models). Its Settings › Tools setup goes away.
- **Every reusable tool brings its own settings section,** and apps add these sections the same way, so setup is identical everywhere.
- **Compass** starts with the same sign-in as every app. Routing chats through its gateway is a later expansion.

## Goals

- **One chat engine:** `tauri-plugin-voltron-chat` (Rust). It is Forge's supervisor, the Claude Code and Codex drivers, launch, status, connections and Keychain secrets, plus a chat store of its own.
- **One chat UI:** `@jordanpapaleo/voltron-ui/chat`. It contains the chat view (messages, agent turns, composer, model and mode pickers, attachments, slash commands, steering), the Chat tool, and a **Models** settings section (agent status, sign-in, connections) that every app puts in its `SettingsDialog`.
- **Chat context:** a chat has a **primary folder** (cwd; editable) and **added folders**. The app supplies the default primary folder; folders are added in the chat or by approving an access request.
- **App hooks for app-specific extras.** Forge keeps its workspaces (which give its chats their folders), project-notes instructions, the To do tool server, PR badges and the review flow, without forking the chat.
- **No lost history.** Forge's existing chats and events move to the plugin's store once, on first launch.

## Non-goals

- Changing how the agents behave, what they can do, or Forge's chat features.
- Plain (non-agent) chat.
- A center or left Dock. Forge's chat stays in its main area; the Chat tool can sit in the right panel or, later, in any region.

## Design

### Crates (Rust)

| Crate | Contents |
| --- | --- |
| `crates/voltron-env` (new, small) | `login_path()` and `run_with_timeout`, shared by the terminal and chat plugins (the terminal's copy moves here). |
| `crates/tauri-plugin-voltron-chat` | From `forge_core`, nearly unchanged: `runtime/*` (claude, codex), `events` (ForgeEvent → `ChatEvent`), `supervisor`, `connections`, `secrets`, `agents_config`. Also its own SQLite store (chats, events, settings) in the app's data folder, the commands below, and events emitted to the window. |

**The chat store:**

```
chats(id, scope, title, runtime, runtime_session_id, model, connection, status,
      primary_folder, folders JSON, updated_at, extra JSON)
events(chat_id, seq, payload JSON, …)        -- as Forge's today
settings(key, value)                          -- connections live here, as in Forge
```

`scope` is the app's grouping (Forge: workspace id; Helm/Compass/Judgement: the app). `extra` holds app data (Forge: `prNumber`, `prUrl`, `prState`).

**Hooks:** `trait ChatHooks`, registered by the app at `init_with(hooks)`:

- `context(chat) -> ChatContext { primary, folders, standing_instructions, mcp_servers, env }`. The default uses the chat's stored folders. Forge's hook returns its workspace folders, its project-notes folder and instruction, and its To do MCP server, as today.
- `chat_deleted(chat)`. Forge cleans up its to-dos.

**Commands** (`plugin:voltron-chat|…`):

| Group | Commands |
| --- | --- |
| Chats | `chat_create {scope, primary?, folders?, runtime}` · `chat_list {scope}` · `chat_get` · `chat_rename` · `chat_delete` |
| Turns | `chat_events {id, after?}` · `chat_send {id, text, attachments, opts}` · `chat_stop` · `chat_steer` |
| Folders | `chat_folders_set {id, primary, folders}` (respawns an idle process with the new folders, as Forge does today) |
| Access | `access_respond {id, request, allow}` |
| Sign-in | `agents_status` (Claude Code and Codex installed / signed in) · `codex_login_start` / `codex_login_cancel` |
| Connections | `connections_list` · `connection_save` · `connection_delete` · `models_list` |

**Window events:** `voltron-chat://event {chatId, event}` · `voltron-chat://updated {chat}` · `voltron-chat://access {chatId, request}` · `voltron-chat://access-resolved {chatId, requestId}` (answered, or denied because its turn or agent ended).

**Access requests:**

1. The plugin's MCP tool `request_folder_access(path, reason)` is offered to every chat. The app's executable runs it in MCP mode, the same way Forge already runs its To do server (`voltron_chat::mcp::maybe_run()` in `main`).
2. The UI shows a card: "Allow access to `<path>`?" with Allow and Deny.
3. Allow adds the folder to the chat and respawns the process with it.
4. The agent's own permission prompts are unchanged.

**Forge's migration:** on first launch the plugin store is empty and Forge's old tables exist, so chats and events are copied over (`workspace_id` → `scope`; the PR fields → `extra`). The old tables are then left in place, read-only, for one release.

### Front end (`@jordanpapaleo/voltron-ui/chat`, `/chat/tauri`)

- **`ChatBackend`:** the interface for the commands and events above. `tauriChatBackend()` implements it.
- **`ChatView`:** Forge's `ChatView`, `AgentTurn`, `Composer`, `ChatMenu`, `UserBubble` and messages code, ported.
  - **State:** a `useSyncExternalStore` store, with no Zustand in the library.
  - **App-specific UI goes in slots:** `headerActions`, `menuItems`, `turnActions` (Forge: "Open in Terminal", review), `beforeComposer` (Forge: PR bar).
- **Context UI:** the chat header shows the primary folder and the added folders as chips, with **Add folder…** (a native folder picker the app provides through the backend). Access request cards appear inline.
- **`chatTool({ backend, scope, defaultFolder })`:** id `chat`, `multiple`. Each tab is one chat (`data.chatId`); a new tab creates a chat in `defaultFolder`.
- **`ModelsSection`:** Forge's Models tab (agent status, Codex login, `ConnectionsCard` and `ConnectionForm`), the Chat tool's settings.

### Tool settings (applies to every reusable tool)

- `ToolDefinition` gains an optional `settings: { id, label, icon?, render() }`.
- `toolSettingsSections(definitions)` returns the sections of an app's allowed tools, and each app renders them as `SettingsDialog.Section`s beside its own sections. Every app gets the same sections, in the same way, for the same tools.
- **Chat** brings **Models**. **Terminal** brings **Terminal**: font and text size, moved out of Forge's Typography.

### Apps

| App | Chat | Default folder | Notes |
| --- | --- | --- | --- |
| Forge (first) | Main area: the shared `ChatView` for the open chat; chats still listed under workspaces in the left nav | workspace folders (hook) | Hooks: folders, notes, To do server, PR, review. Store migrated. Settings › Models = `ModelsSection`. |
| Helm | Chat tool in the right panel; replaces the OpenAI and Claude Assistants **and the Writer** (with their Settings › Tools setup) | active vault | Settings gains Models (from the Chat tool) and Terminal. |
| Compass | Chat tool in the right panel; replaces Compass's chat | home | Same sign-in as every app. Routing through Compass's gateway is a later expansion (phase 3). Settings gains Models and Terminal. |
| Judgement | Chat tool in the right panel | home | Settings gains Models and Terminal. |

## Phases

1. **Plugin and library from Forge's code; Forge adopts** (parity). Forge's Rust and UI chat tests move to and are adapted in the crate and the library. Forge's own suites stay green, and its store is migrated.
2. **Helm, Compass, Judgement** adopt the Chat tool and the tool settings sections. Helm's assistants and Writer, and Compass's chat, are removed.
3. **Compass gateway:** an option to route Compass chats through its gateway, for example as a connection.

## Testing

- **Crate:** Forge's runtime, parser, supervisor and connections tests, ported, plus store migration, the hooks, folder changes and access requests.
- **Library:** Forge's chat UI tests ported to `ChatView` with a fake backend, plus the context chips, Add folder, access cards, the Chat tool and `ModelsSection`.
- **Apps:** Forge's existing chat tests pass against the shared view; each app's chat and Settings tests are updated; `cargo test` passes everywhere.
- **Manual:** run real Claude Code and Codex chats in each app; add a folder and approve an access request; sign in.

## Calls I made (Jordan to check)

- **Structure:** a small shared `voltron-env` crate for the PATH helper, and the access request as an MCP tool.
- **Store:** a store per app, owned by the plugin, with Forge's history migrated and the old tables kept for one release.
- **Scope:** Forge's chat list stays under its workspaces. The Terminal settings move out of Forge's Typography into the Terminal tool's own section.
