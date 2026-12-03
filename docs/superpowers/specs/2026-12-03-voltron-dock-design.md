# Voltron UI — Dock: tabbed pane workspaces (right panel first)

Date: 2026-12-03 · Status: approved in conversation (Jordan picked option 1, "each area keeps its own tab strip").

## Why

Jordan sees the left, center and right regions as the same thing: a configurable workspace where any content can be added, instead of a fixed layout, saved per user. The right panel goes first, then the left, then the center. In each region, content lives in **tab groups**, like Herdr's tabs and VS Code's editor groups. A "+" adds a tool as a new tab. Opening a second Chat or Terminal is just "+" again. Splitting doesn't copy a tool; it places the current tab in its own area to the right, left, top or bottom.

## Goals

- **One Voltron component, `Dock`, usable for every region.** It is a pane layout (step 2's model) whose panes are tab groups.
- **Each group** has a tab strip (tabs with icon, title, optional badge, close ×), a **"+"** menu of the app's tools, and the shared header actions:
  - **Split right** and **Split down**: move the active tab into a new group on that side (disabled when the group has only one tab).
  - **Expand/Collapse**: the group fills the dock and comes back.
  - **Close**: closes the group and its tabs.
- **Tools are registered by the app:** `{ id, label, icon?, multiple?, disabled? }`.
  - Choosing a tool from "+" opens it as a new tab in that group.
  - A tool without `multiple` that's already open is focused instead.
  - A `disabled` reason shows as a greyed menu item with the reason, like Herdr's "not installed".
- **Tabs:** click to activate, × to close, drag onto another group's tab strip to move there, or onto a group's edge to split there.
  - Closing a group's last tab removes the group, unless it's the dock's only group, which then shows an empty state with "+".
- **Tab content stays mounted** when it moves between groups, splits, or is hidden behind another tab, so terminals and chats keep their state. Tabs are rendered flat, keyed by tab id.
- **Saved per app**, with a small store (`createDock`). Apps may keep one dock per context (Forge: one per workspace).
- **Deep links:** `dock.openTool(toolId)` focuses an existing single-instance tab or opens a new one, for things like Forge's `openPanel("todo")`.

## Non-goals (this step)

- The left and center regions. Next steps; the center's single-pane `PaneWorkspace` stays for now.
- Moving a tab from one region to another (right ↔ center).
- Persisting each tool's internal state. That stays with the tool and app, as today.

## Design

### Model (`src/dock/model.ts`, pure)

```ts
interface DockTab { id: string; tool: string; data?: unknown }   // data: app-owned JSON, e.g. a note id
interface DockGroup { tabs: DockTab[]; activeTabId: string | null }
interface DockState { layout: PaneLayoutState; groups: Record<string, DockGroup> }  // layout pane ids = group ids
```

Operations, each returning new state (or the same object when nothing changes):

| Operation | What it does |
| --- | --- |
| `emptyDock(groupId)` | One empty group. |
| `openTab(state, tab, groupId = active group)` | Adds the tab and activates it and its group. |
| `findTab(state, predicate)` | Looks up a tab. |
| `activateTab(state, tabId)` | Activates the tab and its group. |
| `closeTab(state, tabId)` | Removes the tab. Its neighbour becomes active. An emptied group is closed, unless it's the only one. |
| `moveTab(state, tabId, targetGroupId, index?)` | Moves the tab into another group. The source closes if it's emptied. |
| `splitTab(state, tabId, edge, newGroupId)` | Moves the tab into a new group beside its group (left/right → row, top/bottom → column; left/top → before). No-op when the tab is alone in its group. |
| `closeGroup(state, groupId)` | Removes the group and its tabs. The last group stays, emptied. |
| `toggleMaximizeGroup`, `resizeGroups` | Delegate to the pane model. |
| `validateDock(raw, fallback)` | Checks the pane layout plus groups: every layout pane has a group, tab ids are unique, active ids exist. |

### Store

`createDock({ storageKey, initial })` → `getState`, `subscribe`, the operations above as methods, `openTool(toolId, data?)`, and `useDock(dock)`.

### Parts

| Part | Responsibility |
| --- | --- |
| `Dock` | Props: `dock`, `tools: DockTool[]`, `children: (tab) => <Dock.Tab …>`, `newId?: () => string` (default random). Renders group frames from `computeRects`, then all tabs' content flat, keyed by tab id, positioned over each group's body (only the active tab in each group is visible); dividers; drag. |
| `Dock.Tab` | Element the render function returns: `title`, `icon?`, `badge?`, `children` (the content). The Dock reads its props for the strip and renders its children as the body. |
| Group frame | Tab strip, "+" menu, header actions; the same `vt-pane` look as `Pane`. The active group is highlighted when there are several. |
| "+" menu | A popover listing the tools. Menu items with `role="menuitem"`; arrow keys, Enter, Escape; disabled items show their reason. |
| Tab drag | Pointer events (as in step 2). Over another group's strip → move there. Over a group body's edge zone → split there. Over its center → move there. |
| Group grip | ⠿ at the start of each header, never disabled. Drag onto another group's edge → place the group there; onto its center → **merge** its tabs into that group (Jordan: "move it back … with a center drop"). Dropping on itself changes nothing. The center zone is the middle 50%, and gutters count as the nearest group. |

### Apps (right panel)

| App | Tools | Starting layout | Saved as |
| --- | --- | --- | --- |
| Compass | Chat (multiple) | one Chat tab | `compass.dock.right` |
| Forge | To do, Terminal, Files, Browser, Usage, Changes, PR (single); badges for open to-dos and changed files | one group with the tab the workspace had open | `forge.dock.<workspace>`, replacing `panel.tab`. `openPanel(tab)` becomes `openTool`. Open and width stay in the panel store. |
| Judgement | none yet | empty group ("+" lists nothing; empty state says so) | `judgement.dock.right` |
| Helm | Each enabled tool (single), plus Note (multiple; pinned notes become Note tabs, still capped at 12 by the pin store) | the current pins and tools | `helm.dock.right`; the feature map is updated |

## Testing

- **Model:** every operation, including emptied groups, the last-group rule, split no-op, moves that keep the active tab sensible, and validation of corrupt data.
- **Dock:**
  - "+" lists tools and opens tabs; single-instance tools focus the existing tab; disabled reasons show.
  - Tab activate and close.
  - Split right and down move the active tab, and stay disabled for a lone tab.
  - Tab content stays mounted (same DOM node) across activate, move and split.
  - Expand and close a group.
  - Drag a tab to another strip, and to an edge.
  - Keyboard in the "+" menu.
- **Apps:** each right panel renders a dock with its tools; existing panel tests updated (Forge deep links, Helm pins, Compass chat).
