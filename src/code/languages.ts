// Which CodeMirror language a file gets, by its name or extension. Languages
// load on demand (dynamic imports), so an app only fetches the ones it opens.
import { StreamLanguage, type StreamParser } from "@codemirror/language";
import type { Extension } from "@codemirror/state";

export type LanguageId =
  | "typescript"
  | "tsx"
  | "javascript"
  | "jsx"
  | "json"
  | "rust"
  | "python"
  | "css"
  | "html"
  | "markdown"
  | "yaml"
  | "toml"
  | "shell"
  | "go"
  | "ruby"
  | "swift"
  | "sql"
  | "dockerfile"
  | "properties"
  | "diff";

const BY_EXTENSION: Record<string, LanguageId> = {
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  json: "json",
  jsonc: "json",
  json5: "json",
  rs: "rust",
  py: "python",
  pyi: "python",
  css: "css",
  scss: "css",
  less: "css",
  html: "html",
  htm: "html",
  svg: "html",
  xml: "html",
  md: "markdown",
  markdown: "markdown",
  mdx: "markdown",
  yaml: "yaml",
  yml: "yaml",
  toml: "toml",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  fish: "shell",
  go: "go",
  rb: "ruby",
  swift: "swift",
  sql: "sql",
  dockerfile: "dockerfile",
  ini: "properties",
  env: "properties",
  properties: "properties",
  cfg: "properties",
  conf: "properties",
  diff: "diff",
  patch: "diff",
};

const BY_NAME: Record<string, LanguageId> = {
  dockerfile: "dockerfile",
  ".bashrc": "shell",
  ".zshrc": "shell",
  ".profile": "shell",
  ".bash_profile": "shell",
  ".zprofile": "shell",
  ".env": "properties",
  ".gitconfig": "properties",
  ".editorconfig": "properties",
  "cargo.lock": "toml",
};

/** The language for a path (by file name, then extension); null for plain text. */
export function languageFor(path: string): LanguageId | null {
  const name = (path.split("/").pop() ?? path).toLowerCase();
  if (BY_NAME[name]) return BY_NAME[name];
  if (name.startsWith(".env.")) return "properties";
  const dot = name.lastIndexOf(".");
  if (dot < 0) return null;
  return BY_EXTENSION[name.slice(dot + 1)] ?? null;
}

async function legacy<S>(load: () => Promise<StreamParser<S>>): Promise<Extension> {
  return StreamLanguage.define(await load());
}

/** Loads a language's CodeMirror support. */
export async function loadLanguage(id: LanguageId): Promise<Extension> {
  switch (id) {
    case "typescript":
    case "tsx":
    case "javascript":
    case "jsx": {
      const { javascript } = await import("@codemirror/lang-javascript");
      return javascript({
        typescript: id === "typescript" || id === "tsx",
        jsx: id === "tsx" || id === "jsx",
      });
    }
    case "json":
      return (await import("@codemirror/lang-json")).json();
    case "rust":
      return (await import("@codemirror/lang-rust")).rust();
    case "python":
      return (await import("@codemirror/lang-python")).python();
    case "css":
      return (await import("@codemirror/lang-css")).css();
    case "html":
      return (await import("@codemirror/lang-html")).html();
    case "markdown":
      return (await import("@codemirror/lang-markdown")).markdown();
    case "yaml":
      return (await import("@codemirror/lang-yaml")).yaml();
    case "toml":
      return legacy(async () => (await import("@codemirror/legacy-modes/mode/toml")).toml);
    case "shell":
      return legacy(async () => (await import("@codemirror/legacy-modes/mode/shell")).shell);
    case "go":
      return legacy(async () => (await import("@codemirror/legacy-modes/mode/go")).go);
    case "ruby":
      return legacy(async () => (await import("@codemirror/legacy-modes/mode/ruby")).ruby);
    case "swift":
      return legacy(async () => (await import("@codemirror/legacy-modes/mode/swift")).swift);
    case "sql":
      return legacy(async () => (await import("@codemirror/legacy-modes/mode/sql")).standardSQL);
    case "dockerfile":
      return legacy(
        async () => (await import("@codemirror/legacy-modes/mode/dockerfile")).dockerFile,
      );
    case "properties":
      return legacy(
        async () => (await import("@codemirror/legacy-modes/mode/properties")).properties,
      );
    case "diff":
      return legacy(async () => (await import("@codemirror/legacy-modes/mode/diff")).diff);
  }
}
