import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Library build: ESM + one stylesheet. React stays a peer dependency.
export default defineConfig({
  plugins: [react()],
  build: {
    lib: { entry: "src/index.ts", formats: ["es"], fileName: "index" },
    cssCodeSplit: false,
    // Keep tsc's .d.ts files when rebuilding in watch mode (`build` cleans dist first).
    emptyOutDir: false,
    rollupOptions: {
      external: ["react", "react-dom", "react/jsx-runtime"],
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
