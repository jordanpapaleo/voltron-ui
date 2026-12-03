# Voltron UI — Step 1: the outside — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the shared app frame, toolbar, resizable side panels, icon rail and left-nav frame in `voltron-ui`, then adopt them in Forge, Helm, Judgement and Compass.

**Architecture:** Small controlled React parts composed by each app, with app content passed as children/slots. Behavior lives in Voltron: resize logic, bounds, narrow-window hiding, saved layout. Each app keeps its own content and its app-specific state, and wires them through props.

**Tech Stack:** React 19, TypeScript (strict), Vite library mode, Vitest + Testing Library (jsdom), Biome, Tailwind 4 + daisyUI 5 in consumers.

**Spec:** `docs/superpowers/specs/2026-12-02-voltron-outside-design.md` (read it first).

## Global Constraints

- Repos: library `/Users/jordan/Dropbox/Projects/jp/voltron-ui` (branch `main`); apps `forge`, `helm`, `judgment`, `compass` under `/Users/jordan/Dropbox/Projects/jp/`, each on branch `voltron-ui-migration`.
- Package name `@jordanpapaleo/voltron-ui`; peer deps `react`/`react-dom` `^19`; no runtime dependencies (no Zustand, Tauri, Iconify).
- Library CSS uses only daisyUI theme vars: `--color-base-100/200/300`, `--color-base-content`, `--color-primary`. CSS classes are prefixed `vt-`.
- Library chrome icons are inline SVG; all other icons are `ReactNode` slots.
- Defaults (Forge): left bounds `{ min: 200, max: 420, initial: 264 }`, right `{ min: 360, max: 820, initial: 500 }`; rail width 52px; keyboard resize step 10px; toolbar height 40px (`h-10`), macOS left padding 84px.
- Accessible names kept from today's apps: `Toggle left panel`, `Toggle right panel`, `Resize left panel`, `Resize right panel`, toolbar `role="toolbar"` `aria-label="Workspace"`.
- Dev ports: Forge 1420/1421, Helm 1430/1431, Judgement 1440/1441, Compass 1450/1451.
- **Commits:** never commit without Jordan approving the exact message, file list and diff summary. Commit points are marked **(approval)**. One Voltron commit for the library, then per app one port commit and one adoption commit after Jordan validates the running app.
- Every app gate: `npm test`, `npm run test:types`, `npm run lint`, and `cargo test` in `src-tauri` must be green. Helm also requires the feature-map check against `docs/FEATURE_MAP.md`.

## Review Focus

1. **A drag that ends somewhere unexpected:** the window loses focus, the pointer is cancelled, or the panel unmounts mid-drag (e.g. the window narrows below `collapseBelow` while dragging). The cursor and text selection must be restored, the preview cleared, and nothing committed. Tests: Task 3.
2. **Corrupt or old saved layout:** non-JSON, wrong types, out-of-bounds widths, or the app's old storage format. The layout must fall back to clamped defaults or the migrated values and never throw. Tests: Task 2.
3. **Storage unavailable** (`localStorage.setItem` throws): toggling and resizing still work in memory. Test: Task 2.
4. **Crossing `collapseBelow` and back:** the panels hide, then return with the same open state and width. The main content stays mounted. Tests: Task 4 and Forge 899/900 (Task 8).
5. **Content that needs the full height:** each side panel and `Main` has exactly one scroll owner, and a long nav scrolls inside `Nav.Body`, not the window. Tests: Task 5 (class/overflow assertions), plus manual validation per app.

---

## File structure (library)

```
voltron-ui/
  package.json  vite.config.ts  tsconfig.json  biome.json  index.html  .gitignore  README.md
  src/
    index.ts                      # public exports
    styles.css                    # vt-* classes → dist/voltron.css
    test/setup.ts                 # jest-dom
    lib/is-typing.ts(+test)
    layout/
      bounds.ts(+test)            # Side, Bounds, DEFAULT_BOUNDS, clampWidth
      panel-layout.ts(+test)      # createPanelLayout, usePanelLayout, validateLayout
      use-window-width.ts
      use-panel-resize.ts(+test)
      PanelSeparator.tsx(+test)
      AppFrame.tsx(+test)         # AppFrame, AppFrame.Body, useFrameNarrow
      SidePanel.tsx(+test)
      Main.tsx
      icons.tsx                   # PanelIcon, ChevronsRight (inline SVG)
    chrome/
      Toolbar.tsx(+test)          # Toolbar, Toolbar.DragRegion
      IconButton.tsx
      PanelToggle.tsx(+test)
      IconRail.tsx(+test)         # IconRail, IconRail.Spacer, IconRail.Divider
      Nav.tsx(+test)              # Nav, Nav.Header, Nav.Body, Nav.Section, Nav.Row, Nav.Footer
  demo/main.tsx  demo/demo.css    # four compositions (Forge, Helm, Judgement, Compass shapes)
```

