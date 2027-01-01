/** The deployment query and the hash both belong to the original URL, including in an old tab. */
async function compile(original: URL, entry: string, signal: AbortSignal): Promise<WebAssembly.Module> {
  const url = String(original);
  const copy = url.replace("/_next/static/", "/_next/static/br/");
  if (process.env.NODE_ENV === "production" && copy !== url) {
    try {
      const module = await download(copy, true, signal);
      if (WebAssembly.Module.exports(module).some(({ name }) => name === entry)) return module;
    } catch {
      // A missing copy can even be a plain 404 labelled as Brotli. Try the ordinary file at once.
    }
  }
  signal.throwIfAborted();
  return download(url, false, signal);
}

async function download(url: string, isCopy: boolean, signal: AbortSignal): Promise<WebAssembly.Module> {
  const response = await fetch(url, { signal });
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
  let flight: AbortController | null = null;
  const load = () => {
    if (pending) return pending;
    const mine = (flight = new AbortController());
    const made = compile(url(), entry, mine.signal);
    pending = made;
    const ends = () => {
      if (flight === mine) flight = null;
    };
    made.then(ends, () => {
      if (pending === made) pending = undefined;
      ends();
    });
    return made;
  };
  /** Whoever waited gave up. A download that hangs must not hold the next one. */
  const giveUp = () => {
    if (!flight) return;
    flight.abort();
    flight = null;
    pending = undefined;
  };
  return { load, giveUp };
}

export const { load: engineModule } = shared(() => new URL("../../../../wasm/alchemesh.wasm", import.meta.url), "alchemesh_session_new");
export const { load: personModule, giveUp: giveUpPerson } = shared(() => new URL("../../../../wasm/alchemesh-person.wasm", import.meta.url), "person_open");
