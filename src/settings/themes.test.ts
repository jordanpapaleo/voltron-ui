import { applyTheme, findTheme, injectThemeStyles, THEMES } from "./themes";

it("ships the suite's 15 themes", () => {
  expect(THEMES.map((t) => t.id)).toEqual([
    "light",
    "dark",
    "cyberpunk",
    "synthwave",
    "lofi",
    "cmyk",
    "garden",
    "nord",
    "dracula",
    "abyss",
    "corporate",
    "retro",
    "dim",
    "sunset",
    "winter",
  ]);
});

it("injects one style block per theme with the derived border and muted tokens", () => {
  injectThemeStyles();
  injectThemeStyles();
  const blocks = document.querySelectorAll("#voltron-themes");
  expect(blocks).toHaveLength(1);
  const css = blocks[0].textContent ?? "";
  expect(css).toContain('[data-theme="nord"]');
  expect(css).toContain(
    "--color-muted: color-mix(in oklch, var(--color-base-content) 64%, transparent)",
  );
  expect(css).toContain(
    "--color-border: color-mix(in oklch, var(--color-base-content) 10%, transparent)",
  );
});

it("applyTheme sets data-theme on the root element", () => {
  applyTheme(findTheme("nord"));
  expect(document.documentElement.getAttribute("data-theme")).toBe("nord");
});

it("findTheme falls back to dark for unknown or missing ids", () => {
  expect(findTheme("nope").id).toBe("dark");
  expect(findTheme(null).id).toBe("dark");
  expect(findTheme("nope", "light").id).toBe("light");
});