---

### Task 1: Scaffold the library, with `isTyping` and `clampWidth`

**Files:**
- Create: `package.json`, `vite.config.ts`, `tsconfig.json`, `biome.json`, `.gitignore`, `README.md`, `src/index.ts`, `src/styles.css`, `src/test/setup.ts`, `src/lib/is-typing.ts`, `src/lib/is-typing.test.ts`, `src/layout/bounds.ts`, `src/layout/bounds.test.ts`

**Interfaces:**
- Produces:
  - `isTyping(target: EventTarget | null): boolean`
  - `type Side = "left" | "right"`
  - `interface Bounds { min: number; max: number; initial: number }`
  - `DEFAULT_BOUNDS: Record<Side, Bounds>`
  - `clampWidth(value: unknown, bounds: Bounds): number`

- [ ] **Step 1: Scaffold.**
  - `package.json`:
    - `"type": "module"`, `"version": "0.1.0"`, `"files": ["dist"]`, `"sideEffects": ["**/*.css"]`.
    - `exports`: `"."` → `{ types: "./dist/index.d.ts", import: "./dist/index.js" }`, and `"./voltron.css"` → `"./dist/voltron.css"`.
    - Scripts:
      - `dev` (vite demo)
      - `build` (`vite build && tsc -p tsconfig.build.json`, which emits declarations only)
      - `build:watch` (`vite build --watch`)
      - `test` (`vitest run`), `test:watch`, `test:types` (`tsc --noEmit`)
      - `lint` (`biome check .`), `lint:fix`
  - Dev dependencies, pinned to Forge's exact versions: react, react-dom, @types/react(-dom), typescript, vite, @vitejs/plugin-react, vitest, jsdom, @testing-library/react, @testing-library/user-event, @testing-library/jest-dom, @biomejs/biome, tailwindcss, @tailwindcss/vite, daisyui (the last three only for the demo).
  - `vite.config.ts`:
    - library mode with entry `src/index.ts` and format `es`
    - `react`, `react-dom` and `react/jsx-runtime` external
    - CSS emitted as `voltron.css`
    - test env jsdom, setup `src/test/setup.ts`, globals
    - root `demo/` only for `dev`
  - Copy `tsconfig.json` and `biome.json` from Forge, adjusting includes to `src`/`demo`.
  - `.gitignore`: `node_modules`, `dist`.

- [ ] **Step 2: Write failing tests.**
  - `is-typing.test.ts`: true for `input`, `textarea`, `select`, a `contenteditable="true"` div, and a `span` inside a contenteditable div; false for a `button`, `document.body` and `null`.
  - `bounds.test.ts`:
    - `clampWidth(100, DEFAULT_BOUNDS.left) === 200`
    - `clampWidth(999, DEFAULT_BOUNDS.left) === 420`
    - `clampWidth(300, …) === 300`
    - `clampWidth(NaN, …)` and `clampWidth("x", …)` both `=== 264`
    - `DEFAULT_BOUNDS` equals the Global Constraints values.

- [ ] **Step 3: Run `npm install && npm test`.** Expected: FAIL (modules missing).

- [ ] **Step 4: Implement.** `isTyping` is ported from Forge `src/hooks/useShortcuts.ts`. `clampWidth` returns `bounds.initial` for non-finite or non-number values. Export both from `src/index.ts`.

- [ ] **Step 5: Run `npm test && npm run test:types && npm run lint`.** Expected: all pass.

### Task 2: `createPanelLayout` / `usePanelLayout` (saved panel state)

**Files:**
- Create: `src/layout/panel-layout.ts`, `src/layout/panel-layout.test.ts`

