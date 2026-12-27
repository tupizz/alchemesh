import { type Box3, CustomBlending, Mesh, OneFactor, PlaneGeometry, ShadowMaterial, Vector3, Vector4, ZeroFactor } from "three";
import { smoothShadow } from "./shadow.ts";

/** The sun of a lamp and a soft box, 6 degrees wide. */
const WIDTH = Math.tan((6 * Math.PI) / 180) / 2;
/** The circle of the samples has the same size everywhere where things stand, and grows away from them. */
const SPREAD = "radius += length( max( max( uStands.xy - vPlace, vPlace - uStands.zw ), 0.0 ) ) * uSoftens * texelSize;";

/**
 * Only the shadow that the sun leaves under a scene. Where there is none, people see the background,
 * so it has no edge. A shadow is sharp where a thing stands and soft far from it, because what is
 * far from a thing is in the shadow of something high.
 */
export class Floor extends Mesh<PlaneGeometry, ShadowMaterial> {
  /** What stands on it: the least and the greatest X and Y. */
  #stands = { value: new Vector4() };
  /** Points of the shadow map for each unit of distance. */
  #softens = { value: 0 };

  constructor() {
    // Glass shows what three.js calls opaque, so the floor is, and it still blends. What was solid stays solid.
    super(new PlaneGeometry(1, 1), new ShadowMaterial({ opacity: 0.38, transparent: false, blending: CustomBlending, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor, depthWrite: false }));
    this.receiveShadow = true;
    this.renderOrder = -3;
    this.material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, { uStands: this.#stands, uSoftens: this.#softens });
      shader.vertexShader = shader.vertexShader
        .replace("void main() {", "varying vec2 vPlace;\nvoid main() {\nvPlace = ( modelMatrix * vec4( position, 1.0 ) ).xy;");
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <shadowmap_pars_fragment>",
        `varying vec2 vPlace;\nuniform vec4 uStands;\nuniform float uSoftens;\n${smoothShadow(SPREAD)}`,
      );
    };
  }

  /** `towards` is the direction of the sun, and `points` is how many points of its shadow map one unit takes. */
  fit(box: Box3, towards: Vector3, points: number): void {
    const center = box.getCenter(new Vector3());
    const radius = box.getSize(new Vector3()).length() / 2;
    // A hair under the lowest point, or the two would fight for the same pixels.
    this.position.set(center.x, center.y, box.min.z - radius * 0.001);
    this.scale.setScalar(radius * 8);
    this.#stands.value.set(box.min.x, box.min.y, box.max.x, box.max.y);
    this.#softens.value = (WIDTH * points) / Math.hypot(towards.x, towards.y);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
