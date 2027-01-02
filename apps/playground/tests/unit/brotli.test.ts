import assert from "node:assert/strict";
import { test } from "node:test";
import { brotliHeaders } from "../../scripts/brotli.ts";
import { setModuleHeaders } from "../../scripts/lock-scripts.mjs";

test("the host adapter reserves Brotli and a year of caching for a filesystem hit", () => {
  // Next supplies these rules before it looks for a file. A 404 skips onMatch.
  const beforeMiddleware = brotliHeaders.map(({ source, headers, ...conditions }) => ({
    ...conditions,
    source,
    headers: Object.fromEntries(headers.map(({ key, value }) => [key, value])),
  }));
  const onMatch: typeof beforeMiddleware = [];
  setModuleHeaders({ beforeMiddleware, onMatch });

  for (const source of new Set(beforeMiddleware.map((route) => route.source))) {
    const headers = (rules: typeof beforeMiddleware) => Object.assign({}, ...rules.filter((rule) => rule.source === source).map((rule) => rule.headers));
    const missing = headers(beforeMiddleware);
    assert.equal(missing["Content-Encoding"], undefined);
    assert.equal(missing["Content-Type"], undefined);
    assert.equal(missing["Cache-Control"], "no-store");
    const found = headers([...beforeMiddleware, ...onMatch]);
    assert.equal(found["Content-Encoding"], "br");
    assert.equal(found["Content-Type"], "application/wasm");
    assert.match(found["Cache-Control"], /max-age=31536000/);
    assert.equal(onMatch.find((rule) => rule.source === source)?.has?.[0].key, "accept-encoding");
  }
});
