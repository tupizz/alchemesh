import { NoToneMapping } from "three";
import type { Environment } from "./environment.ts";

/** To model in. The surfaces bring their own light, so that a shape reads the same from every side. */
export const workbench: Environment = {
  background: ["#3b3b3b", "#3b3b3b"],
  tone: NoToneMapping,
  hasGrid: true,
  contact: 0.62,
  sun: null,
  around: null,
};
