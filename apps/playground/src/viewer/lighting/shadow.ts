import { ShaderChunk } from "three";

const SAMPLES = 24;
/** One out of three comes first. Where these agree there is no edge near, and they are enough. */
const STEP = 3;
const FIRST = SAMPLES / STEP;

/**
 * How three.js reads the map of a shadow, with more samples. It takes 5 and turns them another way in
 * each pixel, which leaves grain along every soft edge. `spread` is what a surface does to `radius` first.
 */
export function smoothShadow(spread = ""): string {
  const chunk = ShaderChunk.shadowmap_pars_fragment;
  const five = /shadow = \(\s*(?:texture\( shadowMap, vec3\( shadowCoord\.xy \+ vogelDiskSample\( \d, 5, phi \) \* radius, shadowCoord\.z \) \)[\s+]*){5}\) \* 0\.2;/;
  if (!five.test(chunk)) throw new Error("three.js draws its shadows in another way now.");
  const add = `shadow += texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( i, ${SAMPLES}, phi ) * radius, shadowCoord.z ) );`;
  return chunk.replace(
    five,
    () => /* glsl */ `${spread}
      shadow = 0.0;
      for ( int i = 0; i < ${SAMPLES}; i += ${STEP} ) ${add}
      if ( shadow == 0.0 || shadow == ${FIRST}.0 ) {
        shadow /= ${FIRST}.0;
      } else {
        for ( int i = 0; i < ${SAMPLES}; i ++ ) if ( i % ${STEP} != 0 ) ${add}
        shadow /= ${SAMPLES}.0;
      }`,
  );
}
