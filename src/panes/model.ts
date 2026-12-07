// Pane layout: a tree of rows and columns with panes at the leaves (Herdr's
// model). Pure functions only; the store and renderer build on these. The
// layout decides where a pane goes, never what happens inside it.

export type Direction = "row" | "column";
export type Edge = "left" | "right" | "top" | "bottom" | "center";

export interface PaneNode {
  type: "pane";
  id: string;
}

export interface SplitNode {
  type: "split";
  id: string;
  direction: Direction;
  children: LayoutNode[];
  /** Fractions of the split, one per child, summing to 1. */
  sizes: number[];
}

export type LayoutNode = PaneNode | SplitNode;

export interface PaneLayoutState {
  root: LayoutNode;
  activeId: string;
  maximizedId: string | null;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** No pane is resized below this share of its split. */
export const MIN_FRACTION = 0.1;

let splitCounter = 0;
const newSplitId = () => `split-${Date.now().toString(36)}-${(splitCounter++).toString(36)}`;

export function singlePane(id: string): PaneLayoutState {
  return { root: { type: "pane", id }, activeId: id, maximizedId: null };
}

function collectIds(node: LayoutNode, out: string[] = []): string[] {
  if (node.type === "pane") out.push(node.id);
  else for (const child of node.children) collectIds(child, out);
  return out;
}

/** Pane ids in reading order. */
export function paneIds(state: Pick<PaneLayoutState, "root">): string[] {
  return collectIds(state.root);
}

const normalizeSizes = (sizes: number[]) => {
  const total = sizes.reduce((a, b) => a + b, 0);
  return total > 0 ? sizes.map((s) => s / total) : sizes.map(() => 1 / sizes.length);
};

/** Collapses single-child splits and merges a same-direction child into its parent. */
function normalize(node: LayoutNode): LayoutNode {
  if (node.type === "pane") return node;
  const children: LayoutNode[] = [];
  const sizes: number[] = [];
  node.children.forEach((raw, i) => {
    const child = normalize(raw);
    if (child.type === "split" && child.direction === node.direction) {
      child.children.forEach((grandchild, j) => {
        children.push(grandchild);
        sizes.push(node.sizes[i] * child.sizes[j]);
      });
    } else {
      children.push(child);
      sizes.push(node.sizes[i]);
    }
  });
  if (children.length === 1) return children[0];
  return { ...node, children, sizes: normalizeSizes(sizes) };
}

/** Replaces the pane `id` with whatever `replace` returns (a node, or null to remove it). */
function mapPane(
  node: LayoutNode,
  id: string,
  replace: (pane: PaneNode) => LayoutNode | null,
): LayoutNode | null {
  if (node.type === "pane") return node.id === id ? replace(node) : node;
  const children: LayoutNode[] = [];
  const sizes: number[] = [];
  node.children.forEach((child, i) => {
    const next = mapPane(child, id, replace);
    if (next) {
      children.push(next);
      sizes.push(node.sizes[i]);
    }
  });
  if (children.length === 0) return null;
  return { ...node, children, sizes: normalizeSizes(sizes) };
}

function findParent(node: LayoutNode, id: string): { parent: SplitNode; index: number } | null {
  if (node.type === "pane") return null;
  const index = node.children.findIndex((c) => c.type === "pane" && c.id === id);
  if (index >= 0) return { parent: node, index };
  for (const child of node.children) {
    const found = findParent(child, id);
    if (found) return found;
  }
  return null;
}

/** Inserts `newPane` beside `targetId` in `direction`, before or after it. */
function insertBeside(
  root: LayoutNode,
  targetId: string,
  direction: Direction,
  newPane: PaneNode,
  place: "before" | "after",
): LayoutNode {
  const found = findParent(root, targetId);
  if (found && found.parent.direction === direction) {
    const { parent, index } = found;
    const update = (node: LayoutNode): LayoutNode => {
      if (node.type === "pane") return node;
      if (node !== parent) return { ...node, children: node.children.map(update) };
      const children = [...node.children];
      const sizes = [...node.sizes];
      const half = sizes[index] / 2;
      sizes[index] = half;
      const at = place === "after" ? index + 1 : index;
      children.splice(at, 0, newPane);
      sizes.splice(at, 0, half);
      return { ...node, children, sizes };
    };
    return update(root);
  }
  return (
    mapPane(root, targetId, (target) => ({
      type: "split",
      id: newSplitId(),
      direction,
      children: place === "after" ? [target, newPane] : [newPane, target],
      sizes: [0.5, 0.5],
    })) ?? root
  );
}

export function splitPane(
  state: PaneLayoutState,
  targetId: string,
  direction: Direction,
  newId: string,
  place: "before" | "after" = "after",
): PaneLayoutState {
  const ids = paneIds(state);
  if (!ids.includes(targetId) || ids.includes(newId)) return state;
  const root = insertBeside(state.root, targetId, direction, { type: "pane", id: newId }, place);
  return { ...state, root: normalize(root), activeId: newId, maximizedId: null };
}

export function closePane(state: PaneLayoutState, id: string): PaneLayoutState {
  const ids = paneIds(state);
  if (ids.length <= 1 || !ids.includes(id)) return state;
  const root = normalize(mapPane(state.root, id, () => null) as LayoutNode);
  const remaining = paneIds({ root });
  let activeId = state.activeId;
  if (activeId === id) {
    const index = ids.indexOf(id);
    activeId = remaining[Math.min(index, remaining.length - 1)] ?? remaining[0];
    // Prefer the pane that was just before the closed one.
    if (index > 0 && remaining.includes(ids[index - 1])) activeId = ids[index - 1];
  }
  return {
    root,
    activeId,
    maximizedId: state.maximizedId === id ? null : state.maximizedId,
  };
}

export function movePane(
  state: PaneLayoutState,
  id: string,
  targetId: string,
  edge: Edge,
): PaneLayoutState {
  const ids = paneIds(state);
  if (id === targetId || !ids.includes(id) || !ids.includes(targetId)) return state;
  if (edge === "center") {
    const swap = (node: LayoutNode): LayoutNode =>
      node.type === "pane"
        ? node.id === id
          ? { type: "pane", id: targetId }
          : node.id === targetId
            ? { type: "pane", id }
            : node
        : { ...node, children: node.children.map(swap) };
    return { ...state, root: swap(state.root), activeId: id };
  }
  const without = normalize(mapPane(state.root, id, () => null) as LayoutNode);
  const direction: Direction = edge === "left" || edge === "right" ? "row" : "column";
  const place = edge === "left" || edge === "top" ? "before" : "after";
  const root = insertBeside(without, targetId, direction, { type: "pane", id }, place);
  return { ...state, root: normalize(root), activeId: id, maximizedId: null };
}

export function resizeSplit(
  state: PaneLayoutState,
  splitId: string,
  index: number,
  delta: number,
): PaneLayoutState {
  let changed = false;
  const update = (node: LayoutNode): LayoutNode => {
    if (node.type === "pane") return node;
    if (node.id !== splitId) return { ...node, children: node.children.map(update) };
    if (index < 0 || index >= node.children.length - 1) return node;
    const sizes = [...node.sizes];
    const pair = sizes[index] + sizes[index + 1];
    // Deep splits can leave a pair smaller than two minimums; clamp to what
    // the pair can give, so neither side goes to zero or below.
    const min = Math.min(MIN_FRACTION, pair / 2);
    const first = Math.max(min, Math.min(pair - min, sizes[index] + delta));
    if (first === sizes[index]) return node;
    sizes[index] = first;
    sizes[index + 1] = pair - first;
    changed = true;
    return { ...node, sizes };
  };
  const root = update(state.root);
  return changed ? { ...state, root } : state;
}

export function setActive(state: PaneLayoutState, id: string): PaneLayoutState {
  if (state.activeId === id || !paneIds(state).includes(id)) return state;
  return { ...state, activeId: id };
}

export function toggleMaximize(state: PaneLayoutState, id: string): PaneLayoutState {
  if (!paneIds(state).includes(id)) return state;
  return {
    ...state,
    activeId: id,
    maximizedId: state.maximizedId === id ? null : id,
  };
}

export interface DividerRect {
  splitId: string;
  /** Boundary between children `index` and `index + 1`. */
  index: number;
  direction: Direction;
  /** Zero-width (row) or zero-height (column) line. */
  rect: Rect;
  /** The split's own rect, to turn pixel drags into fractions. */
  splitRect: Rect;
}

/** Pane and divider positions as fractions of the workspace. */
export function computeRects(root: LayoutNode): {
  panes: { id: string; rect: Rect }[];
  dividers: DividerRect[];
} {
  const panes: { id: string; rect: Rect }[] = [];
  const dividers: DividerRect[] = [];
  const walk = (node: LayoutNode, rect: Rect) => {
    if (node.type === "pane") {
      panes.push({ id: node.id, rect });
      return;
    }
    const along = node.direction === "row" ? rect.width : rect.height;
    let offset = 0;
    const childRects = node.sizes.map((size) => {
      const start = offset;
      offset += size * along;
      return node.direction === "row"
        ? { x: rect.x + start, y: rect.y, width: size * along, height: rect.height }
        : { x: rect.x, y: rect.y + start, width: rect.width, height: size * along };
    });
    childRects.slice(0, -1).forEach((child, index) => {
      dividers.push({
        splitId: node.id,
        index,
        direction: node.direction,
        rect:
          node.direction === "row"
            ? { x: child.x + child.width, y: rect.y, width: 0, height: rect.height }
            : { x: rect.x, y: child.y + child.height, width: rect.width, height: 0 },
        splitRect: rect,
      });
    });
    node.children.forEach((child, i) => {
      walk(child, childRects[i]);
    });
  };
  walk(root, { x: 0, y: 0, width: 1, height: 1 });
  // Dividers listed parent-first; panes in reading order.
  return { panes, dividers };
}

function validNode(raw: unknown, seen: Set<string>): LayoutNode | null {
  if (!raw || typeof raw !== "object") return null;
  const node = raw as Record<string, unknown>;
  if (typeof node.id !== "string" || !node.id) return null;
  if (node.type === "pane") {
    if (seen.has(node.id)) return null;
    seen.add(node.id);
    return { type: "pane", id: node.id };
  }
  if (node.type !== "split") return null;
  if (node.direction !== "row" && node.direction !== "column") return null;
  if (!Array.isArray(node.children) || node.children.length < 2) return null;
  if (!Array.isArray(node.sizes) || node.sizes.length !== node.children.length) return null;
  const children: LayoutNode[] = [];
  for (const child of node.children) {
    const valid = validNode(child, seen);
    if (!valid) return null;
    children.push(valid);
  }
  const sizes = node.sizes.map((s) =>
    typeof s === "number" && Number.isFinite(s) && s > 0 ? s : 0,
  );
  if (sizes.some((s) => s === 0)) return null;
  return {
    type: "split",
    id: node.id,
    direction: node.direction,
    children,
    sizes: normalizeSizes(sizes),
  };
}

/** Checks saved layout data; anything malformed returns `fallback`. */
export function validatePaneLayout(raw: unknown, fallback: PaneLayoutState): PaneLayoutState {
  if (!raw || typeof raw !== "object") return fallback;
  const data = raw as Record<string, unknown>;
  const root = validNode(data.root, new Set());
  if (!root) return fallback;
  const ids = collectIds(root);
  const activeId =
    typeof data.activeId === "string" && ids.includes(data.activeId) ? data.activeId : ids[0];
  const maximizedId =
    typeof data.maximizedId === "string" && ids.includes(data.maximizedId)
      ? data.maximizedId
      : null;
  return { root, activeId, maximizedId };
}
