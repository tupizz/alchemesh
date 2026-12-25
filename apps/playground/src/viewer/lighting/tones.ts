/**
 * How bright light becomes a colour of the screen. It is the neutral curve of Khronos, which keeps the
 * colours of things, with one number changed: what it takes away for the reflections that make every
 * surface paler. That is 0.04 of a room of brightness 1. In the rooms here, a black face in the light
 * reflects 0.02. With more, the sides in the shade go dark, and with less, black goes gray.
 */
import { CustomToneMapping, ShaderChunk } from "three";

const PALE = 0.02;
const EMPTY = "vec3 CustomToneMapping( vec3 color ) { return color; }";

if (!ShaderChunk.tonemapping_pars_fragment.includes(EMPTY)) throw new Error("three.js draws its tones in another way now.");
ShaderChunk.tonemapping_pars_fragment = ShaderChunk.tonemapping_pars_fragment.replace(
  EMPTY,
  /* glsl */ `vec3 CustomToneMapping( vec3 color ) {
    color *= toneMappingExposure;
    const float pale = ${PALE.toFixed(3)};
    float least = min( color.r, min( color.g, color.b ) );
    color -= least < 2.0 * pale ? least - least * least / ( 4.0 * pale ) : pale;
    float peak = max( color.r, max( color.g, color.b ) );
    const float start = 0.8 - pale;
    if ( peak < start ) return color;
    float room = 1.0 - start;
    float newPeak = 1.0 - room * room / ( peak + room - start );
    return mix( vec3( newPeak ), color * newPeak / peak, 1.0 / ( 0.15 * ( peak - newPeak ) + 1.0 ) );
  }`,
);

export const softTones = CustomToneMapping;
