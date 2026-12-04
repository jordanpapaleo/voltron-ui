# Voltron UI

<img src="assets/voltron-icon.png" alt="Voltron UI combined lion" width="128" />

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
- **Unavailable controls are hidden, never disabled.** A control that can't act right now (can't split, only one pane to close or expand) is not rendered; a greyed button reads as "enable me". The same rule applies to the Dock headers.
- **Hiding controls by config:** `controls` on `PaneWorkspace` and `Dock` turns controls off on purpose. `controls="none"` hides them all (the title stays; use it for a main panel); or pass `{ split, maximize, close, add, grip }`, each default `true`. `add` (the "+" tool menu) and `grip` (the move handle) apply to the Dock; `close` also hides each tab's close button.

  ```tsx
  <PaneWorkspace layout={appPanes} controls="none">{/* … */}</PaneWorkspace>
  <Dock dock={rightDock} tools={TOOLS} controls={{ split: false }} />
  ```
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
  - A small gap and a thin divider separate the tab's `actions` from the Dock's controls, in both headers.
  - **Don't use the plain "+" glyph for a tool action** (e.g. "New project"): "+" is the Dock's add-tool control, and two side by side read as one. Use a distinct icon (a document-plus, folder-plus, pencil…) and a specific label.
- **The "+" menu** opens in a portal on `<body>`, at a fixed position under its button (right edges aligned). It flips above the button when there's no room below and stays inside the viewport, so a window's rounded card never clips it and it can overlap other windows. Arrow keys, Enter, Escape (focus back to "+"), Tab (closes) and outside clicks work as before. `ContextMenu` (and `MenuButton`, `ChatMenu`) also render in a portal.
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

## Back/Forward history

Browser-style navigation history. Each app decides what a "place" is (a view, a note, a chat, a screen) and keeps its own store; history isn't persisted.

```tsx
import { createHistory, HistoryButtons, useHistory, useHistoryShortcuts } from "@jordanpapaleo/voltron-ui";

type Place = { view: "home" } | { view: "chat"; chatId: string };
export const nav = createHistory<Place>({ initial: { view: "home" } }); // same?, max? (default 100)

nav.push({ view: "chat", chatId }); // go somewhere: drops forward steps; false if already there
const place = useHistory(nav, (s) => s.current); // or useHistory(nav) for the whole state
// The selector must return a stable value (a field, not a new object/array), or React loops.

<Toolbar>
  <PanelToggle {...layout.toggle("left")} />
  <HistoryButtons history={nav} />   {/* ← → with "Back (⌘[)" / "Forward (⌘])" tooltips */}
  <Toolbar.DragRegion />
</Toolbar>

function App() {
  useHistoryShortcuts(nav); // once, at the root
}
```

- **Store:** `getState()` returns `{ entries, index, current, canBack, canForward }` (a new object only when something changed). `push(entry)` adds a step, dropping forward steps and the oldest beyond `max`; pushing the current place again (by `same`, default JSON equality) does nothing and returns `false`. `replace(entry)` swaps the current step (redirects). `back()` / `forward()` return `false` at the ends. `reset(entry)` starts over (no-op if history is already just that entry). `subscribe(listener)` for side effects that must follow every move (e.g. selecting a note).
- **Shortcuts:** ⌘[ / ⌘] and ⌘← / ⌘→, skipped while typing in an input, textarea, select or contenteditable (`isTyping`), during IME composition, and when Shift, Option or Ctrl is held; mouse back/forward buttons (`mouseup` buttons 3 and 4). `useHistoryShortcuts(nav, { enabled: false })` turns them off.
- **Not steps:** side-panel tab switches and dock rearranging. Push only real places.

## Settings

Every app's Settings window is a `SettingsDialog`: sections listed on the left, the chosen one on the right. Every app shows the same sections in the same order, and the common ones come from the library.

