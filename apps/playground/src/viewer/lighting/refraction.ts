/**
 * Glass bends what is behind it. The light goes in where the camera sees the glass, out through its back, and on
 * until it meets something. The backs of the glass are drawn once more to know where it goes out and how that
 * place leans (https://doi.org/10.1145/1073204.1073310), and what it meets is looked for in the depths of the scene.
 */
import {
  BackSide,
  type Box3,
  Color,
  DepthTexture,
  FloatType,
  HalfFloatType,
  type Material,
  Matrix4,
  Mesh,
  MeshNormalMaterial,
  type MeshPhysicalMaterial,
  NoBlending,
  type OrthographicCamera,
  type PerspectiveCamera,
  type Scene,
  ShaderChunk,
  type Texture,
  Vector3,
  type WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import { frameOf } from "./occlusion.ts";

/** How far the light goes when it meets nothing, as a part of the size of the scene. */
const REACH = 2;

/** What the materials read. Only one picture is drawn at a time. */
const shared = {
  uBacks: { value: null as Texture | null },
  uBackDepth: { value: null as Texture | null },
  uSceneDepth: { value: null as Texture | null },
  uUnproject: { value: new Matrix4() },
  /** From the view of the camera to the box of the scene, which is from 0 to 1 there. */
  uIntoBox: { value: new Matrix4() },
  uReach: { value: 0 },
  uFar: { value: null as Texture | null },
  uFarColor: { value: new Color() },
  uIsPlain: { value: false },
};

const BENT = /* glsl */ `
  uniform sampler2D uBacks, uBackDepth, uSceneDepth;
  uniform mat4 uUnproject, uIntoBox;
  uniform float uReach;
  uniform sampler2D uFar;
  uniform vec3 uFarColor;
  uniform bool uIsPlain;
  vec3 glassNormal;

  const int STEPS = 48;
  /** What touches the glass, as a part of the distance, and how many points inside its edge a thing has its own colour. */
  const float NEAR = 0.005, INNER = 6.0;

  /** Where light comes from. */
  struct Seen {
    vec2 at;
    /** Where the camera sees the glass. */
    vec2 from;
    /** How much of it comes from behind everything. */
    float far;
    /** What the things that it met give, and how much of the light that is. */
    vec4 near;
    /** It turned around inside the glass and left at a side that no drawing has. */
    bool isLost;
    /** Where it left the glass, how the glass leans there, and where it went. */
    vec3 leaves, lean, outside;
    /** How steep it got out, where zero is so flat that it stays inside, and how long it went on. */
    float steep, way;
  };

  vec3 placeOf( vec2 at, float depth ) {
    vec4 place = uUnproject * vec4( vec3( at, depth ) * 2.0 - 1.0, 1.0 );
    return place.xyz / place.w;
  }
  /** On the screen, and the depth there. Light goes straight in this too. */
  vec3 spotOf( vec3 place ) {
    vec4 at = projectionMatrix * vec4( place, 1.0 );
    return at.xyz / at.w * 0.5 + 0.5;
  }
  float zOf( float depth ) {
    float z = depth * 2.0 - 1.0;
    return isOrthographic ? ( z - projectionMatrix[ 3 ].z ) / projectionMatrix[ 2 ].z : - projectionMatrix[ 3 ].z / ( z + projectionMatrix[ 2 ].z );
  }
  /** One is nothing. */
  float depthAt( vec2 at ) { return texture2D( uSceneDepth, at ).r; }
  bool isThere( float depth, float z, float near ) { return depth < 1.0 && abs( zOf( depth ) - z ) < near; }
  /** What the screen shows there hides it. */
  bool isHidden( vec3 spot ) {
    float depth = depthAt( spot.xy );
    return depth < 1.0 && spot.z > depth;
  }
  /** How much of the four points around has something that is not much deeper than the spot, and how far behind that the spot is. */
  vec2 around( vec3 spot, float near ) {
    vec2 at = spot.xy * vec2( textureSize( uSceneDepth, 0 ) ) - 0.5;
    ivec2 corner = ivec2( floor( at ) ), last = textureSize( uSceneDepth, 0 ) - 1;
    vec2 part = fract( at ), sum = vec2( 1e-5, 0.0 );
    float z = zOf( spot.z );
    for ( int i = 0; i < 4; i ++ ) {
      ivec2 beside = ivec2( i & 1, i >> 1 );
      float depth = texelFetch( uSceneDepth, clamp( corner + beside, ivec2( 0 ), last ), 0 ).r;
      float gap = zOf( depth ) - z;
      vec2 close = mix( 1.0 - part, part, vec2( beside ) );
      if ( depth < 1.0 && gap > - near ) sum += vec2( 1.0, gap ) * close.x * close.y;
    }
    return vec2( sum.x, sum.y / sum.x );
  }

  /** How much deeper it is one point away. A floor that is seen from low above it is much deeper there. The lesser of both sides, because an edge is not steep. */
  float steepAt( vec2 at, float z ) {
    vec2 point = 1.0 / vec2( textureSize( uSceneDepth, 0 ) );
    vec4 beside = vec4( depthAt( at - vec2( point.x, 0.0 ) ), depthAt( at + vec2( point.x, 0.0 ) ), depthAt( at - vec2( 0.0, point.y ) ), depthAt( at + vec2( 0.0, point.y ) ) );
    vec4 deeper = abs( vec4( zOf( beside.x ), zOf( beside.y ), zOf( beside.z ), zOf( beside.w ) ) - z );
    return min( deeper.x, deeper.y ) + min( deeper.z, deeper.w );
  }

  /** The back of the glass here: how it leans, and its depth. */
  vec4 backAt( vec2 at ) {
    ivec2 there = ivec2( clamp( at, 0.0, 0.99999 ) * vec2( textureSize( uBackDepth, 0 ) ) );
    float depth = texelFetch( uBackDepth, there, 0 ).r;
    return depth < 1.0 ? vec4( texelFetch( uBacks, there, 0 ).xyz * 2.0 - 1.0, depth ) : vec4( 0.0, 0.0, 0.0, 1.0 );
  }
  /** The same between four points, and only the ones that have glass, so an edge stays sharp. */
  vec4 smoothBackAt( vec2 at ) {
    vec2 spot = at * vec2( textureSize( uBackDepth, 0 ) ) - 0.5;
    ivec2 corner = ivec2( floor( spot ) );
    vec2 part = fract( spot );
    ivec2 last = textureSize( uBackDepth, 0 ) - 1;
    vec4 sum = vec4( 0.0 );
    float total = 0.0;
    for ( int i = 0; i < 4; i ++ ) {
      ivec2 beside = ivec2( i & 1, i >> 1 );
      ivec2 there = clamp( corner + beside, ivec2( 0 ), last );
      float depth = texelFetch( uBackDepth, there, 0 ).r;
      if ( depth >= 1.0 ) continue;
      vec2 near = mix( 1.0 - part, part, vec2( beside ) );
      float share = near.x * near.y + 1e-5;
      sum += vec4( texelFetch( uBacks, there, 0 ).xyz * 2.0 - 1.0, depth ) * share;
      total += share;
    }
    return total > 0.0 ? sum / total : vec4( 0.0, 0.0, 0.0, 1.0 );
  }

  /** How long light goes on in the box of the scene. Out of it there is nothing to meet. */
  vec2 insideBox( vec3 place, vec3 way ) {
    vec3 start = ( uIntoBox * vec4( place, 1.0 ) ).xyz;
    vec3 along = mat3( uIntoBox ) * way;
    along += vec3( equal( along, vec3( 0.0 ) ) ) * 1e-9;
    vec3 one = - start / along, other = ( 1.0 - start ) / along;
    vec3 first = min( one, other ), last = max( one, other );
    return vec2( max( max( first.x, first.y ), max( first.z, 0.0 ) ), min( last.x, min( last.y, last.z ) ) );
  }

  /** The light met something here, for a part of it. What it met before takes its part first. */
  void meet( inout Seen seen, vec3 spot, float part, float blur ) {
    part *= 1.0 - seen.near.a;
    if ( part <= 0.0 ) return;
    seen.near += vec4( textureLod( transmissionSamplerMap, spot.xy, blur ).rgb, 1.0 ) * part;
    seen.way = mix( seen.way, distance( placeOf( spot.xy, spot.z ), seen.leaves ), part / seen.near.a );
  }

  /** How much of a thing counts. What stands before the glass is not behind it. Nothing is drawn past the edge of the picture, so what is bent fades near it, or it would jump there. */
  float counts( vec3 spot, float gap, float glass, float grain, float bend ) {
    vec2 inner = min( spot.xy, 1.0 - spot.xy );
    return smoothstep( 0.0, grain * NEAR, glass - zOf( spot.z ) - gap ) * ( 1.0 - bend * ( 1.0 - smoothstep( 0.0, 0.04, min( inner.x, inner.y ) ) ) );
  }

  /**
   * Looks for what the light meets from one spot to another. The screen knows only the front of each thing. Light that
   * goes by behind one is taken for a part, less and less the farther behind it stays, because nobody knows how thick it is.
   */
  void search( vec3 from, vec3 to, float glass, float blur, inout Seen seen ) {
    // How far it is to here says how small a thing can be and still be seen.
    float bulk = uReach * 0.1, grain = isOrthographic ? bulk : - glass;
    vec3 way = to - from;
    // Past the edge of the picture nothing is known.
    vec2 edge = ( step( 0.0, way.xy ) - from.xy ) / ( way.xy + vec2( equal( way.xy, vec2( 0.0 ) ) ) * 1e-9 );
    float end = clamp( min( edge.x, edge.y ), 0.0, 1.0 );
    float points = length( way.xy * vec2( textureSize( uSceneDepth, 0 ) ) );
    int steps = int( clamp( ceil( points * end / 3.0 ), 8.0, float( STEPS ) ) );
    float depth = depthAt( from.xy );
    // A cup stands on the table, and water fills it up to the glass.
    if ( isThere( depth, zOf( from.z ), grain * NEAR ) ) {
      meet( seen, from, 1.0, blur );
      return;
    }
    // Some points on, where a round thing is not as steep as at its edge.
    vec3 inner = way * min( INNER / max( points, 1e-6 ), 0.2 * end );
    bool wasIn = depth < 1.0 && from.z > depth;
    float stride = end / float( steps ), plane = - 1.0;
    for ( int i = 1; i <= steps; i ++ ) {
      vec3 spot = from + way * stride * float( i );
      depth = depthAt( spot.xy );
      bool isIn = depth < 1.0 && spot.z > depth;
      if ( depth < 1.0 ) plane = depth;
      if ( isIn != wasIn ) {
        vec2 ends = vec2( i - 1, i ) * stride;
        for ( int k = 0; k < 5; k ++ ) {
          float middle = ( ends.x + ends.y ) * 0.5;
          ends = isHidden( from + way * middle ) == isIn ? vec2( ends.x, middle ) : vec2( middle, ends.y );
        }
        vec3 on = from + way * ( isIn ? ends.y : ends.x );
        // The light goes through the front of a thing here, or gets behind it at its side.
        float front = depthAt( on.xy ), at = ( front - from.z ) / way.z, side = 0.0;
        if ( at >= ends.x - 1e-4 && at <= ends.y + 1e-4 ) on = from + way * at;
        else side = smoothstep( 0.0, bulk * 0.2, zOf( front ) - zOf( on.z ) );
        // The more it is the side, the farther in it looks: the edge of a round thing is too steep to say much, and its colour is mixed with what is beside it.
        side = max( side, 1.0 - smoothstep( 0.8, 1.0, around( on, bulk * 0.2 ).x ) );
        vec3 deeper = isIn ? inner : - inner;
        // A thing counts for as long as the light stays behind it, or its edge would have a tooth for each point of the screen. Light that hardly moves on the screen crosses no edge.
        float crosses = smoothstep( INNER, INNER * 5.0, points * end ), stays = crosses > 0.0 ? around( on + deeper * 0.5, 0.0 ).x : 1.0;
        // The same for a side that it comes to just before it leaves the scene.
        stays *= mix( 1.0, smoothstep( 0.0, INNER * 2.0, ( end - ends.x ) * points ), side );
        stays = mix( 1.0, stays, crosses );
        on += deeper * side;
        float least = side > 0.0 ? max( around( on, bulk ).y, 0.0 ) * side : 0.0;
        meet( seen, on, stays * ( 1.0 - smoothstep( bulk * 0.2, bulk * 2.4, least ) ) * counts( on, least, glass, grain, seen.far ), mix( blur, max( blur, 3.0 ), side ) );
        if ( seen.near.a > 0.99 ) return;
      }
      wasIn = isIn;
    }
    // Light that goes along a floor can leave the box before it is under the floor.
    if ( ! wasIn && depth < 1.0 ) {
      vec3 spot = from + way * end;
      float z = zOf( depth );
      if ( zOf( spot.z ) - z < max( grain * NEAR, steepAt( spot.xy, z ) ) ) meet( seen, spot, 1.0, blur );
    }
    // Next to everything it would be as far as what it saw last.
    if ( plane >= 0.0 ) {
      vec3 spot = from + way * clamp( ( plane - from.z ) / way.z, 0.0, 1.0 );
      seen.way = mix( distance( placeOf( spot.xy, spot.z ), seen.leaves ), seen.way, seen.near.a );
    }
  }

  /** Follows the light that the camera sees at this place through the glass, to where it seems to come from when it meets nothing. */
  Seen through( vec3 place, vec3 normal ) {
    vec2 straight = spotOf( place ).xy;
    vec3 inside = refract( isOrthographic ? vec3( 0.0, 0.0, - 1.0 ) : normalize( place ), normal, 1.0 / ior );
    vec4 back = backAt( straight );
    Seen seen = Seen( straight, straight, 0.0, vec4( 0.0 ), false, place, normal, vec3( 0.0 ), 1.0, 0.0 );
    // A sheet without a back has no inside.
    if ( back.w >= 1.0 ) return seen;
    vec2 at = straight;
    // Each time it goes on to where the back would be if it were flat.
    for ( int i = 0; i < 4; i ++ ) {
      float lean = dot( inside, back.xyz );
      if ( lean > - 0.05 ) break;
      vec2 next = spotOf( place + inside * max( 0.0, dot( placeOf( at, back.w ) - place, back.xyz ) / lean ) ).xy;
      if ( next != clamp( next, 0.0, 1.0 ) ) break;
      vec4 there = backAt( next );
      if ( there.w >= 1.0 ) break;
      vec2 moved = abs( next - at ) * vec2( textureSize( uBackDepth, 0 ) );
      at = next;
      back = there;
      if ( max( moved.x, moved.y ) < 0.5 ) break;
    }
    back = smoothBackAt( at );
    vec3 leaves = seen.leaves = placeOf( at, back.w );
    seen.lean = normalize( back.xyz );
    seen.way = uReach;
    vec3 outside = refract( inside, seen.lean, ior );
    // Too flat to get out there. It gets the tones of what is near.
    seen.isLost = dot( outside, outside ) == 0.0;
    seen.steep = - dot( outside, seen.lean );
    if ( seen.isLost ) {
      seen.at = clamp( at, 0.0, 1.0 );
      seen.far = 0.5;
      return seen;
    }

    seen.outside = outside;
    vec3 end = leaves + outside * uReach;
    if ( isOrthographic || end.z < 0.0 ) seen.at = spotOf( end ).xy;
    return seen;
  }

  /** Follows it on through the scene. */
  Seen follow( Seen seen, float glass, float turned, float blur ) {
    if ( seen.isLost || seen.outside == vec3( 0.0 ) ) return seen;
    vec2 part = insideBox( seen.leaves, seen.outside );
    // Never behind the camera.
    if ( ! isOrthographic && seen.outside.z > 0.0 ) part.y = min( part.y, seen.leaves.z * - 0.98 / seen.outside.z );
    seen.far = max( turned, smoothstep( 0.02, 0.06, distance( seen.at, seen.from ) ) );
    seen.way = part.x < part.y ? part.y : uReach;
    if ( part.x < part.y ) search( spotOf( seen.leaves + seen.outside * part.x ), spotOf( seen.leaves + seen.outside * part.y ), glass, blur, seen );
    seen.at = clamp( seen.at, 0.0, 1.0 );
    // The light went by the rest. The screen has that place only when nothing stands before it, and the shadows on the floor are where they seem only when the light goes almost straight.
    if ( depthAt( seen.at ) < 1.0 ) seen.far = 1.0;
    return seen;
  }

  vec4 withFar( vec4 light, Seen seen ) {
    return seen.far == 0.0 ? light : mix( light, vec4( uIsPlain ? uFarColor : texture2D( uFar, seen.at ).rgb, 1.0 ), seen.far );
  }
  float blurOf( float roughness, float ior ) { return log2( transmissionSamplerSize.x ) * applyIorToRoughness( roughness, ior ); }
  vec4 lightOf( Seen seen, float blur ) { return seen.near + ( 1.0 - seen.near.a ) * withFar( textureLod( transmissionSamplerMap, seen.at, blur ), seen ); }

  /** What the light that leaves the glass here brings. */
  vec4 bentSample( float roughness, float ior ) {
    vec3 place = - vViewPosition;
    vec3 across = dFdx( place ), up = dFdy( place ), turnAcross = dFdx( glassNormal ), turnUp = dFdy( glassNormal );
    float rough = applyIorToRoughness( roughness, ior );
    float blur = blurOf( roughness, ior ), lost = blurOf( max( roughness, 0.6 ), ior );
    vec4 sum = vec4( 0.0 );
    Seen seen = through( place, glassNormal ), first;
    // A ball shows all that is around it, so what is straight behind it has no place of its own there. A pane leaves it in its place.
    vec2 moved = seen.at - seen.from;
    float turned = smoothstep( 0.3, 1.2, length( vec4( dFdx( moved ), dFdy( moved ) ) ) / length( vec4( dFdx( seen.from ), dFdy( seen.from ) ) ) * 1.4 );
    // Two places in this point of the screen, and more when they do not see the same. Three.js takes no glass for smoother than 0.0525, and what is small for rougher.
    int samples = rough < 0.06 ? 2 : 1;
    for ( int i = 0; i < samples; i ++ ) {
      if ( i > 0 ) {
        float angle = float( i ) * 1.5708 + 0.5;
        vec2 off = vec2( cos( angle ), sin( angle ) ) * 0.4;
        seen = through( place + across * off.x + up * off.y, normalize( glassNormal + turnAcross * off.x + turnUp * off.y ) );
      }
      seen = follow( seen, place.z, turned, blur );
      if ( i == 0 ) first = seen;
      else if ( i == 1 ) {
        vec2 apart = abs( first.at - seen.at ) * 60.0;
        if ( first.isLost != seen.isLost || max( max( apart.x, apart.y ), abs( first.far - seen.far ) ) > 0.2 || any( greaterThan( abs( first.near - seen.near ), vec4( 0.1 ) ) ) ) samples = 6;
      }
      sum += lightOf( seen, seen.isLost ? lost : blur );
    }
    if ( rough < 0.15 ) return sum / float( samples );
    // Rough glass leans another way at each place. The light of the middle is followed, and what is beside it goes as far.
    if ( seen.isLost ) return sum;
    sum = vec4( 0.0 );
    // It mixes a thing with what is beside it, so how far away it is matters and not its edge.
    seen.near = vec4( 0.0 );
    seen.at = spotOf( seen.leaves + seen.outside * seen.way ).xy;
    vec2 inner = min( seen.at, 1.0 - seen.at );
    seen.far = 1.0 - smoothstep( 0.0, 0.04, min( inner.x, inner.y ) );
    vec3 side = normalize( cross( glassNormal, abs( glassNormal.z ) < 0.9 ? vec3( 0.0, 0.0, 1.0 ) : vec3( 1.0, 0.0, 0.0 ) ) );
    vec3 above = cross( glassNormal, side );
    vec3 way = isOrthographic ? vec3( 0.0, 0.0, - 1.0 ) : normalize( place );
    // Another turn at each point, or the few places would show as so many pictures on top of each other.
    float start = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
    for ( int i = 0; i < 16; i ++ ) {
      // In a spiral from the middle. The few that lean most are left out, because each would be a bright dot.
      float part = ( float( i ) + 0.5 ) / 16.0 * 0.9;
      float wide = rough * rough * sqrt( part / ( 1.0 - part ) );
      float angle = float( i ) * 2.3999632 + start * 6.2831853;
      vec3 other = normalize( glassNormal + ( side * cos( angle ) + above * sin( angle ) ) * wide );
      vec3 outside = refract( refract( way, other, 1.0 / ior ), seen.lean, ior );
      vec3 end = seen.leaves + outside * seen.way;
      Seen near = seen;
      bool isLost = dot( outside, outside ) == 0.0;
      if ( ! isLost && ( isOrthographic || end.z < 0.0 ) ) near.at = clamp( spotOf( end ).xy, 0.0, 1.0 );
      // As wide as it is to the next one, or each would show as a dot.
      float gap = distance( near.at, seen.at ) * transmissionSamplerSize.x;
      sum += lightOf( near, isLost ? lost : max( blur * 1.3, log2( max( gap, 1.0 ) ) ) );
    }
    sum /= 16.0;
    // More and more of it is lost toward the place where all of it is.
    float kept = smoothstep( 0.0, min( rough * 1.5, 0.9 ), seen.steep );
    if ( kept < 1.0 ) {
      seen.at = clamp( spotOf( seen.leaves ).xy, 0.0, 1.0 );
      seen.far = 0.5;
      sum = mix( lightOf( seen, lost ), sum, kept );
    }
    return sum;
  }`;

/** Without the place for its text the glass would only look as before, and nobody would know. */
function put(shader: string, place: string, text: string): string {
  if (!shader.includes(place)) throw new Error(`Glass cannot bend the light: this version of three.js has no "${place}" in its shader.`);
  return shader.replace(place, () => text);
}

/** The function of three.js that looks through glass, with another place to look at. */
const PARS = [
  ["vec4 getIBLVolumeRefraction(", `${BENT}\n\tvec4 getIBLVolumeRefraction(`],
  ["getTransmissionSample( refractionCoords, roughness, iors[ i ] )", "bentSample( roughness, iors[ i ] )"],
  ["getTransmissionSample( refractionCoords, roughness, ior )", "bentSample( roughness, ior )"],
].reduce((shader, [place, text]) => put(shader, place, text), ShaderChunk.transmission_pars_fragment);

/** Glass does not hide other glass from the card, and this is behind the first glass that the light meets. */
const FIRST = /* glsl */ `
  float firstBack = backAt( spotOf( - vViewPosition ).xy ).w;
  if ( firstBack < 1.0 && - vViewPosition.z < zOf( firstBack ) - ( isOrthographic ? uReach * 1e-3 : length( vViewPosition ) * 2e-3 ) ) discard;
  #include <clipping_planes_fragment>`;

/** Lets glass bend what is behind it. */
export function bend(material: MeshPhysicalMaterial): void {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared);
    for (const [place, text] of [
      ["#include <transmission_pars_fragment>", PARS],
      ["#include <clipping_planes_fragment>", FIRST],
      ["#include <transmission_fragment>", "glassNormal = normal;\n#include <transmission_fragment>"],
    ]) shader.fragmentShader = put(shader.fragmentShader, place, text);
  };
}

