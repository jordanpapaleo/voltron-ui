# Voltron UI

<img src="assets/voltron-icon.png" alt="Voltron UI combined lion" width="128" />

Shared UI for Forge, Helm, Judgement and Compass: one look, one behavior, fixed in one place.

The library is small, controlled React parts that each app composes. The app owns its content and state; Voltron owns the frame, the panel behavior and the styling.

## Install

The apps build against a sibling checkout (`../voltron-ui`): npm `file:../voltron-ui` and the Rust crates' path deps. Its entry points live in `dist/`, which git doesn't track, so a fresh clone must be built before any app can use it. In CI and before an app release, run:

```bash
../voltron-ui/scripts/bootstrap.sh   # npm ci (its prepare builds dist/), then checks every export exists
```

`npm ci` or `npm install` inside voltron-ui builds `dist/` when it is missing (the `prepare` script). npm also runs that `prepare` when an app installs `file:../voltron-ui`: it leaves an existing `dist/` alone (never rebuilding under a running `build:watch`), and on a checkout that was never installed it stops with a message to run `scripts/bootstrap.sh` first. To pick up library changes, run `npm run build` (or `build:watch`) in voltron-ui. `npm run build` never removes `dist/` while it works, so an app's tests running at the same time always find a complete build.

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

Add Voltron's Vite plugin. In dev and in builds it sets `resolve.dedupe` to `VOLTRON_DEDUPE` (every Voltron peer dependency, plus ProseMirror), so the app and the library share one React, TipTap and ProseMirror. In dev it also reloads the app when `voltron.css` is rebuilt:

```ts
import voltronDevReload from "@jordanpapaleo/voltron-ui/vite";
export default defineConfig({ plugins: [react(), tailwindcss(), voltronDevReload()] });
```

Dedupe resolves each package from the app's own root, so **the app installs the peers it uses**. An app that uses `/markdown` (or opens markdown files in the `code` Editor) must install the editor peers listed under the markdown editor's dependencies below. It can no longer find them inside a linked `voltron-ui/node_modules`.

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

### Pinned tabs (a primary view in the center)

```tsx
const PRIMARY = { id: "primary", tool: "current" };
const centerDock = createDock({
  storageKey: "myapp.dock.center",
  initial: openTab(emptyDock("main"), PRIMARY),
  pinned: [PRIMARY],
});
// The app tool for it: { id: "current", label: "Chat", pinned: true }
```

- **A pinned tab can't be closed**, unlike a locked window it is an ordinary tab: it has a tab strip entry, moves, splits and shares its window with other tabs. It has no close button, isn't offered in "+", and Close group on its window closes only the other tabs (asking their tools first). With only the pinned tab open, Close group is hidden, so the header shows just "+" (and the grip, unless `controls={{ grip: false }}`).
- Give the tool `pinned: true` and pass its tab to `createDock({ pinned })`. The store refuses to close it, and on load a pinned tab missing from a saved dock is put back first in the active window (`ensurePinned`), matched by tool.

### Dropping saved tabs of tools that no longer exist

Pass `knownTools` to `createDock` with every tool id the app can render. On load, saved tabs whose tool isn't listed are closed (windows left empty close too, except the last), and `wasRestored` is `false` for them. Include tools that are only sometimes usable, such as one that needs an open folder, or their saved tabs are lost.

```tsx
createDock({ storageKey: "myapp.dock.right", initial, knownTools: TOOLS.map((t) => t.id) });
```

`pruneUnknownTools(state, ids)` is the same pruning as a pure function. Omit `knownTools` to keep every saved tab.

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

**`render` must depend only on `(tab, context)`.** The Dock memoizes each tab's rendered element on the dock state, `tools`, `children` and the store, so its own re-renders (a divider drag preview, a tab drag) don't re-render every tool. A host that passes a stable `tools` array and no `children` therefore won't re-run `render` when some other value changes. A tool that shows changing outside data (a store, settings, a backend) reads it inside the element it returns, with a hook or a subscription, not in `render` itself.

**Terminal:**
- **Sessions:** each tab is a shell session (or a fixed `command`, e.g. a dev server). Sessions keep running while tabs are hidden or moved, reattach after a remount, and close with the tab.
- **After an app restart:**
  - A shell tab whose session is gone starts a fresh shell.
  - A command tab never re-runs by itself. This covers a tab opened with `{ data: { command } }` and a tab of a tool with a `command`. It shows "Session ended" with Restart, and only Restart runs the command.
  - A tool-level `command` restarts on its own only with `autoStart: true` (for services such as a dev server). A tab's own `command` never does.
  - "Restored" comes from the Dock: `ToolContext.restored` / `DockStore.wasRestored(tabId)`.