```tsx
import {
  orderSettingsSections, SettingsDialog, themesSettingsSection, toolSettingsSections,
  typographySettingsSection, type ToolSettings,
} from "@jordanpapaleo/voltron-ui";

const sections: ToolSettings[] = orderSettingsSections([
  { id: "general", label: "General", icon: <SlidersIcon />, render: () => <GeneralTab /> },
  typographySettingsSection(),
  themesSettingsSection({ value: themeId, onChange: setTheme }),
  ...toolSettingsSections(TOOLS, CONFIG), // Models (Chat), Terminal
  { id: "sync", label: "Sync", render: () => <SyncTab /> }, // the app's own
]);

<SettingsDialog onClose={close} defaultSection="general">
  {sections.map((s) => (
    <SettingsDialog.Section key={s.id} id={s.id} label={s.label} icon={s.icon}>
      {s.render()}
    </SettingsDialog.Section>
  ))}
</SettingsDialog>
```

### Order

`orderSettingsSections(sections, idOf?)` returns a new array: **General** first, then the common sections in `COMMON_SETTINGS_ORDER` (`general`, `typography`, `themes`, `models`, `terminal`, keyed by section id; any missing are skipped), then the app's own sections in the order given. Pass `idOf` for items whose id isn't `.id`.

### Typography (shared)

One Typography section for every app: **Font** (System / Serif / Mono), **Font size** (12–24px), **Line height** (1.2–2.2), a preview sentence, and **Restore Defaults**.

```tsx
// main.tsx, before the first render (like applyTerminalSettings):
applyTypography({
  defaults: { fontSize: 16, lineHeight: 1.7 },        // optional; library default: system, 14px, 1.6
  migrateFrom: () => ({ fontSize: oldSettings.fontSize }), // optional; runs once
});
```

- **Saved** in localStorage under `voltron.typography` (only what the user changed). Values are validated on load: unknown fonts and keys are dropped, numbers are clamped into range.
- **Applied** as CSS variables on `:root`: `--vt-font-family`, `--vt-font-size` (px) and `--vt-line-height` (unitless). `applyTypography` also sets `data-vt-typography` on `:root`, which opts the page into the library's typography styles: `body` text, `.vt-text` (put it on content surfaces such as a note editor or reading view) and chat prose all follow. Chrome with its own fixed sizes (tab strips, labels) doesn't change.
- **When adopting, remove the app's own `body` (and `html`/`#root`) `font-family`, `font-size` and `line-height` rules.** The library's rules sit in `@layer components`, so any unlayered app rule for the same properties wins silently and the setting appears to do nothing. Content surfaces with their own typography should use `.vt-text` (or `var(--vt-…)`) instead of their own font variables.
- **`migrateFrom`** copies an app's old saved values the first time (nothing saved under `voltron.typography` yet). Its result, even empty, is saved, so it never runs again, and Restore Defaults never re-imports.
- **`typographySettingsSection({ defaults? })`** returns `{ id: "typography", label: "Typography", icon, render }`. `<TypographySettings />` is the section's body on its own. Without `defaults`, both use the ones given to `applyTypography`.
- **Code:** `getTypography()`, `setTypography(patch)`, `resetTypography()`, `onTypography(listener)`.

### Themes

The 15-theme catalog (`THEMES`, `injectThemeStyles`, `applyTheme`, `findTheme`) is shared, so a theme looks the same in every app. Each app still decides where its choice is saved: `themesSettingsSection({ value, onChange, themes? })` wraps `ThemePicker` as the `themes` section; build it during render with the current value.

Small labelled controls for an app's own sections: `SettingRange`, `SettingSelect`, `SettingToggle`.

## What's in the box

| Export | What it does |
| --- | --- |
| `AppFrame`, `AppFrame.Body` | The window column. Side panels never hide themselves: a narrow window clamps them, and only the user closes them. A closed panel with a rail shows its rail, so navigation is always reachable. |
| `Toolbar`, `Toolbar.DragRegion` | The title-bar strip: Tauri drag regions, plus room for the macOS traffic lights. |
| `SidePanel` | A controlled, resizable side panel; its `collapsed` slot holds an `IconRail`, and `footer` is a fixed bottom row (e.g. Settings) below the content. |
| `PanelSeparator`, `usePanelResize` | Drag and arrow-key resizing with preview and commit. |
| `Main` | The main landmark, with one configurable scroll owner. |
| `PanelToggle`, `IconButton`, `PanelIcon`, `ArrowLeftIcon`, `ArrowRightIcon` | Toolbar and rail buttons. |
| `createHistory`, `useHistory`, `HistoryButtons`, `useHistoryShortcuts` | Back/Forward navigation history: the store, its toolbar buttons, and the keyboard and mouse shortcuts. |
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
