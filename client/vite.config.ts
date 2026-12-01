import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Built straight into the extension: the side panel page plus the background script,
// which the manifest loads from a fixed path
export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: "./",
  build: {
    outDir: "../extension/dashboard",
    emptyOutDir: true,
    rollupOptions: {
      input: { index: "index.html", background: "src/background.ts" },
      output: {
        entryFileNames: (chunk) => (chunk.name === "background" ? "background.js" : "assets/[name]-[hash].js"),
      },
    },
  },
});