- **Errors:** a session that can't start shows "Couldn't start: <reason>" in the tab and is passed to `onError`.
- **Tab data:** `TerminalData` (`{ sessionId?, title?, command? }`) is exported for apps that open terminal tabs themselves.
- **Engine:** the Rust plugin in `crates/tauri-plugin-voltron-terminal`.
  1. Add the crate: by path while linked, by git tag at release.
  2. Register it with `.plugin(tauri_plugin_voltron_terminal::init())`.
  3. Grant `voltron-terminal:default` in the window's capability.
- **Entry points:** `@jordanpapaleo/voltron-ui/terminal` (xterm) and `/terminal/tauri` (Tauri) are separate, so the core import never pulls them in.

**Testing an app** that links Voltron:
- `voltronDevReload()` in the Vite config supplies `resolve.dedupe` in Vitest too.
- Inline the library in Vitest: `test.server.deps.inline: [/voltron-ui\/dist/]`.
- Stub `matchMedia` and `ResizeObserver` for xterm.
- Module singletons persist across the tests in a file. Reset them in `beforeEach`: the chat client from `createChatClient`/`tauriChatClient` (`chats.reset()`) and a folder lookup from `createFolderLookup` (`chatFolder.reset()`).

**Chat in an app:**
- `tauriChatClient()` (from `/chat/tauri`) makes the app's chat engine and shared store on first use: `chats.backend()`, `chats.store()`.
- `createFolderLookup(lookup, onError, message)` with `useChatFolder(lookup, enabled?)` gives new chats their starting folder.
  - The app passes the lookup (for example its own chat folder in app data), so its folder policy stays explicit.
  - `useChatFolder` is `null` until the lookup settles, so Chat waits for it.

## Markdown editor (`/markdown`)

`@jordanpapaleo/voltron-ui/markdown` is a markdown editor with two surfaces over one text: **rendered** (TipTap rich text) and **source** (the raw markdown in a textarea). `MarkdownModeToggle` switches between them. It was ported from Helm's note editor and includes:
- code blocks with language colouring and a language picker;
- underline and highlight, saved as `<u>…</u>` and `==…==`. These are the only markup recognised beyond CommonMark: note HTML stays off, so any other tag (`<b>`, `<script>`, `<u class=…>`) stays literal text;
- Mermaid diagrams, which show the diagram until **Edit source**;
- find and replace;
- block commands: ⌘⇧D duplicate, ⌘⇧K delete, ⌥↑ / ⌥↓ move;
- the editor keyboard fixes;
- the shared editor chords.

The app owns loading, saving and frontmatter. The editor edits a markdown body.

```tsx
import { MarkdownEditor, MarkdownModeToggle, type MarkdownEditorHandle } from "@jordanpapaleo/voltron-ui/markdown";

const ref = useRef<MarkdownEditorHandle>(null);
<MarkdownModeToggle mode={mode} onModeChange={setMode} />
<MarkdownEditor
  key={doc.id}                      // one editor per document
  ref={ref}
  value={doc.body}                  // read when it mounts; reload with ref.current.setMarkdown()
  mode={mode}                       // "rendered" | "source"
  onEdit={scheduleSave}             // dirty only; save with ref.current.getMarkdown()
  onBlur={saveNow}                  // focus left the editor
  readOnly={locked}
  extensions={[MyDecorations]}      // app TipTap extensions (see the rule below)
  onOpenLink={(href) => openUrl(href)}
  onPasteImage={async (file) => ({ src: await saveAsset(file), alt: file.name })}
  resolveImage={(src) => displayUrl(src)}
  find={{ open, expanded, allowReplace, onExpand, onClose }}
  slots={{ toolbar, before, after, footer, overlay }}
/>
```

Other props:
- `onChange(markdown)` delivers the whole body on every edit. It serializes on every keystroke, so prefer `onEdit` with `getMarkdown()`.
- `placeholder`, `label`, `className` and `contentClassName` are also available.
- Giving `onModeChange` shows a built-in toggle at the end of the toolbar row.

The handle:
- `mode`, `editor` (TipTap, rendered mode only) and `textarea` (source mode only);
- `getMarkdown()` and `setMarkdown(text)`;
- `focus()`, which keeps the current selection;
- `getCursorTextOffset()` / `setCursorTextOffset(offset)`;
- `getScrollFraction()` / `setScrollFraction(fraction)`.

**Text contract:**
- **Edits only.** `onEdit` and `onChange` fire only for user edits. A load (mount, a new `value`, `setMarkdown`), a selection, a mode switch and a read-only change never fire them.
- **No edit, same bytes.** With no edit, `getMarkdown()` and the source text are the loaded text, byte for byte.
  - An edit undone back to the loaded document reports the loaded bytes again.
  - After a real edit, the whole body is re-serialized: `*` bullets become `-`, extra blank lines become NBSP paragraphs.
