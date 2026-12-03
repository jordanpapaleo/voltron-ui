// Side-panel state (open/closed and width) that survives restarts. Create one
// per app at module level; code outside React (menus, shortcuts, other stores)
// can call it directly, and `usePanelLayout` hands the parts their props.
import { useCallback, useSyncExternalStore } from "react";
import { type Bounds, clampWidth, DEFAULT_BOUNDS, type Side } from "./bounds";

export interface SideState {
  open: boolean;
  width: number;
}

export type PanelLayoutState = Partial<Record<Side, SideState>>;

export interface SideConfig {
  bounds?: Partial<Bounds>;
  /** Open on first launch. Default true. */
  open?: boolean;
}

export interface PanelLayoutOptions {
  /** localStorage key the layout is saved under. */
  storageKey: string;
  /** Only configured sides exist. */
  left?: SideConfig;
  right?: SideConfig;
  /** Reads the app's previous saved format; called only when `storageKey` is empty. */
  migrate?: () => unknown;
}

export interface PanelLayout {
  getState(): PanelLayoutState;
  subscribe(listener: () => void): () => void;
  bounds(side: Side): Bounds;
  setOpen(side: Side, open: boolean): void;
  toggle(side: Side): void;
  resize(side: Side, width: number): void;
}

type ResolvedSides = Partial<Record<Side, { bounds: Bounds; open: boolean }>>;

const SIDES: Side[] = ["left", "right"];

/** Checks saved data against the configured sides; bad or missing values become defaults. */
export function validateLayout(raw: unknown, sides: ResolvedSides): PanelLayoutState {
  const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const state: PanelLayoutState = {};
  for (const side of SIDES) {
    const config = sides[side];
    if (!config) continue;
    const saved = (data[side] && typeof data[side] === "object" ? data[side] : {}) as Record<
      string,
      unknown
    >;
    state[side] = {
      open: typeof saved.open === "boolean" ? saved.open : config.open,
      width: clampWidth(saved.width, config.bounds),
    };
  }
  return state;
}

function resolve(options: PanelLayoutOptions): ResolvedSides {
  const sides: ResolvedSides = {};
  for (const side of SIDES) {
    const config = options[side];
    if (!config) continue;
    sides[side] = {
      bounds: { ...DEFAULT_BOUNDS[side], ...config.bounds },
      open: config.open ?? true,
    };
  }
  return sides;
}

function load(options: PanelLayoutOptions, sides: ResolvedSides): PanelLayoutState {
  let raw: unknown = null;
  try {
    const text = localStorage.getItem(options.storageKey);
    raw = text === null ? (options.migrate?.() ?? null) : JSON.parse(text);
  } catch {
    raw = null;
  }
  return validateLayout(raw, sides);
}

export function createPanelLayout(options: PanelLayoutOptions): PanelLayout {
  const sides = resolve(options);
  let state = load(options, sides);
  const listeners = new Set<() => void>();

  const configured = (side: Side) => {
    const config = sides[side];
    if (!config) throw new Error(`Panel layout "${options.storageKey}" has no ${side} side`);
    return config;
  };

  const update = (side: Side, patch: Partial<SideState>) => {
    const current = state[side];
    if (!current) return;
    const next = { ...current, ...patch };
    if (next.open === current.open && next.width === current.width) return;
    state = { ...state, [side]: next };
    try {
      localStorage.setItem(options.storageKey, JSON.stringify(state));
    } catch {
      /* The layout keeps working in memory when storage is unavailable. */
    }
    for (const listener of listeners) listener();
  };

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    bounds: (side) => configured(side).bounds,
    setOpen: (side, open) => update(side, { open }),
    toggle: (side) => update(side, { open: !state[side]?.open }),
    resize: (side, width) => update(side, { width: clampWidth(width, configured(side).bounds) }),
  };
}

/** Props for `<SidePanel {...layout.panel("left")}>`. */
export interface SidePanelLayoutProps {
  side: Side;
  id: string;
  open: boolean;
  width: number;
  bounds: Bounds;
  onResize: (width: number) => void;
}

/** Props for `<PanelToggle {...layout.toggle("left")}>`. */
export interface PanelToggleLayoutProps {
  side: Side;
  open: boolean;
  onToggle: () => void;
  controls: string;
}

export const panelId = (side: Side) => `vt-panel-${side}`;

export function usePanelLayout(layout: PanelLayout) {
  const state = useSyncExternalStore(layout.subscribe, layout.getState, layout.getState);
  const panel = useCallback(
    (side: Side): SidePanelLayoutProps => ({
      side,
      id: panelId(side),
      open: state[side]?.open ?? false,
      width: state[side]?.width ?? layout.bounds(side).initial,
      bounds: layout.bounds(side),
      onResize: (width) => layout.resize(side, width),
    }),
    [layout, state],
  );
  const toggle = useCallback(
    (side: Side): PanelToggleLayoutProps => ({
      side,
      open: state[side]?.open ?? false,
      onToggle: () => layout.toggle(side),
      controls: panelId(side),
    }),
    [layout, state],
  );
  return { state, panel, toggle };
}
