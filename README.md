# Voltron UI

Shared UI for Forge, Helm, Judgement and Compass: one look, one behavior, fixed in one place.

The library is small, controlled React parts that each app composes. The app owns its content and state; Voltron owns the frame, the panel behavior and the styling.

## Install

While developing alongside the apps, link the local checkout and rebuild on change:

```bash
# in each app
npm install ../voltron-ui
# in voltron-ui
npm run build:watch
```

Releases are installed from a pinned GitHub Release asset, never a branch:

```bash
npm install https://github.com/jordanpapaleo/voltron-ui/releases/download/vX.Y.Z/jordanpapaleo-voltron-ui-X.Y.Z.tgz
```

Then add the stylesheet and let Tailwind see the components' classes. The apps use Tailwind 4 and daisyUI 5. In the app's main CSS file, write the `@source` path relative to that file:

```css
@import "tailwindcss";
@import "@jordanpapaleo/voltron-ui/voltron.css";
@plugin "daisyui";
@source "../node_modules/@jordanpapaleo/voltron-ui/dist";
```

## Compose the frame

```tsx
import {
  AppFrame, createPanelLayout, IconRail, Main, Nav, PanelToggle, SidePanel, Toolbar, usePanelLayout,
} from "@jordanpapaleo/voltron-ui";

// Module level: menus, shortcuts and stores can call it directly.
export const appLayout = createPanelLayout({ storageKey: "myapp.panels", left: {}, right: {} });

export function AppShell({ children }: { children: React.ReactNode }) {
  const layout = usePanelLayout(appLayout);
  return (
    <AppFrame>
      <Toolbar>
        <PanelToggle {...layout.toggle("left")} />
        <Toolbar.DragRegion>{/* breadcrumb */}</Toolbar.DragRegion>
        <PanelToggle {...layout.toggle("right")} />
      </Toolbar>
      <AppFrame.Body>
        <SidePanel {...layout.panel("left")} collapsed={<IconRail>{/* tiles */}</IconRail>}>
          <Nav label="Navigation">
            <Nav.Header>{/* brand, top actions */}</Nav.Header>
            <Nav.Body>
              <Nav.Section title="Views">
                <Nav.Row icon={<MyIcon />} current>Home</Nav.Row>
              </Nav.Section>
            </Nav.Body>
            <Nav.Footer>{/* settings */}</Nav.Footer>
          </Nav>
        </SidePanel>
        <Main>{children}</Main>
        <SidePanel {...layout.panel("right")}>{/* tools */}</SidePanel>
      </AppFrame.Body>
    </AppFrame>
  );
}
```

## Panes (Herdr-style workspace)

The main area is a pane workspace: a tree of rows and columns with panes at the leaves. Panes render flat, keyed by id, so splitting or moving a pane never remounts its content.

```tsx
import { createPaneLayout, Pane, PaneWorkspace, singlePane } from "@jordanpapaleo/voltron-ui";

export const appPanes = createPaneLayout({ storageKey: "myapp.panes", initial: singlePane("main") });

<Main>
  <PaneWorkspace layout={appPanes} onSplit={(id, direction) => null /* new pane id, or null */}>
    {(id) => (
      <Pane title="Chat" context="~/project" can={{ split: false, close: false, maximize: false, move: false }}>
        {/* content */}
      </Pane>
    )}
  </PaneWorkspace>
</Main>
```

- **Header actions:** Split right, Split down, Expand/Collapse, Close. Each needs its capability in `can` (all default off). Splitting also needs `onSplit`; close, expand and move need more than one pane.
- **Moving:** drag a pane's header onto another pane. An edge drop moves it beside that pane, and a center drop swaps the two. Escape cancels.
- **Dividers:** resize by dragging, or with the arrow keys (2% per step).
- **Model:** the pure functions (`splitPane`, `closePane`, `movePane`, `resizeSplit`, `toggleMaximize`, `computeRects`, `validatePaneLayout`) are exported for tests and custom stores.

## Dock (tabbed pane workspace)

A region (the right panel first, then the left and center) is a `Dock`: a pane layout whose panes are **tab groups**. Each group has a tab strip, a **+** menu of the app's tools, and the pane actions. Split right and Split down move the current tab into a new group on that side.

