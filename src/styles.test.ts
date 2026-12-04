import { readFileSync } from "node:fs";
import { resolve } from "node:path";

it("puts every rule in the components layer so app utilities can override it", () => {
  const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .trim();
  expect(css.startsWith("@layer components {")).toBe(true);
  expect(css.endsWith("}")).toBe(true);
});

it("has no active-pane highlight", () => {
  const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");
  expect(css).not.toContain("data-active");
});

it("shows a closed hand everywhere while dragging, and an open hand on grips", () => {
  const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");
  expect(css).toMatch(/\.vt-dragging,\s*\.vt-dragging \*\s*\{\s*cursor: grabbing !important;/);
  expect(css).toMatch(/\.vt-dock-grip:not\(:disabled\)\s*\{\s*cursor: grab;/);
  expect(css).toMatch(/\.vt-dock-grip:not\(:disabled\):active\s*\{\s*cursor: grabbing;/);
});

it("pane dividers hover like side-panel separators: a thin neutral line, not a primary fill", () => {
  const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");
  const divider = css.slice(css.indexOf(".vt-pane-divider"), css.indexOf(".vt-pane-drop"));
  expect(divider).not.toContain("--color-primary");
  expect(divider).toContain("var(--color-base-content) 18%");
  expect(divider).toContain("::after");
});

it("chat text follows the shared typography size once an app opts in", () => {
  const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");
  expect(css).toMatch(
    /:root\[data-vt-typography\]\s*\{\s*--chat-font-size:\s*var\(--vt-font-size\);/,
  );
  expect(css).toMatch(
    /:root\[data-vt-typography\] \.vt-chat-prose\s*\{\s*font-size: var\(--vt-font-size\)/,
  );
});

it("draws the drop highlight above tab content (e.g. a terminal)", () => {
  const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");
  const rule = css.match(/\.vt-pane-drop \{[^}]*\}/)?.[0] ?? "";
  const z = Number(rule.match(/z-index:\s*(\d+)/)?.[1] ?? 0);
  // Tab bodies sit at z 1 (Dock.tsx); the highlight must be above them.
  expect(z).toBeGreaterThan(1);
});

it("styles the markdown editor from theme variables and the shared typography", () => {
  const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");
  const md = css.slice(css.indexOf("Markdown editor (the `markdown` entry)"));
  expect(md).toContain(".vt-md-content");
  expect(md).toContain(".vt-md-mermaid");
  expect(md).toContain(".vt-md-find-active");
  expect(md).toContain('.vt-md-mode-button[aria-pressed="true"]');
  // Only theme variables: no hard-coded text or surface colours.
  expect(md).not.toMatch(/color:\s*#/);
  expect(md).not.toMatch(/background(-color)?:\s*#/);
});
