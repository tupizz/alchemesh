import { defineConfig } from "@playwright/test";

const PORT = 4174;

/** Runs against the production build, because the security policy only exists there. */
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  fullyParallel: true,
  expect: { timeout: 20_000 },
  workers: 2,
  forbidOnly: !!process.env.CI,
  reporter: [["list"]],
  // The full browser draws WebGL as a visitor sees it. The headless shell does not have the same graphics.
  use: { channel: "chromium", baseURL: `http://localhost:${PORT}`, viewport: { width: 1280, height: 800 }, ignoreHTTPSErrors: true, trace: "retain-on-failure" },
  // CI runs each project in its own shards. A new file is part of "page" without a change here.
  projects: [
    { name: "page", testIgnore: "undo.spec.ts" },
    // Dozens of steps each, which a machine without a graphics card draws one by one.
    { name: "undo", testMatch: "undo.spec.ts", timeout: 180_000 },
  ],
  // Never an old server: it would serve the page of an earlier build.
  webServer: { command: `npx next start -p ${PORT}`, url: `http://localhost:${PORT}`, reuseExistingServer: false },
});
