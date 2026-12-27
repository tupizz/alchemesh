import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const repository = fileURLToPath(new URL("../..", import.meta.url));

/**
 * The API key of the visitor lives in this page, so the page can only talk to the providers in
 * src/agent/providers.ts and to itself.
 * `scripts/lock-scripts.mjs` adds the rule for scripts, which needs the hashes of the built page.
 */
const policy = [
  "default-src 'none'",
  "connect-src 'self' https://api.anthropic.com https://openrouter.ai",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "media-src 'self'",
  "font-src 'self'",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

const config: NextConfig = {
  // The page uses the engine from this repository, which is outside this folder.
  turbopack: { root: repository },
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
              { key: "Content-Security-Policy", value: policy },
              { key: "Referrer-Policy", value: "no-referrer" },
              { key: "X-Content-Type-Options", value: "nosniff" },
              { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
            ],
          },
        ]
      : [],
};

export default config;
