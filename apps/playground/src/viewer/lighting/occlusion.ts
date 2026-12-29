/**
 * How much of the room each place sees. The light of the room comes from everywhere, so without this it
 * also reaches the inside of a box. It looks around each point in what the camera sees, as far as a part
 * of the scene, and gives things a thickness, or a leaf would take as much light as a wall
 * (https://arxiv.org/abs/2301.11376).
 */
import {
  DepthTexture,
  FloatType,
  HalfFloatType,
  type Material,
  Matrix4,
  Mesh,
  MeshNormalMaterial,
  NoBlending,
  type Object3D,
  type OrthographicCamera,
  type PerspectiveCamera,
  RepeatWrapping,
  RGFormat,
  type Scene,
  ShaderMaterial,
  Vector2,
  Vector4,
  type WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import { isGlass } from "../glass.ts";
import { keepHoles, materialOf } from "./holes.ts";
import { smoothShadow } from "./shadow.ts";

/** As parts of the size of the scene. The two were chosen against Cycles. */
const REACH = 0.4;
const THICKNESS = 0.2;
/** A point for every four of the picture. */
const SCALE = 0.5;
/** Neighbours this far apart, as a part of the size of the scene, do not share their light. The distances are kept in this unit. */
const NEAR = 0.01;

/** What the materials read. Only one picture is drawn at a time. */
const shared = { uOcclusion: { value: null as WebGLRenderTarget["texture"] | null }, uFrame: { value: new Vector2(1, 1) }, uIsOccluded: { value: false } };

/** Lets a material lose the light of the room where the room is hidden, and gives it a smooth shadow of the sun. */
export function occlude(material: Material): void {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <shadowmap_pars_fragment>", smoothShadow())
      .replace("void main() {", "uniform sampler2D uOcclusion;\nuniform vec2 uFrame;\nuniform bool uIsOccluded;\nvoid main() {")
      .replace(
        "#include <aomap_fragment>",
        /* glsl */ `if ( uIsOccluded ) {
          // A picture can hold several frames of the same size, side by side.
          float ambientOcclusion = texture2D( uOcclusion, gl_FragCoord.xy / uFrame ).r;
          reflectedLight.indirectDiffuse *= computeMultiBounceOcclusion( ambientOcclusion, material.diffuseContribution );
          float shine = computeSpecularOcclusion( saturate( dot( geometryNormal, geometryViewDir ) ), ambientOcclusion, material.roughness );
          reflectedLight.indirectSpecular *= computeMultiBounceOcclusion( shine, material.specularColorBlended );
        }`,
      );
  };
}

const VERTEX = "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }";

