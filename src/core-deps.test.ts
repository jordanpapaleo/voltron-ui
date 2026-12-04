// @vitest-environment node
// The core entry must stay light: no Tauri, Zustand, xterm or markdown in
// anything `src/index.ts` imports (those live in the terminal and chat entries).
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const FORBIDDEN = [/^@tauri-apps\//, /^zustand/, /^@xterm\//, /^react-markdown/, /^remark-/];

function resolveLocal(from: string, spec: string): string | null {
  const base = resolve(dirname(from), spec);
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) {
    if (existsSync(candidate) && !candidate.endsWith("/")) {
      try {
        readFileSync(candidate);
        return candidate;
      } catch {
        /* a directory */
      }
    }
  }
  return null;
}

function importGraph(entry: string) {
  const seen = new Set<string>();
  const packages = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, "utf8");
    for (const m of source.matchAll(
      /(?:import|export)[^"']*?from\s+["']([^"']+)["']|import\s+["']([^"']+)["']/g,
    )) {
      const spec = m[1] ?? m[2];
      if (spec.startsWith(".")) {
        const next = resolveLocal(file, spec);
        if (next) queue.push(next);
      } else {
        packages.add(spec);
      }
    }
  }
  return { files: [...seen], packages: [...packages] };
}

it("the core entry imports no Tauri, Zustand, xterm or markdown", () => {
  const { files, packages } = importGraph(resolve(__dirname, "index.ts"));
  expect(files.some((f) => f.includes("/chrome/ContextMenu"))).toBe(true);
  expect(
    files.filter((f) => f.includes("/chat/") || f.includes("/terminal/") || f.includes("/code/")),
  ).toEqual([]);
  expect(packages.filter((p) => FORBIDDEN.some((re) => re.test(p)))).toEqual([]);
});

it("the code entry imports no Tauri, Zustand, xterm, markdown, chat or terminal", () => {
  const { files, packages } = importGraph(resolve(__dirname, "code/index.ts"));
  expect(files.some((f) => f.endsWith("/code/tools.tsx"))).toBe(true);
  expect(files.filter((f) => f.includes("/chat/") || f.includes("/terminal/"))).toEqual([]);
  expect(packages.filter((p) => FORBIDDEN.some((re) => re.test(p)))).toEqual([]);
});
