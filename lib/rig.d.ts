import type { AlchemeshRigData, AlchemeshRigDiagnostic } from "./index.js";

/** The rig of one run, in the last pose that its joints could have. */
export interface AlchemeshRig {
  /** The names of the parts and copies that move, in the order of `matrices`. */
  readonly nodes: string[];
  /**
   * From the mesh of each node to the scene, 16 numbers for each, column by column, in the space of
   * `nodes[].matrix`: Z is up, and lengths are in the unit of the script. The next pose changes it in
   * place. Read it again after opening another rig.
   */
  readonly matrices: Float32Array;
  /**
   * Give joints other targets: the point that an `aim()` looks at, or the one that a `reach()` brings its
   * tip to. The name is the first argument of either. The ones that `targets` does not name go where the script says.
   * A pose that cannot be moves nothing, and says why.
   */
  pose(targets: Record<string, readonly [number, number, number]>): { ok: boolean; diagnostics: AlchemeshRigDiagnostic[] };
  free(): void;
}

export interface AlchemeshRigModule {
  /** Open the `rig` of a run. */
  open(rig: AlchemeshRigData): AlchemeshRig;
}

/** Load the module. Without `source` it is `wasm/alchemesh-rig.wasm`, beside this file. */
export function loadRig(
  source?: WebAssembly.Module | ArrayBuffer | ArrayBufferView | Response | URL | string | Promise<WebAssembly.Module | ArrayBuffer | Response>,
): Promise<AlchemeshRigModule>;