**Interfaces:**
- Consumes: `Side`, `Bounds`, `DEFAULT_BOUNDS`, `clampWidth` (Task 1).
- Produces:
  ```ts
  interface SideState { open: boolean; width: number }
  type PanelLayoutState = Partial<Record<Side, SideState>>;
  interface SideConfig { bounds?: Partial<Bounds>; open?: boolean }   // open default true
  interface PanelLayoutOptions {
    storageKey: string;
    left?: SideConfig; right?: SideConfig;        // only configured sides exist
    migrate?: () => unknown;                       // read when storageKey is absent
  }
  interface PanelLayout {
    getState(): PanelLayoutState;
    subscribe(listener: () => void): () => void;
    bounds(side: Side): Bounds;
    setOpen(side: Side, open: boolean): void;
    toggle(side: Side): void;
    resize(side: Side, width: number): void;      // clamps
  }
  createPanelLayout(options: PanelLayoutOptions): PanelLayout;
  validateLayout(raw: unknown, sides: Partial<Record<Side, { bounds: Bounds; open: boolean }>>): PanelLayoutState;
  interface SidePanelLayoutProps { side: Side; id: string; open: boolean; width: number; bounds: Bounds; onResize: (width: number) => void }
  interface PanelToggleLayoutProps { side: Side; open: boolean; onToggle: () => void; controls: string }
  usePanelLayout(layout: PanelLayout): {
    state: PanelLayoutState;
    panel(side: Side): SidePanelLayoutProps;      // id = `vt-panel-${side}`
    toggle(side: Side): PanelToggleLayoutProps;
  };
  ```
- Saved format: `{"left":{"open":true,"width":264},"right":{...}}`, under `storageKey`.

- [ ] **Step 1: Write failing tests (`panel-layout.test.ts`; `localStorage.clear()` in `beforeEach`).**
  - Fresh layout: `getState()` equals `{ left: { open: true, width: 264 }, right: { open: true, width: 500 } }` when both sides are configured with default bounds.
  - Only configured sides exist: `createPanelLayout({ storageKey: "k", left: {} }).getState().right === undefined`.
  - `resize("left", 9999)` → width 420, and storage holds `{"left":{"open":true,"width":420}}`.
  - `toggle("left")` flips `open` and saves; `setOpen("left", true)` is idempotent.
  - Corrupt storage (`"{not json"`, `{"left":{"open":"yes","width":"wide"}}`, `{"left":{"width":50}}`) → defaults, with width clamped to 200 in the last case.
  - `migrate` is called only when `storageKey` is absent; its result is validated (out-of-bounds values clamped).
  - When `localStorage.setItem` throws (spy), `toggle` still updates `getState()`.
  - `subscribe` fires on change; the unsubscribe stops it.
  - `usePanelLayout` (renderHook): `panel("left")` returns `{ side: "left", id: "vt-panel-left", open: true, width: 264, bounds: {200,420,264}, onResize }`; calling `onResize(300)` re-renders with width 300; `toggle("right").controls === "vt-panel-right"`.

- [ ] **Step 2: Run `npm test -- panel-layout`.** Expected: FAIL.

- [ ] **Step 3: Implement.** Plain closure store with a listener `Set`. `usePanelLayout` uses `useSyncExternalStore(layout.subscribe, layout.getState)`. `getState` must return a stable reference between changes. Export everything in Interfaces from `src/index.ts`.

- [ ] **Step 4: Run `npm test && npm run test:types`.** Expected: PASS.

### Task 3: `usePanelResize` and `PanelSeparator`

**Files:**
- Create: `src/layout/use-panel-resize.ts`, `src/layout/use-panel-resize.test.ts`, `src/layout/PanelSeparator.tsx`, `src/layout/PanelSeparator.test.tsx`; add `.vt-separator` to `src/styles.css`

**Interfaces:**
- Produces:
  ```ts
  interface PanelResizeOptions {
    width: number; bounds: { min: number; max: number };
    direction?: 1 | -1;                 // 1: dragging right grows (left panel); -1 right panel
    step?: number;                      // default 10
    onPreview: (width: number | null) => void;
    onCommit: (width: number) => void;
  }
  usePanelResize(o: PanelResizeOptions): { separatorProps: HTMLAttributes<HTMLDivElement> };
  PanelSeparator(props: PanelResizeOptions & { label: string; className?: string }): JSX.Element;
  ```

