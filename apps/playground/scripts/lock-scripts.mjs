/**
 * Runs after `next build`. Next.js puts inline scripts in the page, and a static page cannot carry
 * a nonce. This lists the hash of each one in a policy inside the page, so no other inline script
 * can run. The browser enforces it together with the header from next.config.ts.
 */
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const page = new URL("../.next/server/app/index.html", import.meta.url);
const html = await readFile(page, "utf8");
const inline = [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(([, code]) => code);
if (!inline.length || !html.includes("<head>")) throw new Error("The built page has no inline scripts or no <head>. Check how Next.js writes it now.");
const hashes = inline.map((code) => `'sha256-${createHash("sha256").update(code).digest("base64")}'`);
const policy = `script-src 'self' 'wasm-unsafe-eval' ${[...new Set(hashes)].join(" ")}`;
await writeFile(page, html.replace("<head>", `<head><meta http-equiv="Content-Security-Policy" content="${policy}"/>`));
console.log(`Allowed ${hashes.length} inline scripts in the page and no others.`);
