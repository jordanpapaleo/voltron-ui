// Markdown files in the Editor: the shared MarkdownEditor from the `markdown`
// entry, loaded on first use. Only a dynamic import reaches that entry, so the
// `code` entry never pulls in TipTap or Mermaid for apps that open no markdown
// (core-deps.test.ts follows static imports only, and checks this).
import { lazy } from "react";

/** Rendered (rich text) or the raw markdown source. Mirrors the markdown entry's MarkdownMode. */
export type MarkdownFileMode = "rendered" | "source";

/** `.md` and `.markdown` files open in the markdown editor. */
export function isMarkdownPath(path: string): boolean {
  // Matches "notes.MD" and "a.markdown"; not "a.mdx" or "markdown".
  return /\.(md|markdown)$/i.test(path);
}

/** The bits of MarkdownEditorHandle the Editor uses (typed here: no static import). */
export interface MarkdownFileHandle {
  getMarkdown(): string;
  setMarkdown(markdown: string): void;
}

export const LazyMarkdownEditor = lazy(() =>
  import("../markdown").then((m) => ({ default: m.MarkdownEditor })),
);

export const LazyMarkdownModeToggle = lazy(() =>
  import("../markdown").then((m) => ({ default: m.MarkdownModeToggle })),
);

// A URL scheme at the start: matches "https://x" and "data:image/png"; not "img/a.png" or "./a:b.png".
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/**
 * The file an image `src` in `filePath` (relative to `folderPath`) points at,
 * or null for a URL (`https:`, `data:`, …), which is shown as written.
 */
export function imageFilePath(src: string, folderPath: string, filePath: string): string | null {
  if (URL_SCHEME.test(src) || src.startsWith("//")) return null;
  // Cuts a query or fragment: "a.png?v=1" -> "a.png"; "a.png" is left as is.
  const clean = src.split(/[?#]/)[0] ?? src;
  let decoded = clean;
  try {
    decoded = decodeURI(clean);
  } catch {
    /* keep it as written */
  }
  if (decoded.startsWith("/")) return decoded;
  const dir = filePath.includes("/") ? filePath.slice(0, filePath.lastIndexOf("/")) : "";
  const parts = [...folderPath.split("/"), ...dir.split("/"), ...decoded.split("/")];
  const out: string[] = [];
  for (const part of parts) {
    if (part === "" || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return `/${out.join("/")}`;
}
