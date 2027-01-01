/** The deployment query and the hash both belong to the original URL, including in an old tab. */
async function compile(original: URL, entry: string): Promise<WebAssembly.Module> {
  const url = String(original);
  const copy = url.replace("/_next/static/", "/_next/static/br/");
  if (process.env.NODE_ENV === "production" && copy !== url) {
    try {
      const module = await download(copy, true);
      if (WebAssembly.Module.exports(module).some(({ name }) => name === entry)) return module;
    } catch {
      // A missing copy can even be a plain 404 labelled as Brotli. Try the ordinary file at once.
    }
  }
  return download(url, false);
}

async function download(url: string, isCopy: boolean): Promise<WebAssembly.Module> {
  const response = await fetch(url);
  const wasm = response.headers.get("Content-Type")?.toLowerCase() === "application/wasm";
  if (response.status !== 200 || (isCopy && !wasm)) {
    void response.body?.cancel().catch(() => {});
    throw new Error(`Could not load ${url} (${response.status})`);
  }
  // A host without the headers can still serve the original as an ordinary binary file.
  if (wasm && WebAssembly.compileStreaming) return WebAssembly.compileStreaming(response);
  return WebAssembly.compile(await response.arrayBuffer());
}

/** Share code, including a download still in flight. A failed download can start again.
 * Instantiation and its memory belong to each worker, so an allocation retry needs no network. */
function shared(url: () => URL, entry: string) {
  let pending: Promise<WebAssembly.Module> | undefined;
  return () => {
    pending ??= compile(url(), entry).catch((error) => {
      pending = undefined;
      throw error;
    });
    return pending;
  };
}

export const engineModule = shared(() => new URL("../../../../wasm/alchemesh.wasm", import.meta.url), "alchemesh_session_new");
export const personModule = shared(() => new URL("../../../../wasm/alchemesh-person.wasm", import.meta.url), "person_open");
