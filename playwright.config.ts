import { defineConfig, devices } from "@playwright/test";

/**
 * E2E config. The suite runs against the production build, which is what a
 * visitor gets: the development server compiles each page as it is first asked
 * for and runs every effect twice, and what failed there was mostly that. A Node
 * preload (test/e2e/fetch-mock.cjs) patches globalThis.fetch for the build and
 * the server alike, answering for every music service with canned data and
 * letting localhost through, so it all runs offline on the built-in CATALOG.
 */
export default defineConfig({
  testDir: "./test/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "html",
  use: {
    baseURL: "http://localhost:3000",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    // Devcontainers/CI images often mount a tiny 64MB /dev/shm, which makes
    // Chromium tabs crash ("Target crashed"). Force off-heap temp storage.
    // Also disable the GPU process + force SwiftShader software WebGL: the
    // release-detail sheet mounts a three.js canvas, and hardware GL paths
    // crash the renderer ("Page crashed") in GPU-less containers.
    launchOptions: {
      args: [
        "--disable-dev-shm-usage",
        "--disable-gpu",
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
      ],
    },
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
  ],
  webServer: {
    // Built here, with the mock in place, and with a CLEAN data cache: an
    // unmocked build keeps the real feeds in .next/cache for up to 30 days, and
    // writes them into the pages it prerenders. On a runner with a good
    // connection that is ~2000 releases, and the tests know the CATALOG.
    command: "node -e \"require('fs').rmSync('.next/cache',{recursive:true,force:true})\" && npm run build && npm start",
    url: "http://localhost:3000",
    reuseExistingServer: !process.env.CI,
    timeout: 480_000,
    // For the build and the server both: neither touches the real network.
    env: {
      ...process.env,
      NODE_OPTIONS: [
        process.env.NODE_OPTIONS,
        `--require ${require("path").resolve(__dirname, "test/e2e/fetch-mock.cjs")}`,
      ]
        .filter(Boolean)
        .join(" "),
    },
  },
});