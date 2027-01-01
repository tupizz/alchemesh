import { readdir, readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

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
