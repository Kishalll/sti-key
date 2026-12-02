import { defineConfig } from "vitest/config";

// Tests run in Node; page.js tests switch to jsdom per file
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
  },
});
