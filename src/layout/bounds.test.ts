import { clampWidth, DEFAULT_BOUNDS } from "./bounds";

it("uses Forge's panel sizes as defaults, with no fixed maximum", () => {
  expect(DEFAULT_BOUNDS).toEqual({
    left: { min: 200, max: Number.POSITIVE_INFINITY, initial: 264 },
    right: { min: 360, max: Number.POSITIVE_INFINITY, initial: 500 },
  });
});

it("clamps to the bounds", () => {
  expect(clampWidth(100, DEFAULT_BOUNDS.left)).toBe(200);
  expect(clampWidth(999, { min: 200, max: 420, initial: 264 })).toBe(420);
  expect(clampWidth(5000, DEFAULT_BOUNDS.left)).toBe(5000);
  expect(clampWidth(300, DEFAULT_BOUNDS.left)).toBe(300);
});

it("falls back to the initial width for non-numbers", () => {
  expect(clampWidth(Number.NaN, DEFAULT_BOUNDS.left)).toBe(264);
  expect(clampWidth("x", DEFAULT_BOUNDS.left)).toBe(264);
  expect(clampWidth(Number.POSITIVE_INFINITY, DEFAULT_BOUNDS.left)).toBe(264);
});
