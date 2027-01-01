import { readdir, readFile, writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { brotliHeaders } from "../../scripts/brotli.ts";
import adapter from "../../scripts/lock-scripts.mjs";

for (const name of ["alchemesh", "alchemesh-person"]) {
  test(`on the local server the Brotli copy of ${name} streams as the same module and keeps the original available`, async ({ baseURL }) => {
    const original = await readFile(new URL(`../../../../wasm/${name}.wasm`, import.meta.url));
    const root = new URL("../../.next/static/", import.meta.url);
    const folder = (await readdir(root)).includes("immutable") ? "immutable/media" : "media";
    const files = await readdir(new URL(folder, root));
    const file = files.find((file) => file.startsWith(`${name}.`) && file.endsWith(".wasm"));
    expect(file).toBeDefined();
    const url = `${baseURL}/_next/static/br/${folder}/${file}`;
    const response = await fetch(url, { headers: { "Accept-Encoding": "gzip, deflate, br, zstd" } });
    expect(response.redirected).toBe(false);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-encoding")).toBe("br");
    expect(response.headers.get("content-type")).toBe("application/wasm");
    expect(response.headers.get("cache-control")).toContain("max-age=31536000");
    expect(response.headers.get("cache-control")).toContain("immutable");
    expect(response.headers.get("cache-control")).toContain("no-transform");
    expect(response.headers.get("vary")).toMatch(/accept-encoding/i);
    await WebAssembly.compileStreaming(response.clone());
    expect(Buffer.from(await response.arrayBuffer()).equals(original)).toBe(true);

    for (const encoding of ["identity", "gzip, br;q=0"]) {
      const plain = await fetch(url, { headers: { "Accept-Encoding": encoding } });
      expect(plain.redirected).toBe(false);
      expect(plain.status).toBe(200);
      expect(plain.headers.get("content-encoding")).not.toBe("br");
      expect(plain.headers.get("vary")).toMatch(/accept-encoding/i);
      expect(Buffer.from(await plain.arrayBuffer()).equals(original)).toBe(true);
    }
  });
}

test("the host adapter reserves Brotli and a year of caching for a filesystem hit", async ({}, testInfo) => {
  // Next supplies these rules before it looks for a file. A 404 skips onMatch.
  const beforeMiddleware = brotliHeaders.map(({ source, headers, ...conditions }) => ({
    ...conditions,
    source,
    headers: Object.fromEntries(headers.map(({ key, value }) => [key, value])),
  }));
  const onMatch: typeof beforeMiddleware = [];
  const filePath = testInfo.outputPath("page.html");
  await writeFile(filePath, "<html><head></head></html>");
  await adapter.onBuildComplete({ outputs: { prerenders: [], staticFiles: [{ filePath }] }, routing: { beforeMiddleware, onMatch } });

  for (const source of new Set(beforeMiddleware.map((route) => route.source))) {
    const headers = (rules: typeof beforeMiddleware) => Object.assign({}, ...rules.filter((rule) => rule.source === source).map((rule) => rule.headers));
    const missing = headers(beforeMiddleware);
    expect(missing["Content-Encoding"]).toBeUndefined();
    expect(missing["Content-Type"]).toBeUndefined();
    expect(missing["Cache-Control"]).toBe("no-store");
    const found = headers([...beforeMiddleware, ...onMatch]);
    expect(found["Content-Encoding"]).toBe("br");
    expect(found["Content-Type"]).toBe("application/wasm");
    expect(found["Cache-Control"]).toContain("max-age=31536000");
    expect(onMatch.find((rule) => rule.source === source)?.has?.[0].key).toBe("accept-encoding");
  }
});
