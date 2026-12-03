# Voltron UI — Step 2: pane windowing (Herdr-style)

Date: 2026-12-03 · Status: approved in conversation (Jordan: "Yeah, do it"); review the build in the morning.

## Why

Jordan wants every app's main area to be a configurable window, like Herdr: split panes any way, reorder or move them, resize them, expand one to fill the window and collapse it back, and close them. He doesn't yet know which content he'll put side by side. This step lays the plumbing: every app renders its main area as a pane workspace, with the full pane header. Each app enables actions only when its content supports them, so for now most are disabled.

## Goals

- A Voltron layout model (tree of rows/columns, panes at the leaves) with pure, fully tested operations: split, close, move (including swap), resize, activate, maximize/restore.
- A renderer that draws the tree with one shared pane frame and header (icon, title, muted context, actions: split side-by-side, split stacked, expand/collapse, close). The active pane is highlighted, and the dividers between panes resize by drag and arrow keys.
- Drag a pane by its header onto another pane's edge (left/right/top/bottom) to move it there, or onto its center to swap.
- Pane state preserved across every operation: panes are rendered flat, keyed by id, so moving or splitting never remounts their content.
- Each app's layout is saved across restarts (`createPaneLayout`, same pattern as `createPanelLayout`).
- All four apps render their main area as a single pane with the header shown. Actions are per-pane capabilities; currently they are all off.
- A demo with every operation enabled.

## Non-goals

- Tabs, where each tab owns a layout. The model keeps one layout per state object so tabs can hold several later.
- A "+" new-pane menu in the apps. The workspace exposes an `onSplit` request so apps can choose the new pane's content later.
- Making app content multi-instance (for example, two Helm notes side by side).

## Anti-goals

- A layout that remounts pane content when it moves or splits.
- App-specific pane chrome. Every pane uses the one frame.
- A drag implementation that depends on HTML5 drag-and-drop. It breaks in Tauri windows that keep `dragDropEnabled` on, which is three of the four apps.

## Approaches

1. **Own layout model in Voltron (chosen).** Small tree plus pure operations. The renderer and header are composable parts. Full control of the look, no dependencies.
2. A docking library (dockview, react-mosaic): drag, maximize and tabs come built in, but it's a heavy dependency with its own styling and state that fights the Herdr look and daisyUI themes.
3. Pane frame only, tree operations later: fast, but not the plumbing Jordan asked for.

The header shows even for a single pane (Jordan agreed): one frame for every screen.

## Design

### Model (`src/panes/model.ts`, pure)

```ts
type PaneNode = { type: "pane"; id: string };
type SplitNode = { type: "split"; id: string; direction: "row" | "column"; children: LayoutNode[]; sizes: number[] };
type LayoutNode = PaneNode | SplitNode;
interface PaneLayoutState { root: LayoutNode; activeId: string; maximizedId: string | null }
```

- `sizes` are fractions that sum to 1. A split always has at least 2 children; operations normalize by collapsing single-child splits and merging a same-direction child split into its parent.
- `singlePane(id)`, `paneIds(state)`.
- `splitPane(state, targetId, direction, newId, place = "after")`: if the target's parent already runs in that direction, insert beside the target and halve the target's share; otherwise replace the target with a new split `[target, new]` at 50/50. The new pane becomes active.
- `closePane(state, id)`: closing the last pane is a no-op. The sibling takes the share, and the active pane moves to the nearest remaining pane. Clears `maximizedId` if it pointed at the closed pane.
- `movePane(state, id, targetId, edge)`, with edge `"left" | "right" | "top" | "bottom" | "center"`: `center` swaps the two panes' positions; an edge removes the pane, then splits the target in that direction (left/right → row, top/bottom → column; left/top → before).
- `resizeSplit(state, splitId, index, delta)`: moves the boundary between children `index` and `index + 1` by `delta` (a fraction), clamped so neither drops below `MIN_FRACTION = 0.1`.
- `setActive`, `toggleMaximize(state, id)`.
- `computeRects(root)` → `{ panes: { id, rect }[], dividers: { splitId, index, direction, rect }[] }`, with rects as fractions of the workspace. The renderer positions everything absolutely from these.
- `validatePaneLayout(raw, fallback)`: checks saved data, falling back if it's malformed.

### State (`createPaneLayout`)

`createPaneLayout({ storageKey, initial: PaneLayoutState })` returns the same kind of store as `createPanelLayout`: `getState`, `subscribe`, the operations above as methods (each saves), and `usePaneLayout(store)`.

### Parts

| Part | Responsibility |
| --- | --- |
| `PaneWorkspace` | `layout` (store), `children: (paneId) => ReactNode` (usually a `<Pane>`), and `onSplit?(paneId, direction)`, which returns the new pane's id or null. Without `onSplit`, split actions stay disabled. Renders panes flat, keyed by id, absolutely positioned from `computeRects`, with a 4px gutter; renders dividers; while maximized, shows only that pane and keeps the others mounted but hidden. |
| `Pane` | The frame: rounded border, active highlight (primary border), a header and a body. Props: `title`, `context?` (muted text), `icon?`, `actions?` (extra header buttons, slot), `can?: { split?, close?, maximize?, move? }` (all default false), `className?`, `children`. Clicking or focusing inside the pane activates it. |
| `PaneHeader` | Inside `Pane`: icon, title, context, then the actions: split side-by-side, split stacked, expand/collapse, close. Inline SVG icons; disabled when not allowed. The header is the drag handle when `can.move` is on. |
| `PaneDivider` | Uses `usePanelResize`-style logic for fractions: pointer drag and arrow keys (±0.02), `role="separator"`, horizontal or vertical. |
| Drag-to-move | Pointer events on the header. A drag starts after 4px of movement; `document.elementFromPoint` finds the pane under the pointer, and the closest edge (or center) picks the drop zone, shown as an overlay. Dropping calls `movePane`; Escape or pointer-cancel aborts. |

### Apps

Each app wraps the content of its `Main` in a `PaneWorkspace` holding one pane, `main`, with every action off. Its pane layout is saved under `<app>.panes`.

| App | Title / context |
| --- | --- |
| Forge | Chat title, or "Home" / workspace name |
| Helm | View name (Notes, Dashboard, …); in Notes, the selected note title as context |
| Judgement | Screen name (Learnings, Knowledge, Help) |
| Compass | "Gateway", with the online/offline state as context |

## Testing

- **Model:** every operation, normalization, the min-size clamp, the last-pane close no-op, maximize interplay, `computeRects` geometry, and validation of bad data.
- **Parts:** header actions enable/disable from `can`; split calls `onSplit` and splits; close; maximize hides the others but keeps them mounted (same DOM node); dividers resize; drag-to-move with a mocked `elementFromPoint` and rects; the active highlight.
- **Apps:** the main area is a single pane with its title, and every action is disabled. Existing app tests stay green.

## Left to the builder

Exact SVG glyphs, gutter and radius values (match Herdr's look: 8px radius, 1px border, primary border when active), the demo's content.
