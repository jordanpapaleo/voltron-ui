import { readFileSync } from "node:fs";
import { resolve } from "node:path";

it("puts every rule in the components layer so app utilities can override it", () => {
  const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .trim();
  expect(css.startsWith("@layer components {")).toBe(true);
  expect(css.endsWith("}")).toBe(true);
});
