/**
 * The two addresses of the site on this computer, with nothing from the internet. A browser that uses
 * this proxy gets the page of the tests for each of the names below.
 */
import { execFileSync, execSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { createServer, request, type IncomingMessage, type ServerResponse } from "node:http";
import { createServer as createSecure } from "node:https";
import { type AddressInfo, connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, type BrowserContext, chromium, firefox, webkit } from "@playwright/test";

export type BrowserName = "chromium" | "firefox" | "webkit";

const REAL = "alchemesh.dev";
/** A site that has nothing to do with this one. */
export const OTHER = "https://other.example";

export interface Addresses {
  /** A person who was never here. */
  newContext: (viewport: { width: number; height: number }) => Promise<BrowserContext>;
  home: string;
  editor: string;
  /** Paths of the first address that nobody answers. */
  silent: Set<string>;
  close: () => Promise<void>;
}

/**
 * Chromium gets the real names. WebKit and Firefox know that all of `.dev` needs a certificate that somebody
 * vouches for, so for them the name in the files is another one.
 */
export async function openAt(name: BrowserName, page: string): Promise<Addresses> {
  const domain = name === "chromium" ? REAL : "alchemesh.test";
  const port = Number(new URL(page).port);
  const pair = certificate(domain);
  const silent = new Set<string>();
  const answer = (from: IncomingMessage, to: ServerResponse) => {
    if (from.headers.host === "other.example") return void to.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>Other</title>");
    if (from.headers.host === domain && silent.has(from.url!)) return;
    const headers = { ...from.headers, host: from.headers.host!.replace(domain, REAL), "accept-encoding": "identity" };
    from.pipe(request({ port, method: from.method, path: from.url, headers }, (got) => void pass(got, to, domain)).on("error", () => to.destroy()));
  };
  const site = createSecure(pair, answer);
  // Rooms need a WebSocket, which goes through as it is.
  site.on("upgrade", (from, socket, head) => {
    const lines = Object.entries({ ...from.headers, host: from.headers.host!.replace(domain, REAL), origin: from.headers.origin?.replace(domain, REAL) });
    const on = connect(port, "localhost", () => {
      on.write(`GET ${from.url} HTTP/1.1\r\n${lines.map(([key, value]) => `${key}: ${value}`).join("\r\n")}\r\n\r\n`);
      on.write(head);
      on.pipe(socket).pipe(on);
    });
    for (const end of [on, socket]) end.on("error", () => (on.destroy(), socket.destroy()));
  });
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));

  const proxy = createServer((_, response) => void response.writeHead(502).end());
  proxy.on("connect", (_, socket) => {
    const on = connect((site.address() as AddressInfo).port, "127.0.0.1", () => {
      socket.write("HTTP/1.1 200 OK\r\n\r\n");
      on.pipe(socket).pipe(on);
    });
    for (const end of [on, socket]) end.on("error", () => (on.destroy(), socket.destroy()));
  });
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));

  const server = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
  const browser = name === "webkit" ? null : await launch(name, server);
  const folders: string[] = [];
  return {
    newContext: async (viewport) => {
      if (browser) return browser.newContext({ ignoreHTTPSErrors: true, viewport });
      // WebKit keeps no files in a profile that is only in the memory.
      folders.push(mkdtempSync(join(tmpdir(), "alchemesh-webkit-")));
      return webkit.launchPersistentContext(folders.at(-1)!, { ...OWN, proxy: { server }, ignoreHTTPSErrors: true, viewport });
    },
    home: `https://${domain}`,
    editor: `https://editor.${domain}`,
    silent,
    close: async () => {
      await browser?.close();
      for (const folder of folders) rmSync(folder, { recursive: true, force: true });
      proxy.close();
      site.close();
      site.closeAllConnections();
    },
  };
}

async function pass(got: IncomingMessage, to: ServerResponse, domain: string): Promise<void> {
  const rename = (text: string) => text.replaceAll(REAL, domain);
  const headers = Object.fromEntries(Object.entries(got.headers).map(([key, value]) => [key, typeof value === "string" ? rename(value) : value]));
  if (domain === REAL || !/html|javascript|x-component/.test(got.headers["content-type"] ?? "")) return void got.pipe(to.writeHead(got.statusCode!, headers));
  const chunks: Buffer[] = [];
  for await (const chunk of got) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString();
  delete headers["content-length"];
  delete headers["transfer-encoding"];
  // A script with another name in it has another hash.
  const hash = (code: string) => `'sha256-${createHash("sha256").update(code).digest("base64")}'`;
  const hashes = [...text.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(([, code]) => [hash(code), hash(rename(code))]);
  const locked = hashes.reduce((text, [before, after]) => text.replace(before, () => after), rename(text));
  const policy = headers["content-security-policy"] as string | undefined;
  if (policy) headers["content-security-policy"] = hashes.reduce((text, [before, after]) => text.replace(before, () => after), policy);
  to.writeHead(got.statusCode!, headers).end(locked);
}

/** The settings of the other tests are for Chromium. WebKit on Linux does not start with an argument that it does not know. */
const OWN = { channel: undefined, args: [] };

const PARTITION = "ThirdPartyStoragePartitioning";

/**
 * As people have it: what one site keeps cannot be read inside another one. Playwright turns that off in
 * Chromium and in Firefox, and then every test of a frame would pass. Without a screen Firefox
 * does not draw the scene on Linux, so there it needs `xvfb-run`.
 */
async function launch(name: Exclude<BrowserName, "webkit">, server: string): Promise<Browser> {
  const proxy = { server };
  if (name === "firefox") return firefox.launch({ proxy, ...OWN, headless: process.env.MOUSE !== "real" || process.env.TEST_PARALLEL_INDEX !== "0", firefoxUserPrefs: { "network.cookie.cookieBehavior": 5, "privacy.partition.always_partition_third_party_non_cookie_storage": true } });
  const first = await chromium.launch({ channel: "chromium" });
  const running = execSync("ps -axww -o command", { encoding: "utf8", maxBuffer: 2 ** 26 });
  await first.close();
  const off = running.split("\n").flatMap((line) => line.split(/ (?=--)/)).find((part) => part.startsWith("--disable-features=") && part.includes(PARTITION))?.trim();
  if (!off) throw new Error("Playwright starts Chromium in another way now. Look for how it turns off the partition of storage.");
  return chromium.launch({ channel: "chromium", proxy, ignoreDefaultArgs: [off], args: [off.replace(new RegExp(`,?${PARTITION}`), "")] });
}

function certificate(domain: string): { key: Buffer; cert: Buffer } {
  const folder = mkdtempSync(join(tmpdir(), "alchemesh-addresses-"));
  const [key, cert] = [join(folder, "key.pem"), join(folder, "cert.pem")];
  try {
    const names = [domain, `www.${domain}`, `editor.${domain}`, "other.example"].map((name) => `DNS:${name}`).join(",");
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", `/CN=${domain}`, "-addext", `subjectAltName=${names}`, "-addext", "extendedKeyUsage=serverAuth", "-keyout", key, "-out", cert], { stdio: "pipe" });
    return { key: readFileSync(key), cert: readFileSync(cert) };
  } finally {
    rmSync(folder, { recursive: true });
  }
}