- [ ] **Step 1: Write failing tests (`PanelSeparator.test.tsx`).**
  - ARIA: `role="separator"`, `aria-orientation="vertical"`, `aria-valuemin/max/now` (now rounded), `tabIndex=0`, accessible name = `label`.
  - Keyboard: ArrowRight with `direction=1` commits `width+10`; with `direction=-1` it commits `width-10`. At a bound, nothing is committed. Other keys do nothing.
  - Pointer (fire `pointerDown` button 0, `pointerMove`, `pointerUp`; stub `setPointerCapture`/`releasePointerCapture`):
    - The preview is called with clamped values during the move.
    - Pointer-up commits once and calls `onPreview(null)`.
    - No commit when the width is unchanged.
    - `document.body.style.cursor` is `col-resize` during the drag and restored afterwards.
  - Cancel: `pointerCancel` and `lostPointerCapture` call `onPreview(null)` with no commit.
  - Unmount mid-drag: `onPreview(null)` is called and the body cursor and user-select are restored (Review Focus 1).
  - Right button (button 2) does nothing.

- [ ] **Step 2: Run `npm test -- PanelSeparator`.** Expected: FAIL.

- [ ] **Step 3: Implement.** Port Forge `src/components/layout/PanelSeparator.tsx` logic into `usePanelResize` (refs, effect cleanup). `PanelSeparator` renders `<div className="vt-separator …" {...separatorProps} />`. The `.vt-separator` CSS comes from Forge `.workspace-separator`, with width 4px.

- [ ] **Step 4: Run `npm test`.** Expected: PASS.

### Task 4: `AppFrame`, `Main`, `SidePanel`

**Files:**
- Create: `src/layout/use-window-width.ts`, `src/layout/AppFrame.tsx`, `src/layout/AppFrame.test.tsx`, `src/layout/Main.tsx`, `src/layout/SidePanel.tsx`, `src/layout/SidePanel.test.tsx`

**Interfaces:**
- Consumes: `PanelSeparator` (Task 3); `SidePanelLayoutProps` shape (Task 2) must be spreadable onto `SidePanel`.
- Produces:
  ```ts
  useWindowWidth(): number                                   // window.innerWidth + resize listener
  AppFrame(props: { collapseBelow?: number; className?: string; children: ReactNode })  // .Body
  AppFrame.Body(props: { className?: string; children: ReactNode })
  useFrameNarrow(): boolean                                  // false outside a frame
  Main(props: { overflow?: "hidden" | "auto"; className?: string; children: ReactNode })  // default "hidden"
  SidePanel(props: {
    side: Side; id?: string; open: boolean; width: number;
    bounds: { min: number; max: number }; onResize: (width: number) => void;
    label?: string;            // separator name; default `Resize ${side} panel`
    collapsed?: ReactNode;     // shown when closed and not narrow
    className?: string; children: ReactNode;
  })
  ```
  - Ignore extra props such as `bounds.initial`.

- [ ] **Step 1: Write failing tests.**
  - `AppFrame.test.tsx`:
    - Root has classes `flex h-screen min-w-0 flex-col overflow-hidden`.
    - With `collapseBelow={900}` at `innerWidth` 1440, `useFrameNarrow()` is false; dispatching resize at 899 makes it true; at 900 it is false again.
    - Without `collapseBelow` it is never narrow.
  - `SidePanel.test.tsx` (inside an `AppFrame`):
    - Open: content is rendered in a wrapper with `id` (default `vt-panel-left`) and `style.width = "264px"`, followed by a separator named `Resize left panel`. For `side="right"`, the separator comes before the content and has `direction -1` (ArrowRight shrinks).
    - Closed: the `collapsed` slot is rendered if given, and the content is not; with no slot, nothing is rendered.
    - Narrow: nothing is rendered, including the collapsed slot.
    - `bounds.min === bounds.max`: no separator.
    - Drag preview changes the rendered width without calling `onResize`; on commit, `onResize` is called once.
    - Review Focus 4: a `Main` child keeps the same DOM node across narrow → wide → narrow (`toBe` the same element), and the panel returns with the same width.
  - `Main` renders `<main>` with `min-w-0 flex-1 flex flex-col`, plus `overflow-hidden` or `overflow-y-auto`.

- [ ] **Step 2: Run tests.** Expected: FAIL.

- [ ] **Step 3: Implement.** The frame context holds only `narrow`. `SidePanel` keeps `preview: number | null` in local state. The wrapper has classes `min-h-0 shrink-0` and an inline width of `preview ?? width`.

- [ ] **Step 4: Run `npm test && npm run test:types`.** Expected: PASS.

### Task 5: `Toolbar`, `IconButton`, `PanelToggle`, `IconRail`, `Nav`

