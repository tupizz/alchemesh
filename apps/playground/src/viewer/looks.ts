/** How a video shows the scene. Another look is one entry here, and its name in `studio/VideoPanel.tsx`. */
import type { Environment } from "./lighting/environment.ts";
import { ENVIRONMENTS } from "./lighting/environments.ts";
import { studio } from "./lighting/studio.ts";
import type { Shading, Surface } from "./materials.ts";

export interface Look {
  /** `wire` has only the edges. */
  surface: Surface | "wire";
  environment: Environment;
}

/** The lines of the floor are there to work on. One object for each, because the viewer keeps what it painted for it. */
const bare = (shading: Shading): Environment => (ENVIRONMENTS[shading].hasGrid ? { ...ENVIRONMENTS[shading], hasGrid: false } : ENVIRONMENTS[shading]);
const SHOWN: Record<Shading, Look> = {
  wire: { surface: "wire", environment: bare("wire") },
  solid: { surface: "solid", environment: bare("solid") },
  material: { surface: "material", environment: bare("material") },
};
const CLAY: Look = { surface: "clay", environment: studio };

export const LOOKS = {
  /** As the person sees it */
  shown: (shading: Shading): Look => SHOWN[shading],
  /** One gray for everything, also for glass */
  clay: (): Look => CLAY,
};

export type LookId = keyof typeof LOOKS;
