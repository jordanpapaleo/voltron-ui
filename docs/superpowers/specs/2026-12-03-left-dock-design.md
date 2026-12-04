# Voltron UI: the left panel is a Dock

## Intent

Jordan wants every app's layout to be consistent. The left panel should work exactly like the right panel, and like the center's panes, so that any future arrangement is possible without new layout code. This isn't about one feature someone needs today. It's about what could be imagined tomorrow.

Helm is the model. A user adds the navigation pieces they want and leaves out the rest. One person keeps only All Notes. Another drops Tags and Projects. Another wants Kanban but not Dashboard or Eisenhower. The notes list with search, which today is the second column and opens as a "Notes" tab in the center, becomes a window in the left panel.

Jordan also wants panels to stop hiding themselves: "It is not a UX win to do things people do not ask for."

## Goals

- **The left panel is a Dock.** It uses the same component and behaviour as the right panel: tabs, "+", split, maximize, close and drag. Each app declares which tools may go on the left through its `ToolConfig.left` list.
- **Locked windows.** Some pieces can't be removed or edited, like Helm's header block ("⚓ Helm", "← Leave project"). A locked window shows no tab bar and no controls. It can't be closed, moved, split, merged into or dropped on.
- **Vertical stacking by default.** The default left layout stacks each app's groups top to bottom as split windows, so it looks like today.
- **Helm's groups become tools:**
  - **Header:** "⚓ Helm" plus "← Leave project" when inside a project. Locked.
  - **Views:** Dashboard, Eisenhower, Kanban, Link.
  - **Vaults:** the vault list plus "+ Add Vault".
  - **Projects:** the project tree plus its "+".
  - **All Notes:** the folders under All Notes. Its window gains the "add folder" button, and the separate FOLDERS heading is removed.
  - **Tags:** the tag tree.
  - **Notes:** the notes list with search and new-note button, moved out of the center.
- **Projects are always on** in Helm. The "Enable Projects" setting is removed. Project features are always available, and the Projects window is in the default left layout. A saved `enableProjects` value is dropped on load (Jordan).
- **No automatic hiding.** Side panels never close or collapse on their own. Only the user opens and closes them. The library's `collapseBelow`/`narrow` behaviour is removed.
- **Every app follows the same rules.** Forge, Judgement and Compass also get a left Dock, with a locked header window and their nav split into groups.

## Non-goals

- **No new navigation features.** The groups keep their current behaviour and only move into windows.
- **No per-link view tools.** Views is one tool. Hiding individual links (for example, keeping Kanban but not Dashboard) is a later setting on the Views tool. See "Left to the builder".
- **No change to the right panel's tools or the center's panes**, beyond sharing the new locked-window capability.

## Anti-goals

- **The app does things the user didn't ask for.** Auto-hiding, auto-collapsing, or reshuffling windows on resize all count.
- **Left and right behave differently.** One component serves both. Any difference must be a config value, not separate code.
- **A locked window shows controls that do nothing.** Locked means no controls at all.
- **The user loses the ability to navigate.** If the user closes every left window, or closes the left panel, the icon rail still shows. Jordan's standing rule is "never hide the left rail". "+" on the rail or panel brings windows back.

## Constraints

- **The library already has the parts:**
  - `Dock`, with its model in `src/dock/model.ts`. Its splits support `row`/`column`, through `splitTab` with top and bottom edges.
  - `ToolDefinition` and `ToolConfig` with a `left` region, and `toolsFor`.
  - `SidePanel` and `AppFrame` in `src/layout`. The `narrow`/`collapseBelow` logic is what gets removed.
  - `IconRail`.
- **Composition and slots.** App-specific content lives in each app's tool definitions, not in the library.
- **Per-user persistence.** The left dock saves like the right one does (per app, and per workspace where the app already scopes it, as Forge does). A saved layout that refers to a tool the app no longer offers loads with that window dropped (existing rule).
- **Helm specifics:**
  - Helm's CLAUDE.md rules apply: the feature map, `reportError`, and bundled `uil:*` icons only.
  - `LeftColumn.tsx`, `NoteListPanel.tsx`, `CollapsedSidebar.tsx`, `TagTree.tsx` and the sidebar components are split into tools without losing behaviour. That includes drag-and-drop of notes onto folders, vaults and tags, and context menus.
- **Order:** library first, then Helm (the model), then Forge, Judgement and Compass.

## Approaches

1. **The left panel uses the same Dock as the right panel. Chosen.**
   - Each group is a tool, and the default layout stacks them as split windows.
   - The Dock gains a locked-window state.
   - Left and right become the same thing, so every future tool can go in either panel.
   - Cost: the locked state and a thin per-window header in the stack.
2. **The left panel uses the center's pane workspace.** It already splits and drags, but it has no "+" or tool list. Adding and removing would be built a second time, and left and right would differ. Rejected.
3. **A new stack component for the left.** It's simplest, but it isn't the same as the other panels, which is the inconsistency Jordan is removing. Rejected.

## What Jordan decided

- **Consistency** is the goal.
- **Groups** for Helm: Header (read-only), Views, Tags, Projects, All Notes (with "add folder"; the FOLDERS heading is removed), and Vaults as its own group.
- **Notes list:** the list with search is a window in the left panel.
- **Read-only pieces** exist. Read-only removes all controls.
- **Defaults:** drop the Enable Projects setting so projects are always on, and stop auto-hiding panels.
- **Approach:** approach 1. Most of the left panel is stacked top to bottom.

## Left to the builder

- **Default sizes in the stack.** Header and Views fit their content. Notes takes the remaining space. The other groups share what's left.
- **Header heights:** how a single-tab window shows its title compactly in the stack (a group label like today's section headings, not a full tab strip).
- **"+" placement on the left Dock**, so it's reachable without crowding locked windows.
- **The rail when the left panel is closed:** which icons it shows (the app's views and "+"), following today's `IconRail`.
- **Hiding individual Views links:** if it's cheap, the Views tool gets a setting to pick its links. Otherwise it's a follow-up.
- **The other apps' groups:**
  - Forge: Header, Workspaces (with their chats).
  - Judgement: Header, its nav items.
  - Compass: Header, Nav (Gateway, Notifications, Configuration, Routing).
  - The builder may split these further where the nav already has clear sections.

## Calls made after the builder check (Claude's, for Jordan to check)

- **Locked:**
  - `ToolDefinition.locked?: true`. The Dock model enforces it, not just the UI: close, move, split, merge and drop are refused on a locked window, and nothing can be dropped onto it.
  - A locked tool listed in the app's default layout is re-inserted at the top on load if a saved layout lacks it.
- **Sizes:**
  - "Fit content" means seeded split ratios in the default layout only. The user can still drag every separator.
  - There's no new auto-size mode in the library.
- **Saved state:**
  - A saved center "Notes" tab is dropped, because Notes now lives on the left.
  - Users with no saved left dock get the default stack.
  - Tools added later don't appear in an existing saved left dock until the user adds them with "+".
- **Project scope:** each group keeps today's behaviour inside a project (no new nav features). The tools read the same stores as today.
- **Notes window:**
  - Single instance.
  - Search, selection and sort stay global, as today, so `NoteListPanel` moves over mostly unchanged.
  - The old "open Notes" action focuses the left Notes window, or adds it back.
- **Rail:** when the left panel is closed, clicking a rail icon reopens the panel and focuses that tool's window if the tool is there. Otherwise it only reopens the panel. "+" on the rail reopens the panel with its "+" menu.
