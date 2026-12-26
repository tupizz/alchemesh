import { DoubleSide, Mesh, PlaneGeometry, ShaderMaterial, Vector3 } from "three";

/** The floor: lines every power of ten that is readable from here, and the X and Y axes. */
export class Grid extends Mesh<PlaneGeometry, ShaderMaterial> {
  constructor() {
    super(
      new PlaneGeometry(2, 2),
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
        uniforms: { uCenter: { value: new Vector3() }, uReach: { value: 1 }, uStep: { value: 1 }, uBlend: { value: 0 }, uLine: { value: 1 } },
        vertexShader: /* glsl */ `
          uniform vec3 uCenter;
          uniform float uReach;
          varying vec2 vAt;
          void main() {
            vAt = position.xy * uReach + uCenter.xy;
            gl_Position = projectionMatrix * viewMatrix * vec4(vAt, 0.0, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uCenter;
          uniform float uReach, uStep, uBlend, uLine;
          varying vec2 vAt;
          float lines(float size) {
            vec2 at = vAt / size;
            vec2 width = fwidth(at) * uLine;
            vec2 d = abs(fract(at - 0.5) - 0.5) / width;
            float dense = clamp(1.0 - max(width.x, width.y) * 2.0, 0.0, 1.0);
            return (1.0 - min(min(d.x, d.y), 1.0)) * dense;
          }
          void main() {
            vec2 width = fwidth(vAt) * uLine;
            float fade = 1.0 - smoothstep(0.25, 1.0, length(vAt - uCenter.xy) / uReach);
            float grid = max(lines(uStep) * (1.0 - uBlend) * 0.5, max(lines(uStep * 10.0) * mix(1.0, 0.5, uBlend), lines(uStep * 100.0)));
            vec4 color = vec4(vec3(0.36), grid * 0.62);
            float x = 1.0 - min(abs(vAt.y) / width.y / 1.2, 1.0);
            float y = 1.0 - min(abs(vAt.x) / width.x / 1.2, 1.0);
            color = mix(color, vec4(0.74, 0.22, 0.29, 0.9), x);
            color = mix(color, vec4(0.44, 0.62, 0.14, 0.9), y);
            gl_FragColor = vec4(color.rgb, color.a * fade);
          }`,
      }),
    );
    this.frustumCulled = false;
    this.renderOrder = -1;
  }

  /** How many points wide a line is. */
  set line(points: number) {
    this.material.uniforms.uLine.value = points;
  }

  /** Follows the camera and picks the spacing for its distance. */
  follow(target: Vector3, distance: number): void {
    const { uCenter, uReach, uStep, uBlend } = this.material.uniforms;
    uCenter.value.copy(target);
    uReach.value = distance * 9;
    const level = Math.log10(distance / 6);
    uStep.value = 10 ** Math.floor(level);
    uBlend.value = level - Math.floor(level);
  }
}
