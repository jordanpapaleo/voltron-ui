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
    <AppFrame collapseBelow={900}>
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

- **Opening tools:** "+" opens a tool as a new tab. A tool without `multiple` that is already open gets focused instead, and `dock.openTool(tool)` does the same for deep links.
- **Rearranging:** drag a tab onto another group's tab strip or center to move it there, or onto a group's edge to split there. Drag a group by its ⠿ grip onto another group's edge to place it on that side, or onto its center to merge its tabs into that group.
- **Drop targets:** the center zone is the middle half of a group, the gutters between groups count as the nearest group, and nothing is disabled. Dropping onto the group you're dragging from is allowed and changes nothing.
- **Emptied groups** close, except the last group, which shows an empty state with "+".
- **Tab content stays mounted** through activate, move, split and expand.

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
| `AppFrame`, `AppFrame.Body`, `useFrameNarrow` | The window column. `collapseBelow` collapses side panels in narrow windows; a panel with a rail shows its rail, so navigation is always reachable. |
| `Toolbar`, `Toolbar.DragRegion` | The title-bar strip: Tauri drag regions, plus room for the macOS traffic lights. |
| `SidePanel` | A controlled, resizable side panel; its `collapsed` slot holds an `IconRail`. |
| `PanelSeparator`, `usePanelResize` | Drag and arrow-key resizing with preview and commit. |
| `Main` | The main landmark, with one configurable scroll owner. |
| `PanelToggle`, `IconButton`, `PanelIcon` | Toolbar and rail buttons. |
| `IconRail` (`.Spacer`, `.Divider`) | The 52px collapsed left column. |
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
