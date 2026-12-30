import path from "node:path";
import { defineConfig } from "vitest/config";

/** The tests with a real database under them (test/db/stand.ts). One file at a time: they share it. */
export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname) } },
  test: {
    environment: "node",
    include: ["test/db/**/*.db.test.ts"],
    globalSetup: ["test/db/global.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
