# Voltron UI — Step 1: the outside (app frame, side panels, left nav)

Date: 2026-12-02 · Status: draft for approval

## Why

Forge, Helm, Judgement and Compass should look and behave the same. Today each app carries its own copy of the frame, the panel dividers, the layout store and the nav styling, and the copies have drifted. The narrow-window rule, the rail width, the panel bounds and the typing check all differ between apps. Voltron UI is one shared React library: fix or change something once and all four apps get it. That means less maintenance and a consistent, predictable UX.

Forge is the UI standard. Its look and defaults win unless this doc says otherwise.

## Overall effort (context)

The library is built one component group at a time, from the outside in:

1. **The outside** (this doc): the app frame, the toolbar strip, the resizable side panels with their controls, and the left nav frame.
2. Herdr-style windowing in the center (panes).
3. App history navigation (Back/Forward).
4. Later: settings and themes, tools (Files, Changes, Usage, Terminal), small UI primitives, and code formatting.

For each step: build it in Voltron with tests, adopt it in Forge, then Helm, then Judgement, then Compass. All four dev servers run at the same time. Jordan validates each app in that order, and each app gets one commit for the finished step. All five repos open their PRs at the end of the whole effort.

## Goals

- Every app renders its main window through the same Voltron frame and side panels. **All four apps get both a left and a right panel.**
- The panel and nav behavior lives in Voltron: resizing, keyboard resizing, bounds, collapsing to the icon rail, hiding below a width, and saving the layout.
- The architecture is built on composition: small, controlled parts, with app content passed in as children or slots.
- Solid tests in the library; app tests updated to cover what each app still owns.

## Non-goals (this step)

- No panes or splits in the center (step 2), and no Back/Forward controls or history (step 3). Each app's existing Back/Forward stays where it is, as app content in the toolbar.
- No settings, theme or tool extraction.
- No change to what each app shows in its nav, toolbar or panels beyond what this doc lists.

## Anti-goals (a failure even if it works)

- One big `AppShell` with a config prop for every app's special case.
- App stores, Tauri calls, global keyboard shortcuts or app-specific icons inside the library.
- An app forking a Voltron component locally instead of fixing it in Voltron.
- Behavior that differs between apps when the same props are passed.

## Constraints

- All four apps use React 19, Tailwind 4, daisyUI 5, Zustand 5, Iconify (offline `uil` set) and Tauri 2.
- Consumers install Voltron from GitHub at the end. No npm registry.
- Icons are offline in each app. The library's own chrome (panel toggle, rail expand, collapse) uses inline SVG, so it does not depend on any app's icon bundle. Any other icon is a slot.
- Library CSS may rely only on daisyUI theme variables (`--color-base-100/200/300`, `--color-base-content`, `--color-primary`). The apps' own token names differ: Forge uses `--color-muted` and Helm/Compass use `--color-text-muted`.

## Approaches considered

