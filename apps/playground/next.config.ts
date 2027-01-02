import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";
import { brotliFallbacks, brotliHeaders, compressModules } from "./scripts/brotli.ts";
import { EDITOR, HANDOVER, HOME, redirects, rewrites, unlisted } from "./src/addresses.ts";

const repository = fileURLToPath(new URL("../..", import.meta.url));

/** The commit that this page is built from. The copy that a service builds may have no Git. */
function commit(): string {
  try {
    return process.env.VERCEL_GIT_COMMIT_SHA || execFileSync("git", ["rev-parse", "HEAD"], { cwd: repository, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "unknown";
  }
}

/**
 * The API key of the visitor lives in this page, so the page can only talk to the providers in
 * src/agent/providers.ts and to itself.
 * `scripts/lock-scripts.mjs` adds the rule for scripts, which needs the hashes of the built page.
 */
const policyFor = (around: string) => [
  "default-src 'none'",
  "connect-src 'self' https://api.anthropic.com https://openrouter.ai",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "media-src 'self'",
  "font-src 'self'",
  // The page that gives the editor what this browser has at the first address.
  `frame-src ${HOME}${HANDOVER}`,
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  `frame-ancestors ${around}`,
].join("; ");

const config: NextConfig = {
  // For the file of a conversation. The page and the engine come from one commit.
  env: { PAGE_VERSION: commit(), ENGINE_VERSION: JSON.parse(readFileSync(`${repository}/package.json`, "utf8")).version },
  // The page uses the engine from this repository, which is outside this folder.
  turbopack: { root: repository },
  compiler: { runAfterProductionCompile: compressModules },
  outputFileTracingRoot: repository,
  outputFileTracingIncludes: { "/api/trial/v1/messages": ["../../wasm/alchemesh.wasm"] },
  adapterPath: fileURLToPath(new URL("scripts/lock-scripts.mjs", import.meta.url)),
  poweredByHeader: false,
  headers: async () =>
    process.env.NODE_ENV === "production"
      ? [
          {
            source: "/:path*",
            headers: [
              { key: "Content-Security-Policy", value: policyFor("'none'") },
              { key: "Referrer-Policy", value: "no-referrer" },
              { key: "X-Content-Type-Options", value: "nosniff" },
              { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
            ],
          },
          // The later rule counts. Only the editor can have this page in a frame.
          { source: HANDOVER, headers: [{ key: "Content-Security-Policy", value: policyFor(EDITOR) }] },
          unlisted,
          ...brotliHeaders,
        ]
      : [],
  redirects: async () => redirects,
  // Before the files, because `/` is one.
  rewrites: async () => ({
    beforeFiles: process.env.NODE_ENV === "production" ? [...rewrites, ...brotliFallbacks] : rewrites,
    afterFiles: [],
    fallback: [],
  }),
};

export default config;
