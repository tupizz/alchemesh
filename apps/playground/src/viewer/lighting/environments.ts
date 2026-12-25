import type { Shading } from "../materials.ts";
import type { Environment } from "./environment.ts";
import { studio } from "./studio.ts";
import { workbench } from "./workbench.ts";

/** Where each way to show a scene puts it. A new environment is a file, and a line here. */
export const ENVIRONMENTS: Record<Shading, Environment> = {
  wire: { ...workbench, contact: 0 },
  solid: workbench,
  material: studio,
};
