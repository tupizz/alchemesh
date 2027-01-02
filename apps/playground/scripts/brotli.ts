import { globSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants } from "node:zlib";

const modules = ["alchemesh", "alchemesh-person"];
// The Vercel adapter enables immutable assets. Keep the name that Next gives the module in either build.
const folders = ["media", "immutable/media"];
const compress = promisify(brotliCompress);

/** Run once after Turbopack, before the host takes the list of static files. */
export async function compressModules({ distDir }: { distDir: string }) {
  const root = join(distDir, "static");
  for (const name of modules) {
    const files = globSync(folders.map((folder) => `${folder}/${name}.*.wasm`), { cwd: root });
    if (files.length !== 1) throw new Error(`Expected one ${name} module in the page build, found ${files.length}.`);
    const [file] = files;
    const bytes = await readFile(join(root, file));
    const compressed = await compress(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } });
    const output = join(root, "br", file);
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, compressed);
    console.log(`/_next/static/br/${file}  ${bytes.length} -> ${compressed.length} bytes`);
  }
}

// Match the bare br token browsers send. A host can normalize Accept-Encoding before this rule runs.
const acceptsBrotli = [{ type: "header" as const, key: "accept-encoding", value: "^(?:.*,)?\\s*[bB][rR]\\s*(?:,.*)?$" }];
const copies = folders.map((folder) => ({
  source: `/_next/static/br/${folder}/:file((?:${modules.join("|")})\\.[\\w-]+\\.wasm)`,
  destination: `/_next/static/${folder}/:file`,
}));

export const brotliHeaders = copies.flatMap(({ source }) => [
  { source, headers: [{ key: "Vary", value: "Accept-Encoding" }] },
  {
    source,
    has: acceptsBrotli,
    headers: [
      { key: "Content-Type", value: "application/wasm" },
      { key: "Content-Encoding", value: "br" },
      { key: "Cache-Control", value: "public, max-age=31536000, immutable, no-transform" },
    ],
  },
]);

export const brotliFallbacks = copies.map((copy) => ({ ...copy, missing: acceptsBrotli }));
