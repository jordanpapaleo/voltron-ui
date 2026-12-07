import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Library build: ESM + one stylesheet. React stays a peer dependency.
export default defineConfig({
  plugins: [react()],
  build: {
    // Core UI, plus the terminal, chat, code and markdown tools (and their Tauri
    // engines) as separate entries, so the core never pulls in xterm, markdown,
    // CodeMirror, TipTap, Mermaid or Tauri.
    lib: {
      entry: {
        index: "src/index.ts",
        terminal: "src/terminal/index.ts",
        "terminal-tauri": "src/terminal/tauri.ts",
        chat: "src/chat/index.ts",
        "chat-tauri": "src/chat/tauri.ts",
        code: "src/code/index.ts",
        markdown: "src/markdown/index.ts",
      },
      formats: ["es"],
      fileName: (_format, name) => `${name}.js`,
    },
    cssCodeSplit: false,
    // Keep tsc's .d.ts files when rebuilding in watch mode. `npm run build`
    // builds into a fresh temporary folder instead (scripts/build.mjs).
    emptyOutDir: false,
    rollupOptions: {
      external: [
        "react",
        "react-dom",
        "react/jsx-runtime",
        /^@xterm\//,
        // One copy of CodeMirror in the app (two @codemirror/state copies break it).
        /^@codemirror\//,
        /^@lezer\//,
        /^@tauri-apps\/api/,
        /^react-markdown/,
        /^remark-gfm/,
        // One copy of TipTap/ProseMirror in the app: an app's own extensions
        // (Helm's WikiLink) must share the editor's @tiptap/core and prosemirror.
        /^@tiptap\//,
        /^tiptap-markdown/,
        /^prosemirror-markdown/,
        /^markdown-it/,
        /^lowlight/,
        // Loaded on first diagram (dynamic import), so the app splits it out.
        /^mermaid/,
        /^dompurify/,
      ],
      output: { assetFileNames: "voltron.css" },
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    globals: true,
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