**Files:**
- Create: `src/layout/icons.tsx`, `src/chrome/*.tsx` and tests as listed in the file structure; add `.vt-icon-button`, `.vt-nav-row` and `.vt-focus` to `src/styles.css`

**Interfaces:**
- Consumes: `PanelToggleLayoutProps` shape (Task 2) must be spreadable onto `PanelToggle`.
- Produces:
  ```ts
  Toolbar(props: { label?: string /* default "Workspace" */; className?: string; children: ReactNode })
  Toolbar.DragRegion(props: { className?: string; children?: ReactNode })
  IconButton(props: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; size?: "sm" | "md" })
  PanelToggle(props: { side: Side; open: boolean; onToggle: () => void; controls?: string; label?: string; className?: string })
  IconRail(props: { label?: string /* default "Navigation rail" */; className?: string; children: ReactNode })
  IconRail.Spacer, IconRail.Divider
  Nav(props: { label: string; className?: string; children: ReactNode })
  Nav.Header, Nav.Body, Nav.Footer (props: { className?: string; children: ReactNode })
  Nav.Section(props: { title: ReactNode; action?: ReactNode; children: ReactNode })
  Nav.Row(props: { icon?: ReactNode; trailing?: ReactNode; current?: boolean; as?: ElementType; className?: string; children: ReactNode } & Record<string, unknown>)
  ```

- [ ] **Step 1: Write failing tests.**
  - `Toolbar`:
    - `role="toolbar"`, name `Workspace`, `data-tauri-drag-region` on the root and on `DragRegion`.
    - Classes `flex h-10 shrink-0 select-none items-center gap-1 border-b`.
    - With `navigator.platform` stubbed to `MacIntel` it has `pl-[84px]`, otherwise `pl-2`.
  - `IconButton`:
    - `aria-label` and `title` both come from `label`.
    - Class `vt-icon-button`.
    - Defaults to `type="button"`.
  - `PanelToggle`:
    - Name is `Toggle left panel` (or `label`), with `aria-pressed` equal to `open` and `aria-controls` equal to `controls`.
    - A click calls `onToggle` once.
    - It renders an `svg`.
  - `IconRail`:
    - `nav` with name `Navigation rail` (or `label`).
    - Classes `w-[52px] shrink-0 flex-col items-center`.
  - `Nav`:
    - `nav` with the given label.
    - `Nav.Body` has `min-h-0 flex-1 overflow-y-auto` (Review Focus 5).
    - `Nav.Section` renders its title and its `action` slot.
    - `Nav.Row` renders a `button type="button"` with class `vt-nav-row` and has `aria-current="page"` only when `current`.
    - `as="a" href="#x"` renders a link.
    - The `icon` and `trailing` slots are rendered.
    - Extra props such as `onClick`, `disabled` and `aria-expanded` pass through.

- [ ] **Step 2: Run tests.** Expected: FAIL.

- [ ] **Step 3: Implement.**
  - CSS comes from Forge `src/styles.css`: `.workspace-toolbar-button` → `.vt-icon-button` (30px; `sm` = 24px), `.nav-row` → `.vt-nav-row`, and the focus rule.
  - The `PanelIcon` SVG comes from Forge `PanelIcons.tsx`.
  - Toolbar border color: `color-mix(in srgb, var(--color-base-content) 10%, transparent)`, set via a `vt-border` class.
  - `Nav` root: `flex h-full flex-col bg-base-200/40`.
  - `Nav.Header`: `flex flex-col gap-0.5 p-2`.
  - `Nav.Section` title: `px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide opacity-60`.
  - `Nav.Footer`: `flex items-center justify-end border-t vt-border p-2`.

- [ ] **Step 4: Run `npm test && npm run test:types && npm run lint`.** Expected: PASS.

### Task 6: Demo, build, pack check, library commit

**Files:**
- Create: `demo/index.html` (or root `index.html`), `demo/main.tsx`, `demo/demo.css`; update `README.md`

- [ ] **Step 1: Demo.** A switcher shows four compositions:
  - Forge shape: rail, both panels.
  - Helm shape: two-column main.
  - Judgement shape.
  - Compass shape: chat on the right.

  All use `createPanelLayout` with `collapseBelow={900}`. `demo.css` imports Tailwind, daisyUI and `../src/styles.css`, plus `@source "../src"`.
