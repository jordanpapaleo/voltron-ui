# Voltron UI — Step 2: pane windowing — Implementation Plan

> Executed inline (superpowers:executing-plans), TDD per task. Spec: `docs/superpowers/specs/2026-12-03-voltron-panes-design.md`.

**Goal:** A Herdr-style pane workspace in Voltron, adopted in all four apps as a single pane with actions disabled.

## Global constraints

- Same as step 1: React 19 peer, no runtime deps, daisyUI theme variables only, `vt-` CSS classes in `@layer components`, inline SVG icons.
- `MIN_FRACTION = 0.1`; divider keyboard step 0.02; drag threshold 4px; gutter 4px; pane radius 8px.
- Accessible names:
  - Header actions: `Split right`, `Split down`, `Expand pane` / `Collapse pane`, `Close pane`.
  - Dividers: `Resize panes`.
  - The pane is a `section` (region), named by its title.
- Commits per feature (library, then one per app), as Jordan asked.

## Review focus

1. Moving or splitting a pane must not remount its content: panes are keyed by id in one flat list.
2. Corrupt saved layouts (unknown node types, sizes that don't sum to 1, a duplicate id, an `activeId` that isn't in the tree) must fall back to valid state.
3. Closing the maximized or active pane leaves a valid active pane and clears maximize.
4. A drag that ends outside any pane, or is cancelled (Escape or pointer-cancel), changes nothing and removes the overlay.
5. A divider resize never pushes a pane below `MIN_FRACTION`.

## Tasks

1. **Model** (`src/panes/model.ts` + test):
   - Types; `singlePane`, `paneIds`, `splitPane`, `closePane`, `movePane`, `resizeSplit`, `setActive`, `toggleMaximize`, `computeRects`, `validatePaneLayout`, `MIN_FRACTION`.
   - Tests cover every operation and Review Focus 2, 3 and 5.
2. **Store** (`src/panes/pane-layout.ts` + test): `createPaneLayout({ storageKey, initial })` and `usePaneLayout(store)`; saving, recovery from corrupt data, unavailable storage.
3. **Parts** (`src/panes/PaneWorkspace.tsx`, `Pane.tsx`, `PaneHeader.tsx`, `PaneDivider.tsx`, `icons`, + tests):
   - Flat rendering keyed by id (Review Focus 1).
   - Header actions follow `can`; `onSplit` drives splits.
   - Maximize hides the other panes but keeps them mounted.
   - Dividers resize by drag and arrow keys.
   - The active highlight, and activation on pointer-down or focus.
4. **Drag to move** (`src/panes/use-pane-drag.ts` + test): zone detection, overlay, drop, cancel (Review Focus 4).
5. **Demo and exports:** a "Panes" demo with every action on; README section; build and pack check; library commit.
6. **Apps:** in each, the main area becomes `PaneWorkspace` + a single `Pane` with its title and every action off. App tests assert the pane frame. One commit per app.