1. **Shared building blocks, state held by each app (chosen).** Voltron provides controlled parts, plus an optional `usePanelLayout` hook that holds and saves the common state. Apps with unusual state (Forge's per-workspace right panel) pass their own values.
2. One all-in-one shell that owns and saves its own widths. Rejected: Helm's extra note panel and Forge's per-workspace widths would turn into special-case options, which is the anti-goal.

Narrow windows: Forge hides both panels below 900px, and Helm uses a width solver that shrinks panels first and then drops one side. **Decided:** one simple rule set by a prop, `collapseBelow`. Helm's second left panel (the note list) moves into the main area, so every app has at most one panel per side, and Helm's solver is removed.

## Design

### Component tree (how an app composes it)

```tsx
// module level
export const forgeLayout = createPanelLayout({ storageKey: "forge.panels", left: {} });
// in the shell
const layout = usePanelLayout(forgeLayout);

<AppFrame collapseBelow={900}>
  <Toolbar>
    <PanelToggle {...layout.toggle("left")} />
    <Toolbar.DragRegion>{/* app: breadcrumb, Back/Forward for now */}</Toolbar.DragRegion>
    {/* app: trailing controls */}
    <PanelToggle {...layout.toggle("right")} />
  </Toolbar>
  <AppFrame.Body>
    <SidePanel {...layout.panel("left")} collapsed={<IconRail>…</IconRail>}>
      <Nav>
        <Nav.Section title="Workspaces">
          <Nav.Row icon={<Icon icon="uil:folder" />} current>Forge</Nav.Row>
        </Nav.Section>
        <Nav.Footer>…</Nav.Footer>
      </Nav>
    </SidePanel>
    <Main>{children}</Main>
    <SidePanel {...layout.panel("right")}>{/* app: right panel content */}</SidePanel>
  </AppFrame.Body>
</AppFrame>
```

### Parts

| Part | Responsibility |
| --- | --- |
| `AppFrame` | Full-height column; base colors. Reads the window width and provides one value through context: `narrow` (width < `collapseBelow`). `collapseBelow` is optional; when it is omitted, the panels never auto-hide. |
| `AppFrame.Body` | The row between the toolbar and the window bottom; owns `overflow: hidden`. |
| `Toolbar` | The title-bar strip (Forge's height, padding and border), with a Tauri drag region. `Toolbar.DragRegion` is a flexible, draggable slot for app content. |
| `PanelToggle` | The window-with-divider icon button (Forge's `PanelIcon`). Takes `side`, `open` and `onToggle`; renders `aria-pressed` and `aria-controls` pointing at the panel's id. |
| `SidePanel` | Controlled: `side`, `id`, `open`, `width`, `bounds {min,max}`, `onResize(width)`, optional `collapsed` slot, `label`. When open (and the frame is not narrow), renders the content at `width` plus a `PanelSeparator` on the inner edge. When closed **or narrow**, renders the `collapsed` slot if one is given (left rail), otherwise nothing. **The left rail is never hidden: navigation must always be reachable** (Jordan, 2026-12-02). `keepMounted` keeps hidden content mounted. When `min === max`, no separator is rendered. Holds drag-preview width locally so a drag doesn't write to the app's store on every pointer move. |
| `PanelSeparator` | Thin component on `usePanelResize`. `role="separator"`, ARIA value/min/max, arrow keys ±10px, pointer capture, preview then commit, cancel on pointer cancel, lost capture or unmount, and body cursor restore. Taken from Forge's `PanelSeparator`. |
| `IconRail` | The 52px collapsed column: a vertical slot list, plus `IconRail.Spacer` and `IconRail.Divider`. Forge's rail is the reference. The app supplies the items (workspace tiles, settings, expand). |
| `Nav`, `Nav.Section`, `Nav.Row`, `Nav.Footer` | The left nav frame and row styling from Forge (`nav-row`: hover, `aria-current="page"` highlight, focus ring). `Nav.Row` renders a `button` by default; `as` / `asChild` lets it render a link. Icon and trailing status are slots (`icon`, `trailing`). `Nav.Footer` is left-aligned: **Settings sits bottom-left in every app** (Jordan, 2026-12-02); app destinations such as Help go in the nav, not the footer. |
| `Main` | `<main>` landmark; flex column; `min-w-0`; overflow configurable (`overflow="hidden" \| "auto"`) so each app keeps exactly one scroll owner. |

### Shared behavior (hooks and utilities)

| Export | Responsibility |
| --- | --- |
| `createPanelLayout({ storageKey, left?, right?, migrate? })` + `usePanelLayout(layout)` | Optional state helper. A small store created once per app at module level, so code outside React (menus, shortcuts, other stores) can toggle panels; the hook subscribes and returns the prop bags. Only configured sides exist; `migrate` reads an app's old saved format once. Loads saved state from `localStorage`, checks types and clamps it to bounds, saves on change, and survives unavailable storage. Returns `panel(side)` and `toggle(side)` prop bags, plus `state` and setters for apps that need them (keyboard shortcuts, menus). Defaults are Forge's: left `{min 200, max 420, initial 264}`, right `{min 360, max 820, initial 500}`, both open. |
| `usePanelResize({ width, bounds, direction, onPreview, onCommit })` | Headless resize logic behind `PanelSeparator`. |
| `useWindowWidth()` | Window width with a resize listener (Forge's hook); used by `AppFrame`. |
| `clampWidth`, `validateLayout` | Pure helpers used by `usePanelLayout`, exported for tests and custom stores. |
| `isTyping(target)` | Forge's version (handles nested contenteditable). Apps use it in their own shortcut handlers. |

### Package shape

- Repo `voltron-ui` (`/Users/jordan/Dropbox/Projects/jp/voltron-ui`), worked on `main`. Package name `@jordanpapaleo/voltron-ui`.
- Vite library mode → `dist/` ESM, `.d.ts` types, and `dist/voltron.css` (component CSS: `.vt-*` classes ported from Forge's `.workspace-toolbar-button`, `.workspace-separator` and `.nav-row`). Components may also use Tailwind and daisyUI utility classes. Each app adds `@source` for the package's `dist` and imports `voltron.css` once.
- `react`, `react-dom` are peer dependencies. No Zustand, Tauri or Iconify dependency in the library.
- Tooling matches the apps: Vitest + Testing Library (jsdom), Biome, `tsc --noEmit`. A small demo page (`npm run dev` in Voltron) shows the four app compositions.

### Development wiring

- **Branch:** `voltron-ui-migration` in Forge, Helm, Judgement and Compass. Voltron works on `main`.
- **Linking while developing:** each app depends on `"@jordanpapaleo/voltron-ui": "file:../voltron-ui"`. Voltron runs `vite build --watch` so library edits reload all four running apps.
- **Dev ports** (Vite `server.port`/HMR port and `tauri.conf.json` `devUrl`), so all four run together: Forge 1420/1421 (unchanged), Helm 1430/1431, Judgement 1440/1441, Compass 1450/1451. Tauri identifiers already differ. The port change is its own commit in each app.
- **End of effort:** tag a Voltron release, attach the `npm pack` tarball to a GitHub Release, and replace the `file:` dependency in each app with the pinned release asset URL. All repos are public, so installs and CI need no GitHub credentials. Never overwrite a released asset.

### Per-app adoption

Every app: replace its `AppShell` frame, `PanelSeparator` and panel CSS with Voltron parts; replace its layout store with `usePanelLayout`, or a custom store passed to the parts; delete what's now unused; keep app content (nav contents, toolbar contents, right panel content) in the app.

| App | Specifics |
| --- | --- |
| **Forge** (first, reference) | `collapseBelow={900}`. The right panel keeps its per-workspace open/width (`store/panel.ts`) and passes those values to `SidePanel` directly; the left uses `usePanelLayout`. `IconRail` items stay Forge's workspace tiles and flyout. Nav content (workspaces, chats, `ChatRow`) is built from `Nav.*`. |
| **Helm** | The note list (`NoteListPanel`) moves out of the left panel into `Main` as a plain two-column layout on the Notes view (it becomes a pane in step 2). `workspaceGeometry` and its solver are removed; `collapseBelow` is set to Helm's choice (proposed 900). The 40px `CollapsedSidebar` becomes the 52px `IconRail`. Right panel keeps its current content and hide/mount behavior. Existing layout prefs are migrated (`helm-layout` → read the navigation and right widths). |
| **Judgement** | Gains a right `SidePanel` (empty placeholder content for now). Left nav and its rail move to `Nav.*` / `IconRail`. |
| **Compass** | Gains the `Toolbar` (its current header contents move into it), a left `SidePanel` (placeholder nav for now), and a resizable right `SidePanel` holding the existing chat, which keeps unmount-on-close. |

## Testing

- **Library:**
  - `usePanelLayout`: load, validate, clamp, saving, unavailable storage.
  - `usePanelResize` / `PanelSeparator`: bounds, both directions, keyboard, pointer preview/commit/cancel, unmount mid-drag, ARIA.
  - `SidePanel`: open, closed with and without a collapsed slot, narrow, `min === max`.
  - `AppFrame`: narrow threshold, no `collapseBelow`.
  - `PanelToggle`: ARIA.
  - `Nav.Row`: current, `as`.
  - `isTyping`.
- **Apps:** existing `AppShell`/layout tests updated to the new structure. Each app keeps tests for what it owns: Forge's per-workspace right width, Helm's Notes two-column view and prefs migration, Compass chat close paths.
- **Gate per app commit:** that app's full `test`, `test:types`, `lint` and `cargo test` (where it applies) are green; Jordan validates the running app; feature-map check in Helm (`docs/FEATURE_MAP.md`) and in any other app that has one.

## Left to the builder

- Exact file layout in the library, naming of CSS classes, the demo page's shape.
- Whether `Toolbar` subparts beyond `DragRegion` are needed (add only when two apps need them).
- Small visual details where Forge has none to copy (placeholder panel text).

## Calls made (not explicitly decided by Jordan)

- Package name, branch name, dev ports, `file:` linking with `vite build --watch`, GitHub Release tarball at the end.
- Library chrome icons are inline SVG; other icons are slots.
- `Nav.Row` defaults to a button with `as` support.
- Helm's `collapseBelow` proposed as 900; old Helm prefs are migrated.
- Placeholder content in Judgement's right panel and Compass's left panel.
