/**
 * alchemesh/workerd — Zero-boilerplate Cloudflare Workers entrypoint.
 *
 * Selected automatically via the `workerd` export condition in package.json.
 * Statically imports `../wasm/alchemesh.wasm` (matching Wrangler's default `.wasm`
 * CompiledWasm bundling rule) so `evalPipe`, `exportMesh`, `renderPng`,
 * `drawSvg`, `getSpec`, and `loadAlchemesh()` work with zero setup.
 */

import alchemeshWasm from "../wasm/alchemesh.wasm";
import { _setDefaultWasmModule } from "./edge.mjs";

_setDefaultWasmModule(alchemeshWasm);

export {
  AlchemeshEngine,
  AlchemeshSession,
  loadAlchemesh,
  evalPipe,
  exportMesh,
  renderPng,
  drawSvg,
  getSpec,
  getSpecTopic,
} from "./edge.mjs";
