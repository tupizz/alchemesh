import { defineConfig } from "@playwright/test";

const browserName = process.env.ENGINE || "chromium";
export default defineConfig({
  testDir: "..",
  testMatch: process.env.ENGINE === "firefox" ? "editor-firefox.spec.ts" : "editor-safari.spec.ts",
  outputDir: "../../walk-results",
  use: {
    browserName,
    screenshot: "on",
    channel: browserName === "chromium" ? "chromium" : undefined,
    baseURL: "http://localhost:4174",
    viewport: {width:1280,height:800},
    actionTimeout: 12000,
    navigationTimeout: 30000,
  },
  workers: 2,
  fullyParallel: true,
  timeout: 180000,
  expect: { timeout: 12000 },
  reporter: "list",
  webServer: {
    command:"node scripts/serve.mjs --mcp -p 4174",
    cwd:process.cwd(),
    url:"http://127.0.0.1:4174",
    env:{ROOMS:"off"},
    reuseExistingServer: !process.env.CI,
  }
});