- [ ] **Step 2: Run `npm run build`.** Expected: `dist/index.js`, `dist/index.d.ts` and `dist/voltron.css` exist.
- [ ] **Step 3: Pack check.**
  - Run `npm pack`.
  - In a fresh temp directory, set up a minimal React 19 + Vite + Tailwind + daisyUI app and `npm install <tarball>`.
  - Import `AppFrame` and `@jordanpapaleo/voltron-ui/voltron.css`, then run `npx tsc --noEmit && npx vite build`.

  Expected: success, with no duplicate React (`npm ls react` shows one).
- [ ] **Step 4: README.** Document:
  - install: the `file:` link during development, the release URL at the end
  - the `@source "../node_modules/@jordanpapaleo/voltron-ui/dist"` line and the `voltron.css` import
  - the composition example from the spec
- [ ] **Step 5: Commit (approval).** Include the spec, the plan and all library files. Message: `feat: app frame, side panels, toolbar, icon rail and nav frame`.

### Task 7: Branches, dev ports, linking (all four apps)

**Files (each app):** `vite.config.ts` (`server.port`, HMR port), `src-tauri/tauri.conf.json` (`build.devUrl`), `package.json` + `package-lock.json` (dependency), `src/styles.css` or `src/styles/globals.css` (`@source` + import)

- [ ] **Step 1: Branches.** Run `git switch -c voltron-ui-migration` in each app. Compass's uncommitted lockfile and `launch.json` changes travel with it. Raise this with Jordan before committing in Compass; exclude those files from Voltron commits unless he says otherwise.
- [ ] **Step 2: Ports.** Helm 1430/1431, Judgement 1440/1441, Compass 1450/1451; Forge is unchanged. Verify by running `npm run tauri dev` in all four at once: each window opens. Ask Jordan to confirm.
- [ ] **Step 3: Commit each port change (approval),** one commit per app (Helm, Judgement, Compass): `chore(dev): move dev server to port 14x0 so all apps can run together`.
- [ ] **Step 4: Link.** In each app, run `npm install ../voltron-ui` (writes `"@jordanpapaleo/voltron-ui": "file:../voltron-ui"`). Add `@source "../node_modules/@jordanpapaleo/voltron-ui/dist";` (path relative to the CSS file) and `@import "@jordanpapaleo/voltron-ui/voltron.css";`. Run `npm run build:watch` in voltron-ui during app work. These changes are part of each app's adoption commit.

### Task 8: Forge adoption (reference app)

**Files:**
- Modify: `src/components/layout/AppShell.tsx`, `AppToolbar.tsx`, `IconRail.tsx`, `LeftColumn.tsx`, `src/store/layout.ts`, `src/styles.css`, `src/components/layout/AppShell.test.tsx`, plus any test that sets `useLayoutStore` left fields
- Delete: `src/components/layout/PanelSeparator.tsx`, `src/hooks/useWindowWidth.ts`, the `PanelIcon` in `PanelIcons.tsx` (keep `AnvilMark`), and the `.workspace-toolbar-button`, `.workspace-separator` and `.nav-row` CSS once unused
- Keep: `src/store/panel.ts` (the per-workspace right panel)

**Interfaces:** Consumes everything from Tasks 1–5.

- [ ] **Step 1: Layout store.** In `src/store/layout.ts`, export:

  ```ts
  forgeLayout = createPanelLayout({
    storageKey: "forge.panels",
    left: {},
    migrate: () => old "forge.layout" → { left: { open: leftOpen, width: leftWidth } },
  })
  ```

  Remove `leftOpen`/`leftWidth`/`toggleLeft`/`resizeLeft` from the Zustand store. Keep `RIGHT_BOUNDS` and `RightTab`, and drop unused right fields only if nothing reads them (grep). `toggleLeft` callers use `forgeLayout.toggle("left")`.
- [ ] **Step 2: Update tests first.**
  - `AppShell.test.tsx` keeps its three tests: wide shows both panels; at 899px both hide and main stays; closing the left panel shows the rail and closes the flyout.
  - Add: back to 900 restores both with their widths, and the right width stays per workspace (set `usePanelStore` for workspace `w1`, render, check that the wrapper `#vt-panel-right` has `style.width` equal to the stored value).
  - Run them; they should fail until the shell is rewritten.
