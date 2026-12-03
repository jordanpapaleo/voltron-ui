import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Demo page: the four app compositions, styled like the apps (Tailwind + daisyUI).
export default defineConfig({
  root: "demo",
  plugins: [react(), tailwindcss()],
  server: { port: 1460, strictPort: true },
});
