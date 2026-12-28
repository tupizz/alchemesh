import { AddEquation, type Box3, Color, CustomBlending, Mesh, MeshLambertMaterial, OneFactor, PlaneGeometry, ShaderChunk, Vector3, ZeroFactor } from "three";

const SUN = "#if ( NUM_DIR_LIGHTS > 0 )";

/**
 * The light that the lamps leave on the floor of a scene. The floor itself is not there, so people see
 * the background, brighter where light falls.
 */
export class Pool extends Mesh<PlaneGeometry, MeshLambertMaterial> {
  /** What the floor would be without the lamps. */
  #behind = { value: new Color() };

  constructor() {
    // The screen has room for less light in what is bright already, so the material only gives the difference.
    const blending = { blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor } as const;
    super(new PlaneGeometry(1, 1), new MeshLambertMaterial({ color: "#c4c6c9", depthWrite: false, ...blending }));
    this.receiveShadow = true;
    this.renderOrder = -2;
    this.material.onBeforeCompile = (shader) => {
      const lamps = ShaderChunk.lights_fragment_begin.replace(SUN, "#if 0");
      if (lamps === ShaderChunk.lights_fragment_begin) throw new Error("three.js adds up its lights in another way now.");
      Object.assign(shader.uniforms, { uBehind: this.#behind });
      shader.vertexShader = shader.vertexShader.replace("void main() {", "varying vec2 vFromMiddle;\nvoid main() {\nvFromMiddle = position.xy;");
      shader.fragmentShader = shader.fragmentShader
        .replace("void main() {", "varying vec2 vFromMiddle;\nuniform vec3 uBehind;\nvoid main() {")
        .replace("#include <lights_fragment_begin>", lamps)
        .replace("#include <lights_fragment_maps>", "")
        .replace("#include <lights_fragment_end>", "")
        .replace("reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance", "reflectedLight.directDiffuse * ( 1.0 - smoothstep( 0.2, 0.5, length( vFromMiddle ) ) )")
        .replace("#include <colorspace_fragment>", "gl_FragColor = sRGBTransferOETF( vec4( gl_FragColor.rgb + uBehind, 1.0 ) ) - sRGBTransferOETF( vec4( uBehind, 1.0 ) );");
    };
  }

  set behind([top, bottom]: readonly [string, string]) {
    this.#behind.value.set(top).lerp(new Color(bottom), 0.5);
  }

  fit(box: Box3): void {
    const center = box.getCenter(new Vector3());
    const radius = box.getSize(new Vector3()).length() / 2;
    // A hair under the lowest point, or the two would fight for the same pixels.
    this.position.set(center.x, center.y, box.min.z - radius * 0.001);
    this.scale.setScalar(radius * 16);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