- [ ] **Step 3: Rewrite `AppShell`** as the spec's composition:
  - `AppFrame collapseBelow={NARROW_WIDTH}` (keep exporting `NARROW_WIDTH = 900`).
  - Left: `SidePanel {...panel("left")} collapsed={<IconRail/>}`.
  - Right: `SidePanel side="right" id="vt-panel-right" open={rightOpen} width={rightWidth} bounds={RIGHT_BOUNDS} onResize={w => usePanelStore.getState().setWidth(workspaceKey, w)}`.
  - `Main` wraps `children`.
  - `AppToolbar` renders `Toolbar`/`Toolbar.DragRegion`/`PanelToggle`/`IconButton`. The left toggle's `onToggle` closes the flyout, then toggles. Back/Forward stay as app content (`IconButton`).
- [ ] **Step 4: Rebuild the nav and rail.**
  - `LeftColumn` uses `Nav label="Workspaces"`, `Nav.Header`, `Nav.Body` with `Nav.Section title="Workspaces" action={new-workspace IconButton}`, and `Nav.Footer`. Rows use `Nav.Row`.
  - `IconRail.tsx` composes Voltron `IconRail label="Workspace rail"` with Forge's tiles and flyout.
  - Replace `workspace-toolbar-button` usages app-wide with `IconButton` where they are icon buttons. Grep, and leave non-shell usages for a later step if they are not simple swaps; list them in the commit summary.
- [ ] **Step 5: Gate.** Run `npm test && npm run test:types && npm run lint && npm run test:rust`. Expected: all green.
- [ ] **Step 6: Jordan validates** the running Forge:
  - resize both sides by mouse and keyboard
  - collapse to the rail and expand
  - narrow below 900 and back
  - switch workspaces (right width per workspace)
  - light and dark themes
- [ ] **Step 7: Commit (approval):** `feat(layout): adopt Voltron UI frame, side panels and nav`.

### Task 9: Helm adoption

**Files:**
- Modify: `src/components/layout/AppShell.tsx`, `AppToolbar.tsx`, `CollapsedSidebar.tsx`, `LeftColumn.tsx`, `MainPanel.tsx`, `src/store/layout.ts`, `src/store/pinned-panel.ts`, `src/styles/globals.css`, and tests in `AppShell.test.tsx`, `NoteListPanel.test.tsx`, `PropertyPanel.test.tsx`, `pinned-panel.test.ts`; `docs/FEATURE_MAP.md` (Panels section)
- Delete: `src/lib/workspace-layout.ts`(+test), `src/components/layout/PanelSeparator.tsx`(+test)

**Interfaces:**
- Produces (Helm-local):
  - `helmLayout = createPanelLayout({ storageKey: "helm.panels", left: { bounds: { min: 180, max: 360, initial: 220 } }, right: { bounds: { min: 240, max: 600, initial: 320 }, open: false }, migrate })`
  - `useNoteListWidth()` / `setNoteListWidth(w)`, saved in `helm.noteListWidth`, bounds `{ min: 200, max: 480, initial: 260 }`, using `clampWidth`.
  - Helm keeps its own bounds; Forge's are only defaults.

- [ ] **Step 1: Tests first.**
  - `AppShell.test.tsx`:
    - The Notes view shows the note list inside `main`, before the editor, with a `Resize note list` separator. Other views show no note list.
    - The closed left panel shows the rail (`nav` "Sidebar"), now 52px.
    - Below `collapseBelow` both sides hide.
  - `layout` migration test: old `helm-layout` `{leftOpen:false, rightOpen:true, widths:{navigation:300, notes:350, right:400}}` → `helm.panels` left `{open:false, width:300}`, right `{open:true, width:400}`, and `helm.noteListWidth` 350.
  - `pinned-panel.test.ts`: pinning opens the right panel. Remove the `priority` assertions.
- [ ] **Step 2: Implement.**
  - `AppShell` uses `AppFrame collapseBelow={900}`, `SidePanel` left with `collapsed={<CollapsedSidebar/>}`, `Main`, and `SidePanel` right holding `RightPanel`. The existing `<aside aria-label="Extension panel">` moves inside `RightPanel` or wraps its content; keep its current hide/mount behavior.
  - The Notes view renders `NoteListPanel` in a fixed-width column inside `Main`, followed by `PanelSeparator label="Resize note list"`, then the editor.
  - `CollapsedSidebar` composes `IconRail label="Sidebar"`.
  - The toolbar uses Voltron parts; Back/Forward stay as app content.
  - Remove `priority` and `workspaceGeometry` usages.