export class Refraction {
  #backs = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthTexture: new DepthTexture(1, 1, FloatType) });
  #normals = new MeshNormalMaterial({ blending: NoBlending, side: BackSide });

  /** What is behind everything in the next picture. */
  use(background: Scene["background"]): void {
    shared.uIsPlain.value = background instanceof Color;
    if (background instanceof Color) shared.uFarColor.value.copy(background);
    else shared.uFar.value = background as Texture | null;
  }

  /** Before the picture itself. `box` is of the scene, and `depth` gives everything in it but glass. */
  prepare(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera | OrthographicCamera, box: Box3, depth: () => Texture): void {
    const other = new Set<Material>();
    let hasGlass = false;
    scene.traverseVisible((object) => {
      const { material } = object as Mesh;
      if (!material) return;
      for (const one of [material].flat()) {
        if ((one as MeshPhysicalMaterial).transmission) hasGlass = true;
        else if (one.visible) other.add(one);
      }
    });
    if (!hasGlass) return;
    // Before this one, because it can take a drawing too.
    shared.uSceneDepth.value = depth();
    const target = renderer.getRenderTarget();
    this.#backs.setSize(...frameOf(renderer));
    const { background } = scene;
    scene.background = null;
    scene.overrideMaterial = this.#normals;
    for (const material of other) material.visible = false;
    renderer.setRenderTarget(this.#backs);
    renderer.clear();
    renderer.shadowMap.autoUpdate = false;
    try {
      renderer.render(scene, camera);
    } finally {
      renderer.shadowMap.autoUpdate = true;
      scene.overrideMaterial = null;
      scene.background = background;
      for (const material of other) material.visible = true;
      renderer.setRenderTarget(target);
    }
    shared.uBacks.value = this.#backs.texture;
    shared.uBackDepth.value = this.#backs.depthTexture;
    shared.uUnproject.value.copy(camera.projectionMatrixInverse);
    const size = box.getSize(new Vector3());
    shared.uReach.value = size.length() * REACH;
    // A little wider, because a floor can be flat and things stand on the sides of the box.
    const wide = size.addScalar(size.length() * 0.01);
    shared.uIntoBox.value
      .makeScale(wide.x, wide.y, wide.z)
      .setPosition(box.getCenter(new Vector3()).addScaledVector(wide, -0.5))
      .invert()
      .multiply(camera.matrixWorld);
  }

  dispose(): void {
    this.#backs.depthTexture?.dispose();
    this.#backs.dispose();
    this.#normals.dispose();
  }
}
