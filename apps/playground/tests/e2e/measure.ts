/** Where a script puts its parts, from the engine itself. A picture cannot tell a hair of space from none. */
import { readFile } from "node:fs/promises";
import { loadAlchemesh } from "../../../../lib/edge.mjs";
import { Session } from "../../src/engine/session.ts";
import type { Vec3 } from "../../src/engine/types.ts";

let session: Session | null = null;
/** The engine sends a shape once. */
const shapes = new Map<string, Float32Array>();

export async function boxesOf(script: string): Promise<Map<string, { min: Vec3; max: Vec3 }>> {
  session ??= new Session((await loadAlchemesh(await readFile(new URL("../../../../wasm/alchemesh.wasm", import.meta.url)))) as never);
  const scene = session.run(script);
  if (!scene.ok) throw new Error(`${scene.message}\n${script}`);
  for (const { id, positions } of scene.geometries) shapes.set(id, positions);
  return new Map(scene.parts.map(({ name, geometry, matrices }) => {
    const [min, max]: Vec3[] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
    const positions = shapes.get(geometry)!;
    for (const m of matrices) for (let i = 0; i < positions.length; i += 3) for (const k of [0, 1, 2]) {
      const value = m[k] * positions[i] + m[k + 4] * positions[i + 1] + m[k + 8] * positions[i + 2] + m[k + 12];
      min[k] = Math.min(min[k], value);
      max[k] = Math.max(max[k], value);
    }
    return [name, { min, max }];
  }));
}