- [ ] **Step 3: Update `docs/FEATURE_MAP.md` Panels.**
  - The rail is now 52px.
  - The note list sits in the main area on Notes.
  - Bounds are unchanged; storage keys are `helm.panels` and `helm.noteListWidth`, migrated from `helm-layout`.
  - Narrow rule: both side panels hide below 900px. This replaces "center keeps 320 px…".
- [ ] **Step 4: Gate.** Run `npm test && npm run test:types && npm run lint && (cd src-tauri && cargo test)`. Expected: green. Then go through the feature-map check for the Panels, Right panel, Back/Forward and Note list areas.
- [ ] **Step 5: Jordan validates** the running Helm (port 1430). **Commit (approval):** `feat(layout): adopt Voltron UI frame; note list moves into the main area`.

### Task 10: Judgement adoption

**Files:**
- Modify: `src/components/layout/AppShell.tsx`, `AppToolbar.tsx`, `LeftColumn.tsx`, `src/store/layout.ts`, `src/styles.css`, `src/components/layout/AppShell.test.tsx`
- Create: `src/components/layout/RightPanel.tsx`
- Delete: `src/components/layout/PanelSeparator.tsx`

**Interfaces:**
- `judgementLayout = createPanelLayout({ storageKey: "judgement.panels", left: { bounds: { min: 180, max: 360, initial: 220 } }, right: { open: false }, migrate: from "judgement-layout" {leftOpen, navWidth} })`

- [ ] **Step 1: Tests first.**
  - Keep the existing rail test (the rail `nav` is named "Navigation", with Learnings, Knowledge and Settings), changing the storage assertion to `judgement.panels`.
  - Add:
    - The right toggle opens the right panel (`aside` "Side panel") with the text `Nothing here yet`.
    - The center `main` keeps `overflow-y-auto px-8 py-6`.
- [ ] **Step 2: Implement.**
  - The composition is the same as Forge's.
  - Judgement's toolbar has no `collapseBelow`. The proposed value is 900; confirm with Jordan during validation.
  - `RightPanel` is an `aside aria-label="Side panel"` with a centered muted `Nothing here yet`.
  - `LeftColumn`/`IconRail` use `Nav.*` and the Voltron `IconRail label="Navigation"`.
  - `Main overflow="auto" className="px-8 py-6"`.
- [ ] **Step 3: Gate** (all four commands). **Jordan validates** (port 1440). **Commit (approval):** `feat(layout): adopt Voltron UI frame with left and right panels`.

### Task 11: Compass adoption

**Files:**
- Modify: `src/App.tsx`, `src/styles/globals.css`
- Create: `src/components/layout/AppShell.tsx`, `src/components/layout/LeftNav.tsx`, `src/store/layout.ts`, `src/App.layout.test.tsx`

**Interfaces:**
- `compassLayout = createPanelLayout({ storageKey: "compass.panels", left: {}, right: { bounds: { initial: 400 }, open: false } })`. The right side's `open` replaces `chatOpen` state in `App.tsx`.

- [ ] **Step 1: Tests first (`App.layout.test.tsx`; mock `@tauri-apps/api` as the existing setup allows).**
  - The toolbar contains the Chat toggle, the notification bell, the theme toggle and the gateway badge.
  - `PanelToggle`s exist for both sides.
  - Chat opens via the toolbar and closes via its own close button. The native `open-settings` event closes it; this event-driven case is checked manually if the mock can't emit it.
  - Chat is unmounted when closed, and reopening shows a fresh chat (no prior input text).
  - Chat is resizable: a `Resize right panel` separator exists when it is open.
  - The left panel shows `Nothing here yet`.
- [ ] **Step 2: Implement.**
  - The header contents move into `Toolbar`: the compass icon first, then `Toolbar.DragRegion`, the existing buttons, and the toggles.
  - The Chat button and the right `PanelToggle` both drive `compassLayout` right `open`.
  - `Main overflow="auto" className="p-6"`.
  - `collapseBelow={900}`.
- [ ] **Step 3: Gate** (all four commands). **Jordan validates** (port 1450) with chat open and closed and a narrow window. **Commit (approval):** `feat(layout): adopt Voltron UI frame with left and right panels`.

---

## After step 1

Steps 2 (Herdr windowing) and 3 (history navigation) get their own spec and plan. The GitHub Release and pinned-URL swap happen once, at the end of the whole effort.