```tsx
export const rightDock = createDock({ storageKey: "myapp.dock.right", initial: emptyDock("main") });
const TOOLS = [{ id: "chat", label: "Chat", multiple: true }, { id: "changes", label: "Changes" }];

<Dock dock={rightDock} tools={TOOLS}>
  {(tab) => <Dock.Tab title="Chat" badge={3}>{/* content for tab.tool / tab.data */}</Dock.Tab>}
</Dock>
```

- **Window actions:** `<Dock.Tab actions={<IconButton size="sm" label="Add folder">…</IconButton>}>` puts the tool's own small icon buttons in its window's header, before the Dock's controls. Order: the tab's `actions`, then the Dock-wide `headerActions`, then "+" and the rest. Works in full and compact headers; in a multi-tab window the active tab's actions show. Locked windows have no header, so they show none.
- **Opening tools:** "+" opens a tool as a new tab. A tool without `multiple` that is already open gets focused instead, and `dock.openTool(tool)` does the same for deep links.
- **Rearranging:** drag a tab onto another group's tab strip or center to move it there, or onto a group's edge to split there. Drag a group by its ⠿ grip onto another group's edge to place it on that side, or onto its center to merge its tabs into that group.
- **Drop targets:** the center zone is the middle half of a group, the gutters between groups count as the nearest group, and nothing is disabled. Dropping onto the group you're dragging from is allowed and changes nothing.
- **Emptied groups** close, except the last group (or the last unlocked one), which shows an empty state with "+".
- **Tab content stays mounted** through activate, move, split and expand.
- **Focus or open:** `dock.focusTool(toolId)` activates that tool's tab and window and returns `true`, or returns `false` when it isn't open (e.g. a rail icon reopens the panel, then focuses).

### Stacked docks and locked windows (the left panel)

```tsx
const HEADER = { id: "header", tool: "header" };
export const leftDock = createDock({
  storageKey: "myapp.dock.left",
  initial: stackLayout([HEADER, { id: "views", tool: "views" }, { id: "notes", tool: "notes" }], [1, 2, 7]),
  locked: [HEADER],
});

<Dock dock={leftDock} tools={toolsFor("left", TOOLS, CONFIG)} compact />
```

- **`stackLayout(tabs, ratios?)`** stacks one window per tab top to bottom (`column` splits). Each window's id is its tab's id. `ratios` are any positive numbers, one per tab; otherwise the windows share the height equally. A locked window's ratio is ignored (see below).
- **Locked windows size to their content.** A locked window at the top or bottom of the stack (where `stackLayout` and `ensureLocked` put a header) takes its content's natural height, whatever the panel's height; the other windows share the rest by their own ratios. No separator borders or resizes it (the store refuses `resizeGroups` next to a locked window). Nothing to opt into: lock the tool. Give the header's content a natural height (padding and text, not `h-full`/`flex-1`). Saved ratios for the header, and `ensureLocked`'s `size`, are ignored for these windows. A locked window elsewhere (e.g. nested in a row) keeps its ratio.
- **Locked windows:** give the tool `locked: true` and pass its tab to `createDock({ locked })`. The store enforces it: the window can't be closed, moved, split, merged, maximized or dropped onto, never becomes the active group, and tools aimed at it open in the first unlocked window. On load, a locked tab missing from a saved dock is put back at the top (`ensureLocked`). The Dock draws it with its content only: no tab strip, no controls, no drop zone, and it isn't offered in "+".
- **`compact`:** a single-tab window in a vertical stack shows a 24px header (the grip, a small group label, then "+", expand and close) instead of a full tab strip. The grip moves the window exactly like the full header's (reorder in the stack, split beside, or merge into tabs on a center drop); locked windows have none. A second tab brings the strip back. Off by default (the right panel keeps full strips).
- **A fixed footer:** put Settings in `SidePanel`'s `footer`, not in a closable window. It renders below the panel's content (the Dock), with a top border, and stays when every window is closed. `IconRail`'s `footer` is the matching bottom row of the rail:

```tsx
<SidePanel
  {...layout.panel("left")}
  footer={<SettingsButton onClick={openSettings} />}
  collapsed={<IconRail footer={<SettingsButton onClick={openSettings} />}>…</IconRail>}
>
  <Dock dock={leftDock} tools={LEFT_TOOLS} compact />
</SidePanel>
```

## Tools (reusable blocks) and the Terminal

