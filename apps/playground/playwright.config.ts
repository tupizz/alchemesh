import { defineConfig } from "@playwright/test";

const PORT = 4174;
/** The same page with the free trial on, as the real site: it also counts visits. */
export const TRIAL_PORT = 4175;
export const SERVICES_PORT = 4176;

const TRIAL = {
  NEXT_PUBLIC_FREE_TRIAL: "on",
  FREE_TRIAL_PER_PERSON: "1",
  VERCEL_ENV: "production",
  VERCEL_OIDC_TOKEN: "site-token",
  KV_REST_API_URL: `http://127.0.0.1:${SERVICES_PORT}/store`,
  KV_REST_API_TOKEN: "store-token",
  AI_GATEWAY_URL: `http://127.0.0.1:${SERVICES_PORT}/gateway`,
};

// Never an old server: it would serve the page of an earlier build.
const server = (command: string, port: number, env: Record<string, string> = {}) => ({ command, url: `http://127.0.0.1:${port}`, env, reuseExistingServer: false });

/**
 * Without a graphics card Chrome draws WebGL with SwiftShader, which it brings along. Mesa's driver draws the same tests
 * with a third less work. CI installs it and says where it is in this variable, which is one of Vulkan's own.
 */
const MESA = process.env.VK_DRIVER_FILES ? ["--use-angle=vulkan", "--ignore-gpu-blocklist"] : [];

/** These use the names of the site, and other browsers. */
const ADDRESSES = ["addresses*.spec.ts", "wheel-safari.spec.ts"];

/** Runs against the production build, because the security policy only exists there. */
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  fullyParallel: true,
  expect: { timeout: 20_000 },
  workers: 2,
  forbidOnly: !!process.env.CI,
  // A failure of one test does not make the others wait for another run. It still says so: a flaky test is a defect to repair.
  retries: process.env.GITHUB_ACTIONS ? 1 : 0,
  reporter: process.env.GITHUB_ACTIONS ? [["list"], ["./tests/flaky.ts"]] : [["list"]],
  // The full browser draws WebGL as a visitor sees it. The headless shell does not have the same graphics.
  use: { channel: "chromium", launchOptions: { args: MESA }, baseURL: `http://localhost:${PORT}`, viewport: { width: 1280, height: 800 }, ignoreHTTPSErrors: true, trace: "retain-on-failure" },
  // CI deals out the tests of "page" and "undo" to its jobs. A new file is part of "page" without a change here.
  projects: [
    { name: "page", testIgnore: ["undo.spec.ts", ...ADDRESSES] },
    // Two or three pages one after the other, each of which loads the engine.
    { name: "addresses", testMatch: ADDRESSES, timeout: 120_000 },
    // Dozens of steps each, which a machine without a graphics card draws one by one.
    { name: "undo", testMatch: "undo.spec.ts", timeout: 180_000 },
  ],
  webServer: [
    server(`node scripts/serve.mjs --mcp -p ${PORT}`, PORT),
    server(`npx next start -p ${TRIAL_PORT}`, TRIAL_PORT, TRIAL),
    server("node tests/fakes/services.ts", SERVICES_PORT, { PORT: String(SERVICES_PORT) }),
  ],
});