/** In two directions through each point, both ways, it marks the parts of the half circle over the surface that something hides. */
const LOOK = /* glsl */ `
  uniform sampler2D uDepth, uNormal;
  uniform mat4 uProjection, uInverse;
  uniform vec2 uSize;
  uniform float uReach, uThickness, uNear;
  uniform bool uIsFlat;
  varying vec2 vUv;
  const float PI = 3.14159265;
  const int DIRECTIONS = 2, STEPS = 6;
  // Above 65504 a number of 16 bits is infinite, and the blur would make black of it.
  const float FARTHEST = 6e4;

  vec3 placeOf( vec2 at ) {
    vec4 place = uInverse * vec4( vec3( at, texture2D( uDepth, at ).r ) * 2.0 - 1.0, 1.0 );
    return place.xyz / place.w;
  }
  /** The first parts out of 32, each with the same share of the light. */
  uint firstOf( float angle ) {
    uint count = uint( round( ( sin( clamp( angle, -PI / 2.0, PI / 2.0 ) ) * 0.5 + 0.5 ) * 32.0 ) );
    return count == 32u ? 0xffffffffu : ( 1u << count ) - 1u;
  }
  int countOf( uint bits ) {
    bits -= ( bits >> 1 ) & 0x55555555u;
    bits = ( bits & 0x33333333u ) + ( ( bits >> 2 ) & 0x33333333u );
    return int( ( ( ( bits + ( bits >> 4 ) ) & 0x0f0f0f0fu ) * 0x01010101u ) >> 24 );
  }

  void main() {
    gl_FragColor = vec4( 1.0, FARTHEST, 0.0, 1.0 );
    if ( texture2D( uDepth, vUv ).r >= 1.0 ) return;
    vec3 place = placeOf( vUv );
    vec3 normal = normalize( texture2D( uNormal, vUv ).xyz * 2.0 - 1.0 );
    vec3 back = uIsFlat ? vec3( 0.0, 0.0, 1.0 ) : normalize( -place );
    float points = uReach * uProjection[ 1 ][ 1 ] * 0.5 * uSize.y / ( uIsFlat ? 1.0 : -place.z );
    // Neighbours look in other directions, and the blur puts them together.
    float turn = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
    float start = fract( dot( gl_FragCoord.xy, vec2( 0.75487766, 0.56984029 ) ) );
    int hidden = 0;
    for ( int i = 0; i < DIRECTIONS; i ++ ) {
      float angle = ( float( i ) + turn ) * PI / float( DIRECTIONS );
      vec2 way = vec2( cos( angle ), sin( angle ) );
      vec3 across = normalize( cross( vec3( way, 0.0 ), back ) );
      vec3 straight = normalize( normal - across * dot( normal, across ) + back * 1e-4 );
      float lean = sign( dot( vec3( way, 0.0 ) - back * dot( vec3( way, 0.0 ), back ), straight ) ) * acos( clamp( dot( straight, back ), -1.0, 1.0 ) );
      uint taken = 0u;
      for ( float side = -1.0; side < 2.0; side += 2.0 ) {
        for ( int k = 0; k < STEPS; k ++ ) {
          float far = ( float( k ) + start ) / float( STEPS );
          vec2 at = vUv + side * way * max( far * far * points, float( k ) + 1.0 ) / uSize;
          if ( at != clamp( at, 0.0, 1.0 ) ) break;
          if ( texture2D( uDepth, at ).r >= 1.0 ) continue;
          vec3 front = placeOf( at ) - place;
          if ( length( front ) > uReach ) continue;
          uint a = firstOf( side * acos( clamp( dot( normalize( front ), back ), -1.0, 1.0 ) ) - lean );
          uint b = firstOf( side * acos( clamp( dot( normalize( front - back * uThickness ), back ), -1.0, 1.0 ) ) - lean );
          taken |= a ^ b;
        }
      }
      hidden += countOf( taken );
    }
    gl_FragColor = vec4( 1.0 - float( hidden ) / float( 32 * DIRECTIONS ), min( -place.z / uNear, FARTHEST ), 0.0, 1.0 );
  }`;

