import { languageFor, loadLanguage } from "./languages";

it.each([
  ["src/App.tsx", "tsx"],
  ["src/app.ts", "typescript"],
  ["index.js", "javascript"],
  ["view.jsx", "jsx"],
  ["package.json", "json"],
  ["src/lib.rs", "rust"],
  ["main.py", "python"],
  ["styles.css", "css"],
  ["index.html", "html"],
  ["README.md", "markdown"],
  [".github/ci.yml", "yaml"],
  ["Cargo.toml", "toml"],
  ["release.sh", "shell"],
  ["Dockerfile", "dockerfile"],
  [".env.local", "properties"],
  ["LICENSE", null],
  ["photo.PNG", null],
])("%s → %s", (path, id) => {
  expect(languageFor(path)).toBe(id);
});

it("loads every language", async () => {
  for (const id of [
    "typescript",
    "tsx",
    "javascript",
    "jsx",
    "json",
    "rust",
    "python",
    "css",
    "html",
    "markdown",
    "yaml",
    "toml",
    "shell",
    "go",
    "ruby",
    "swift",
    "sql",
    "dockerfile",
    "properties",
    "diff",
  ] as const) {
    expect(await loadLanguage(id)).toBeTruthy();
  }
});