- **Lazy text.** `getMarkdown()` serializes on demand and caches the result until the next edit.
- **Loads are not undoable.** ⌘Z after a reload never brings the old text back.
- **CRLF in, CRLF out.** A CRLF body is edited as LF and reported with CRLF.
- **`value` is for real reloads.** A `value` equal to the current text, or to any text the editor reported since the last load (a late save echo), is ignored. Anything else replaces the text. Keep `value` stable per document and use `setMarkdown` for explicit reloads.
- **Mode switches keep everything.** Switching keeps edits, the caret (as a text offset) and the reading position (as a scroll fraction).

**Links and images:**
- Links never navigate the page. `onOpenLink(href)` is called on ⌘/Ctrl-click while editable, or on any click while read-only. Route it through your opener; in Tauri, the webview must not navigate.
- Remote `http(s)` images load when a document opens. Use `resolveImage` to rewrite or block them for untrusted files.

**Extension rule:** app extensions (`extensions`) may add decorations, plugins and keymaps. They must not add nodes, marks or markdown specs, or a no-edit round trip stops being byte-identical. They are read when the rendered surface mounts.

**Dependencies and dedupe:**
- TipTap, `tiptap-markdown`, `markdown-it`, `markdown-it-task-lists`, `lowlight`, `mermaid` and `dompurify` are optional **peer dependencies**. An app that uses the editor must install them, at the versions in `package.json`. Voltron's Vite plugin dedupes them from the app's root, so nothing is borrowed from a linked checkout.
- The app's extensions must share the editor's single copy of `@tiptap/core` and ProseMirror. `voltronDevReload()` adds all of these to Vite `resolve.dedupe` (as `VOLTRON_DEDUPE`). An app that configures Vite without the plugin must list them itself:
  - `@tiptap/core`, `@tiptap/pm`, `@tiptap/react`, `@tiptap/starter-kit`;
  - the `@tiptap/extension-*` packages the entry imports;
  - `tiptap-markdown`, `markdown-it`, `markdown-it-task-lists`, `lowlight`, `mermaid`, `dompurify`;
  - `prosemirror-model`, `prosemirror-state`, `prosemirror-view`, `prosemirror-transform`, `prosemirror-markdown` (1.14.x, the version the library tests).
- **Pin `markdown-it` to 14.1.x**, for example with `"overrides": { "markdown-it": "14.1.1" }`. 14.3 parses NBSP-only paragraphs as text, which shifts the caret mapping and the blank-line placeholders. The smartquotes advisory against these versions needs `typographer`, which `tiptap-markdown` never enables.
- Mermaid is loaded on the first diagram, with a dynamic `import()`. A diagram's `%%{init}%%` cannot change its theme or inject CSS.

**In the `code` Editor tool:** `.md` and `.markdown` files open in `MarkdownEditor`, rendered by default, with `MarkdownModeToggle` in the Editor header. The tab remembers the mode (`EditorTabData.markdownMode`).
- **Lazy loading.** The `code` entry imports `/markdown` with a dynamic `import()` only, so apps that open no markdown never load TipTap.
- **Behaviour carries over.** ⌘S, the version check and conflict flow, the unsaved dot and registry, refresh reloads (not undoable), CRLF and read-only reasons work as for code files.
- **Links** open through `CodeBackend.openUrl`.
- **Images** that point at files load through the optional `CodeBackend.fileAssetUrl(absolutePath)`, for example Tauri's `convertFileSrc` with the folder in the asset scope. Without it, only URL images (`https:`, `data:`) show.
- **Peers.** An app that opens markdown files needs the markdown peers installed and deduped (see above).

**Shortcuts:** each editor registers itself. To deliver the chords from a native menu, call `applyEditorShortcut(id)`, and call `installEditorShortcutListener()` once. The chords are listed in `EDITOR_SHORTCUTS`.

**Styling:**
- Classes are `vt-md-*`, and the text uses `.vt-text`, the shared typography variables.
- Override the padding with `--vt-md-padding`.
- Prose rules use `:where()` in `@layer components`, so an app's own prose styles win.
- Building blocks are exported too: `markdownExtensions`, `richCodeBlock`, `MermaidPreview`, `MermaidThemeOverride` (for a print theme), `FindReplaceBar`, and the cursor and scroll helpers.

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

The 15-theme catalog (`THEMES`, `injectThemeStyles`, `applyTheme`, `findTheme`) is shared, so a theme looks the same in every app. Each app still decides where its choice is saved: `themesSettingsSection({ value, onChange, themes? })` wraps `ThemePicker` as the `themes` section; build it during render with the current value. Without `themes`, the picker lists every theme light-first, then by name (`SORTED_THEMES`). A `themes` list keeps the order it is given.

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
npm run build        # dist/: index.js, index.d.ts, voltron.css (`npm ci` builds it when missing)
scripts/bootstrap.sh # fresh clone: npm ci, build, check every export exists
```
