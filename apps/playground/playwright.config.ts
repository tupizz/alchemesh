import { defineConfig } from "@playwright/test";

const PORT = 4174;

/** Runs against the production build, because the security policy only exists there. */
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  expect: { timeout: 20_000 },
  workers: 2,
  forbidOnly: !!process.env.CI,
  reporter: [["list"]],
  // The full browser draws WebGL as a visitor sees it. The headless shell does not have the same graphics.
  use: { channel: "chromium", baseURL: `http://localhost:${PORT}`, viewport: { width: 1280, height: 800 }, ignoreHTTPSErrors: true, trace: "retain-on-failure" },
  // Never an old server: it would serve the page of an earlier build.
  webServer: { command: `npx next start -p ${PORT}`, url: `http://localhost:${PORT}`, reuseExistingServer: false },
});
