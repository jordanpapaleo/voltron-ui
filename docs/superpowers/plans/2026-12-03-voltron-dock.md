# Voltron UI — Dock (right panel first) — Implementation Plan

> Executed inline (superpowers:executing-plans), TDD per task. Spec: `docs/superpowers/specs/2026-12-03-voltron-dock-design.md`.

## Global constraints

- As in steps 1–2: no runtime deps, `vt-` CSS in `@layer components`, inline SVG icons, pointer events for drag.
- Reuse `src/panes/model.ts`; group ids are pane ids. The tab strip is 32px high, the same as the pane header.
- Accessible names:
  - Tab strip: `role="tablist"`, labelled "Tabs". Tabs have `role="tab"`, are named by title, and use `aria-selected`.
  - Tab close: `Close <title>`.
  - "+": `Add tool`, with menu `role="menu"` and items `role="menuitem"`.
  - Group actions: `Split right`, `Split down`, `Expand group` / `Collapse group`, `Close group`.
- Commits: library, then one per app, when Jordan says commit.

## Review focus

1. Tab content is never remounted by activate, move, split, group close of *another* group, or maximize.
2. Emptied groups disappear, except the last one, which shows the empty state with "+".
3. Corrupt saved docks (a group missing for a layout pane, a duplicate tab id, a dangling active id) fall back or repair.
4. Single-instance tools never get a second tab, from "+" or from `openTool`.
5. A tab drag cancelled with Escape, or dropped outside any group, changes nothing.

## Tasks

1. **Model** (`src/dock/model.ts` + tests): types and every operation in the spec, plus `validateDock`.
2. **Store** (`src/dock/dock-store.ts` + tests): `createDock`, `openTool`, `useDock`; saving and recovery.
3. **Dock UI** (`src/dock/Dock.tsx`, `DockGroupFrame.tsx`, `ToolMenu.tsx`, `use-tab-drag.ts` + tests): flat tab rendering, the strip, "+", actions, dividers (reusing `PaneDivider`), drag.
4. **Exports, demo ("Dock" entry with Chat/Terminal/Notes tools), README.**
5. **Compass** right panel → Dock (Chat).
6. **Forge** right panel → per-workspace Dock; `openPanel` → `openTool`; badges.
7. **Judgement** right panel → empty Dock.
8. **Helm** right panel → Dock (tools + Note tabs from pins); feature map.
