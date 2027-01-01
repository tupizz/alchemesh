/**
 * Next.js puts inline scripts in the page, and a static page cannot carry a nonce. This lists the
 * hash of each one in a policy inside the page, so no other inline script can run. The browser
 * enforces it together with the header from next.config.ts.
 *
 * It also puts the scripts whose id starts with `first-` before every file. Next.js writes them after
 * the styles, and a browser runs no script while the styles before it are on their way.
 *
 * It is a Next.js build adapter because Vercel's own adapter moves the pages before the build
 * command ends. That one, when there is one, runs after this.
 */
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const next = await hostAdapter(process.env.NEXT_ADAPTER_PATH);

export default {
  ...next,
  name: "lock-scripts",
  async onBuildComplete(build) {
    const files = [...build.outputs.prerenders.map(({ fallback }) => fallback?.filePath), ...build.outputs.staticFiles.map(({ filePath }) => filePath)];
    const pages = [...new Set(files.filter((file) => file?.endsWith(".html")))];
    if (!pages.length) throw new Error("The build has no HTML page to lock.");
    for (const page of pages) await lock(page);
    console.log(`Locked the inline scripts of ${pages.length} pages.`);
    setModuleHeaders(build.routing);
    await next.onBuildComplete?.(build);
  },
};

export function setModuleHeaders({ beforeMiddleware, onMatch }) {
  // Next applies custom headers before it knows whether a file exists. On the host a miss
  // must stay a plain 404. Only a filesystem hit can carry Brotli and the year of caching.
  for (const route of beforeMiddleware) {
    if (!route.source?.startsWith("/_next/static/br/") || route.headers?.["Content-Encoding"] !== "br") continue;
    onMatch.push({ ...route });
    route.headers = { "Cache-Control": "no-store" };
  }
}

async function lock(page) {
  const html = await readFile(page, "utf8");
  if (!html.includes("<head>")) throw new Error(`${page} has no <head>.`);
  const inline = [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(([, code]) => code);
  const hashes = inline.map((code) => `'sha256-${createHash("sha256").update(code).digest("base64")}'`);
  const policy = ["script-src 'self' 'wasm-unsafe-eval'", ...new Set(hashes)].join(" ");
  const first = html.match(/<script id="first-[^>]*>[\s\S]*?<\/script>/g) ?? [];
  const head = `<head><meta http-equiv="Content-Security-Policy" content="${policy}"/>${first.join("")}`;
  await writeFile(page, first.reduce((html, script) => html.replace(script, ""), html).replace("<head>", () => head));
}

async function hostAdapter(path) {
  if (!path) return {};
  const module = await import(pathToFileURL(createRequire(import.meta.url).resolve(path)).href);
  return module.default?.default ?? module.default ?? module;
}
