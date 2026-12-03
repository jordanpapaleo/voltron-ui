import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Library build: ESM + one stylesheet. React stays a peer dependency.
export default defineConfig({
  plugins: [react()],
  build: {
    // Core UI, plus the terminal tool and its Tauri engine as separate entries,
    // so the core never pulls in xterm or Tauri.
    lib: {
      entry: {
        index: "src/index.ts",
        terminal: "src/terminal/index.ts",
        "terminal-tauri": "src/terminal/tauri.ts",
      },
      formats: ["es"],
      fileName: (_format, name) => `${name}.js`,
    },
    cssCodeSplit: false,
    // Keep tsc's .d.ts files when rebuilding in watch mode (`build` cleans dist first).
    emptyOutDir: false,
    rollupOptions: {
      external: ["react", "react-dom", "react/jsx-runtime", /^@xterm\//, /^@tauri-apps\/api/],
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