A tool is defined once (`ToolDefinition`: id, label, icon, `multiple`, `render(tab, context)` that returns a `<Dock.Tab>`, and an optional `onClose`). Each app lists the tools it allows in each region:

```tsx
import { Dock, toolsFor, type ToolConfig } from "@jordanpapaleo/voltron-ui";
import { terminalTool } from "@jordanpapaleo/voltron-ui/terminal";
import { tauriTerminalBackend } from "@jordanpapaleo/voltron-ui/terminal/tauri";

const TOOLS = [terminalTool({ backend: tauriTerminalBackend(), scope: "myapp", cwd: "/project" })];
const CONFIG: ToolConfig = { right: ["terminal"] };   // left / center / right

<Dock dock={rightDock} tools={toolsFor("right", TOOLS, CONFIG)} />
```

**Terminal:**
- **Sessions:** each tab is a shell session (or a fixed `command`, e.g. a dev server). Sessions keep running while tabs are hidden or moved, reattach after a remount, and start fresh after an app restart. Closing the tab ends the session.
- **Engine:** the Rust plugin in `crates/tauri-plugin-voltron-terminal`.
  1. Add the crate: by path while linked, by git tag at release.
  2. Register it with `.plugin(tauri_plugin_voltron_terminal::init())`.
  3. Grant `voltron-terminal:default` in the window's capability.
- **Entry points:** `@jordanpapaleo/voltron-ui/terminal` (xterm) and `/terminal/tauri` (Tauri) are separate, so the core import never pulls them in.

**Testing an app** that links Voltron:
- Add `@tauri-apps/api` to `resolve.dedupe`.
- Inline the library in Vitest: `test.server.deps.inline: [/voltron-ui\/dist/]`.
- Stub `matchMedia` and `ResizeObserver` for xterm.

## Settings

Every app's Settings window is a `SettingsDialog`: sections listed on the left, the chosen one on the right.

```tsx
<SettingsDialog onClose={close} defaultSection="themes">
  <SettingsDialog.Section id="typography" label="Typography" icon={…}>
    <SettingRange label="Text size" value={size} min={12} max={20} onChange={setSize} />
    <SettingSelect label="Font" value={font} options={["SF Mono", "Menlo"]} onChange={setFont} />
  </SettingsDialog.Section>
  <SettingsDialog.Section id="themes" label="Themes">
    <ThemePicker value={themeId} onChange={setTheme} />
  </SettingsDialog.Section>
</SettingsDialog>
```

The 15-theme catalog (`THEMES`, `injectThemeStyles`, `applyTheme`, `findTheme`) is shared, so a theme looks the same in every app. Each app still decides where its choice is saved.

## What's in the box

| Export | What it does |
| --- | --- |
| `AppFrame`, `AppFrame.Body` | The window column. Side panels never hide themselves: a narrow window clamps them, and only the user closes them. A closed panel with a rail shows its rail, so navigation is always reachable. |
| `Toolbar`, `Toolbar.DragRegion` | The title-bar strip: Tauri drag regions, plus room for the macOS traffic lights. |
| `SidePanel` | A controlled, resizable side panel; its `collapsed` slot holds an `IconRail`, and `footer` is a fixed bottom row (e.g. Settings) below the content. |
| `PanelSeparator`, `usePanelResize` | Drag and arrow-key resizing with preview and commit. |
| `Main` | The main landmark, with one configurable scroll owner. |
| `PanelToggle`, `IconButton`, `PanelIcon` | Toolbar and rail buttons. |
| `IconRail` (`.Spacer`, `.Divider`) | The 52px collapsed left column; `footer` is its bordered bottom row. |
| `Nav` (`.Header`, `.Body`, `.Section`, `.Row`, `.Footer`) | The left nav frame and rows. |
| `createPanelLayout`, `usePanelLayout`, `validateLayout` | Saved panel state: open/closed and widths, checked on load and clamped to bounds. |
| `clampWidth`, `DEFAULT_BOUNDS`, `useWindowWidth`, `isTyping` | Small shared utilities. |

The library has no app stores, Tauri calls, global shortcuts or icon-set dependency. Its own chrome icons are inline SVG; every other icon is a slot.

## Develop

```bash
npm install
npm run dev          # demo of the four app shapes on http://localhost:1460
npm test             # Vitest
npm run test:types   # tsc
npm run lint         # Biome
npm run build        # dist/: index.js, index.d.ts, voltron.css
```
