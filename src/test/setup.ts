import "@testing-library/jest-dom/vitest";

// jsdom has no layout: CodeMirror (Files' editor) measures text ranges.
if (typeof Range !== "undefined" && !Range.prototype.getClientRects) {
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
  Range.prototype.getClientRects = () =>
    Object.assign([], { item: () => null }) as unknown as DOMRectList;
}