/** Only with neighbours that are as far away, or the light of a wall would go into the thing before it. */
const BLUR = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec2 uPoint;
  varying vec2 vUv;
  void main() {
    vec2 here = texture2D( uMap, vUv ).rg;
    float sum = 0.0, total = 0.0;
    for ( int y = -2; y <= 2; y ++ ) for ( int x = -2; x <= 2; x ++ ) {
      vec2 there = texture2D( uMap, vUv + vec2( x, y ) * uPoint ).rg;
      float share = exp( -abs( there.g - here.g ) ) + 1e-4;
      sum += there.r * share;
      total += share;
    }
    gl_FragColor = vec4( sum / total, here.g, 0.0, 1.0 );
  }`;

export class Occlusion {
  #shapes = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthTexture: new DepthTexture(1, 1, FloatType) });
  #grainy = new WebGLRenderTarget(1, 1, { type: HalfFloatType, format: RGFormat, depthBuffer: false });
  #smooth = new WebGLRenderTarget(1, 1, { type: HalfFloatType, format: RGFormat, depthBuffer: false, wrapS: RepeatWrapping, wrapT: RepeatWrapping });
  #normals = Object.assign(new MeshNormalMaterial({ blending: NoBlending }), { map: null });
  #look = pass({ uDepth: null, uNormal: null, uProjection: new Matrix4(), uInverse: new Matrix4(), uSize: new Vector2(), uReach: 0, uThickness: 0, uNear: 0, uIsFlat: false }, LOOK);
  #blur = pass({ uMap: null, uPoint: new Vector2() }, BLUR);

  constructor() {
    this.#normals.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <uv_pars_fragment>", "#include <uv_pars_fragment>\n#include <map_pars_fragment>\n#include <alphatest_pars_fragment>")
        .replace("#include <normal_fragment_begin>", "#include <map_fragment>\n#include <alphatest_fragment>\n#include <normal_fragment_begin>");
    };
    this.#normals.onBeforeRender = (renderer, _scene, _camera, _geometry, object, group) => {
      const material = materialOf(object, group);
      keepHoles(this.#normals, renderer, material);
      // A wall that the camera sees through from behind hides nothing.
      if (this.#normals.side === material.side) return;
      this.#normals.side = material.side;
      this.#normals.needsUpdate = true;
    };
  }

  /** Before the picture itself. `size` is of the scene, and `hide` has what is not part of it. */
  prepare(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera | OrthographicCamera, size: number, hide: Object3D[]): void {
    const target = renderer.getRenderTarget();
    const [width, height] = frameOf(renderer);
    shared.uFrame.value.set(width, height);
    this.measure(renderer, scene, camera, hide);
    const { width: across, height: up } = this.#shapes;
    for (const each of [this.#grainy, this.#smooth]) each.setSize(across, up);

    const look = this.#look.material.uniforms;
    look.uDepth.value = this.#shapes.depthTexture;
    look.uNormal.value = this.#shapes.texture;
    look.uProjection.value.copy(camera.projectionMatrix);
    look.uInverse.value.copy(camera.projectionMatrixInverse);
    look.uSize.value.set(across, up);
    look.uReach.value = size * REACH;
    look.uThickness.value = size * THICKNESS;
    look.uNear.value = size * NEAR;
    look.uIsFlat.value = "isOrthographicCamera" in camera;
    renderer.setRenderTarget(this.#grainy);
    this.#look.render(renderer);

    const blur = this.#blur.material.uniforms;
    blur.uMap.value = this.#grainy.texture;
    blur.uPoint.value.set(1 / across, 1 / up);
    renderer.setRenderTarget(this.#smooth);
    this.#blur.render(renderer);

    renderer.setRenderTarget(target);
    shared.uOcclusion.value = this.#smooth.texture;
    shared.uIsOccluded.value = true;
  }

  /** The depths of everything but glass. `prepare` knows them too. */
  measure(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera | OrthographicCamera, hide: Object3D[]): void {
    const [width, height] = frameOf(renderer);
    this.#shapes.setSize(Math.ceil(width * SCALE), Math.ceil(height * SCALE));
    const target = renderer.getRenderTarget();
    this.#drawShapes(renderer, scene, camera, hide);
    renderer.setRenderTarget(target);
  }

  get depth(): DepthTexture {
    return this.#shapes.depthTexture!;
  }

  /** After the picture. */
  finish(): void {
    shared.uIsOccluded.value = false;
  }

  #drawShapes(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera | OrthographicCamera, hide: Object3D[]): void {
    // Glass can be a part of a mesh, so what goes away is its material and not the mesh.
    const glass = new Set<Material>();
    scene.traverse((object) => {
      if (object instanceof Mesh) for (const material of [object.material].flat()) if (isGlass(material)) glass.add(material);
    });
    const away = [...hide, ...glass];
    const shown = away.map(({ visible }) => visible);
    for (const object of away) object.visible = false;
    const { background } = scene;
    scene.background = null;
    scene.overrideMaterial = this.#normals;
    renderer.setRenderTarget(this.#shapes);
    renderer.clear();
    // The shadows of this frame are still to be made, and need everything that is away here.
    renderer.shadowMap.autoUpdate = false;
    try {
      renderer.render(scene, camera);
    } finally {
      renderer.shadowMap.autoUpdate = true;
      scene.overrideMaterial = null;
      scene.background = background;
      away.forEach((object, i) => (object.visible = shown[i]));
    }
  }

  dispose(): void {
    for (const target of [this.#shapes, this.#grainy, this.#smooth]) target.dispose();
    this.#shapes.depthTexture?.dispose();
    this.#normals.dispose();
    for (const each of [this.#look, this.#blur]) {
      each.material.dispose();
      each.dispose();
    }
  }
}

/** How many points the next picture has. */
export function frameOf(renderer: WebGLRenderer): [number, number] {
  const { z, w } = renderer.getRenderTarget()?.viewport ?? renderer.getCurrentViewport(new Vector4());
  return [z, w];
}

function pass(values: Record<string, unknown>, fragmentShader: string): FullScreenQuad & { material: ShaderMaterial } {
  const uniforms = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, { value }]));
  return new FullScreenQuad(new ShaderMaterial({ depthTest: false, blending: NoBlending, uniforms, vertexShader: VERTEX, fragmentShader })) as FullScreenQuad & { material: ShaderMaterial };
}
