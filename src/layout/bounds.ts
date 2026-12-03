export type Side = "left" | "right";

/** Width limits for a side panel, in px. */
export interface Bounds {
  min: number;
  max: number;
  initial: number;
}

/** Forge's panel sizes: the suite default. Apps may pass their own. */
export const DEFAULT_BOUNDS: Record<Side, Bounds> = {
  left: { min: 200, max: 420, initial: 264 },
  right: { min: 360, max: 820, initial: 500 },
};

/** Clamps a width to its bounds; anything that isn't a finite number becomes `initial`. */
export function clampWidth(value: unknown, bounds: Bounds): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return bounds.initial;
  return Math.max(bounds.min, Math.min(bounds.max, value));
}
