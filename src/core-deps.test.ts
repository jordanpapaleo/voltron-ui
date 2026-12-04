// @vitest-environment node
// The core entry must stay light: no Tauri, Zustand, xterm, markdown, CodeMirror
// or TipTap/Mermaid in anything `src/index.ts` imports (those live in the
// terminal, chat, code and markdown entries).
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";

const FORBIDDEN = [/^@tauri-apps\//, /^zustand/, /^@xterm\//, /^react-markdown/, /^remark-/];
/** The code entry's editor: allowed there, never in the core. */
const CODE_EDITOR = [/^@codemirror\//, /^@lezer\//];
/** The markdown entry's editor: allowed there only. */
const MARKDOWN_EDITOR = [
  /^@tiptap\//,
  /^tiptap-markdown/,
  /^markdown-it/,
  /^lowlight/,
  /^mermaid/,
  /^dompurify/,
];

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

/**
 * The static import graph. Dynamic `import("…")` is deliberately not followed:
 * it is how an entry stays lazy (Mermaid in the markdown entry, and later the
 * `code` entry's lazy markdown editor).
 */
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

it("the core entry imports no Tauri, Zustand, xterm, markdown, CodeMirror or TipTap", () => {
  const { files, packages } = importGraph(resolve(__dirname, "index.ts"));
  expect(files.some((f) => f.includes("/chrome/ContextMenu"))).toBe(true);
  expect(
    files.filter(
      (f) =>
        f.includes("/chat/") ||
        f.includes("/terminal/") ||
        f.includes("/code/") ||
        f.includes("/markdown/"),
    ),
  ).toEqual([]);
  expect(
    packages.filter((p) =>
      [...FORBIDDEN, ...CODE_EDITOR, ...MARKDOWN_EDITOR].some((re) => re.test(p)),
    ),
  ).toEqual([]);
});

it("the code entry imports no Tauri, Zustand, xterm, markdown, chat or terminal", () => {
  const { files, packages } = importGraph(resolve(__dirname, "code/index.ts"));
  expect(files.some((f) => f.endsWith("/code/tools.tsx"))).toBe(true);
  expect(files.some((f) => f.endsWith("/code/TodoView.tsx"))).toBe(true);
  expect(files.some((f) => f.endsWith("/code/CodeEditor.tsx"))).toBe(true);
  expect(files.filter((f) => f.includes("/chat/") || f.includes("/terminal/"))).toEqual([]);
  expect(packages.filter((p) => FORBIDDEN.some((re) => re.test(p)))).toEqual([]);
  // Non-markdown users of the code entry must not pull in TipTap or Mermaid:
  // .md files load the markdown entry with a dynamic import only.
  expect(files.filter((f) => f.includes("/markdown/"))).toEqual([]);
  expect(packages.filter((p) => MARKDOWN_EDITOR.some((re) => re.test(p)))).toEqual([]);
  expect(readFileSync(resolve(__dirname, "code/markdown-file.tsx"), "utf8")).toContain(
    'import("../markdown")',
  );
});

it("the markdown entry imports no Tauri, Zustand, xterm, CodeMirror, chat, terminal or code", () => {
  const { files, packages } = importGraph(resolve(__dirname, "markdown/index.ts"));
  expect(files.some((f) => f.endsWith("/markdown/MarkdownEditor.tsx"))).toBe(true);
  expect(files.some((f) => f.endsWith("/markdown/MarkdownModeToggle.tsx"))).toBe(true);
  expect(
    files.filter((f) => f.includes("/chat/") || f.includes("/terminal/") || f.includes("/code/")),
  ).toEqual([]);
  // react-markdown/remark are the chat's renderer, not this editor's.
  expect(packages.filter((p) => [...FORBIDDEN, ...CODE_EDITOR].some((re) => re.test(p)))).toEqual(
    [],
  );
  expect(packages.some((p) => p.startsWith("@tiptap/"))).toBe(true);
  // Mermaid is several megabytes: only ever a dynamic import, on the first diagram.
  expect(packages.filter((p) => /^mermaid/.test(p))).toEqual([]);
  const mermaidModule = readFileSync(resolve(__dirname, "markdown/mermaid.ts"), "utf8");
  expect(mermaidModule).toContain('import("mermaid")');
});

it("tiptap-markdown parses with markdown-it 14.1 (14.3 changes blank-line paragraphs)", () => {
  // The cursor mapping and blank-line placeholders depend on this; apps pin it
  // with an npm `overrides` entry (see README, markdown entry).
  const require = createRequire(resolve(__dirname, "../node_modules/tiptap-markdown/package.json"));
  const version = (require("markdown-it/package.json") as { version: string }).version;
  expect(version).toMatch(/^14\.1\./);
});
