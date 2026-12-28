/** The workshop at night, around what stands on the table: the wood, what it mirrors, the window, and the light that can be seen in the air. */
import {
  AddEquation, BufferAttribute, BufferGeometry, CanvasTexture, Color, CustomBlending, CylinderGeometry, DoubleSide, type IUniform, LinearMipmapLinearFilter, Mesh, MeshBasicMaterial, MeshStandardMaterial, OneFactor, type PerspectiveCamera, PlaneGeometry, Points, RepeatWrapping, type Scene, ShaderMaterial, SRGBColorSpace, type Vector3,
  type WebGLRenderer, ZeroFactor,
} from "three";
import { Reflector } from "three/addons/objects/Reflector.js";
import { smoothShadow } from "../viewer/lighting/shadow.ts";

/** What the tone of the film makes of the dark of the page. */
export const DARK = "#000";

/** The same every time, so the still picture and the scene are one. */
function dice(seed: number): () => number {
  let now = seed;
  return () => (now = (now * 16807) % 2147483647) / 2147483647;
}

function paint(width: number, height: number, draw: (context: CanvasRenderingContext2D) => void): CanvasTexture {
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  draw(canvas.getContext("2d")!);
  return Object.assign(new CanvasTexture(canvas), { colorSpace: SRGBColorSpace });
}

function wood(): CanvasTexture {
  const chance = dice(7);
  const size = 2048;
  const board = size / 8;
  const texture = paint(size, size, (context) => {
    for (let y = 0; y < size; y += board) {
      const tone = 0.85 + chance() * 0.3;
      context.fillStyle = `rgb(${92 * tone},${68 * tone},${48 * tone})`;
      context.fillRect(0, y, size, board);
      for (let line = 0; line < 230; line++) {
        let now = y + chance() * board;
        const solid = chance() * 0.17;
        context.strokeStyle = chance() < 0.6 ? `rgba(30,14,6,${solid})` : `rgba(190,130,80,${solid * 0.6})`;
        context.lineWidth = 0.6 + chance() * 2.2;
        context.beginPath();
        context.moveTo(0, now);
        for (let x = 0; x <= size; x += 64) {
          now += (chance() - 0.5) * 3.4;
          context.lineTo(x, Math.min(Math.max(now, y + 2), y + board - 2));
        }
        context.stroke();
      }
      context.fillStyle = "rgba(8,4,2,.85)";
      context.fillRect(0, y, size, 2.5);
    }
  });
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.repeat.set(5, 5);
  texture.anisotropy = 16;
  return texture;
}

export interface Table {
  /** Draws what the table mirrors. Before every picture, or it shows the last one. */
  mirror(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera): void;
  size(width: number, height: number): void;
  /** A mirror draws the scene once more, which a slow computer has no time for. */
  isMirror: boolean;
}

export function table(scene: Scene): Table {
  const floor = new Mesh(new PlaneGeometry(9, 9), new MeshStandardMaterial({ map: wood(), roughness: 0.62 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  const glass = new Reflector(new PlaneGeometry(9, 9), { textureWidth: 2, textureHeight: 2 });
  glass.rotation.x = -Math.PI / 2;
  glass.position.y = -0.0005;
  glass.updateMatrixWorld();
  Object.assign(glass.getRenderTarget().texture, { generateMipmaps: true, minFilter: LinearMipmapLinearFilter });
  const much: IUniform<number> = { value: 1 };
  floor.material.onBeforeCompile = (shader) => {
    const { textureMatrix } = (glass.material as ShaderMaterial).uniforms;
    Object.assign(shader.uniforms, { seen: { value: glass.getRenderTarget().texture }, seenAt: textureMatrix, much });
    shader.vertexShader = shader.vertexShader.replace("void main() {", "uniform mat4 seenAt; varying vec4 vSeen;\nvoid main() { vSeen = seenAt * vec4(position, 1.);");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <shadowmap_pars_fragment>", smoothShadow())
      .replace("void main() {", "uniform sampler2D seen; uniform float much; varying vec4 vSeen;\nvoid main() {")
      // Wood that was oiled: soft, and more of it the lower somebody looks.
      .replace("#include <opaque_fragment>", `
        vec2 at = vSeen.xy / vSeen.w; vec3 glow = vec3(0.);
        for (int i = 0; i < 9; i++) { float a = float(i) * 2.4; glow += min(textureLod(seen, at + vec2(cos(a), sin(a) * 2.) * sqrt(float(i) / 9.) * .007, 2.6).rgb, vec3(.35)); }
        float low = 1. - clamp(dot(normalize(vViewPosition), normal), 0., 1.);
        outgoingLight += glow / 9. * much * (0.02 + 0.3 * pow(low, 3.));
        #include <opaque_fragment>`);
  };
  scene.add(floor);
  return {
    isMirror: true,
    size: (width, height) => glass.getRenderTarget().setSize(width >> 1, height >> 1),
    mirror(renderer, scene, camera) {
      much.value = this.isMirror ? 1 : 0;
      if (!this.isMirror) return;
      floor.visible = false;
      glass.onBeforeRender(renderer, scene, camera, glass.geometry, glass.material as ShaderMaterial, null!);
      floor.visible = true;
    },
  };
}

/** A town at night behind the table, far out of focus. */
export function window(scene: Scene): Mesh<PlaneGeometry, MeshBasicMaterial> {
  const chance = dice(11);
  const map = paint(2048, 1024, (context) => {
    context.fillStyle = DARK;
    context.fillRect(0, 0, 2048, 1024);
    context.globalCompositeOperation = "lighter";
    for (let light = 0; light < 70; light++) {
      const [x, y, far] = [1130 + chance() * 880, 470 + chance() * 270, 9 + chance() * 15];
      const color = chance() < 0.62 ? "255,170,90" : "110,160,255";
      const solid = 0.03 + chance() * 0.11;
      const disc = context.createRadialGradient(x, y, 0, x, y, far);
      disc.addColorStop(0, `rgba(${color},${solid * 0.75})`);
      disc.addColorStop(0.86, `rgba(${color},${solid})`);
      disc.addColorStop(1, `rgba(${color},0)`);
      context.fillStyle = disc;
      context.beginPath();
      context.arc(x, y, far, 0, 7);
      context.fill();
    }
    context.globalCompositeOperation = "source-over";
    // The frame of the window, and the dark around it.
    context.filter = "blur(9px)";
    context.fillStyle = DARK;
    for (const x of [860, 1240, 1620, 2010]) context.fillRect(x, 0, 34, 1024);
    context.fillRect(-40, 760, 2130, 300);
    context.fillRect(-40, -40, 2130, 340);
  });
  const mesh = new Mesh(new PlaneGeometry(6.4, 3.2), new MeshBasicMaterial({ map, fog: false }));
  mesh.position.set(0.1, 0.62, -2.6);
  scene.add(mesh);
  return mesh;
}

export interface Beam {
  parts: [Mesh<CylinderGeometry, ShaderMaterial>, Points<BufferGeometry, ShaderMaterial>];
  /** From 0 to 1. */
  set(bright: number, second: number): void;
}

/** Light in the air only adds to what is behind it, and covers nothing. */
const SHINES = { transparent: true, depthWrite: false, blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor } as const;
const LONG = 0.95;
const OPEN = 0.62;

/** The light in the air under a lamp, and the dust in it. Both start at the lamp and go down. */
export function beam(from: Vector3, dots: number, pixels: number): Beam {
  const on = { value: 0 };
  const second = { value: 0 };
  const air = new Mesh(new CylinderGeometry(0.07, 0.07 + LONG * Math.tan(OPEN), LONG, 128, 1, true).translate(0, -LONG / 2, 0), new ShaderMaterial({
    ...SHINES,
    side: DoubleSide,
    uniforms: { on },
    vertexShader: "varying float down; varying vec3 side; varying vec3 seen; void main() { down = -position.y; side = normalMatrix * normal; vec4 p = modelViewMatrix * vec4(position, 1.); seen = -p.xyz; gl_Position = projectionMatrix * p; }",
    // Nothing at the edges, where the eye looks along the side of the cone.
    fragmentShader: `uniform float on; varying float down; varying vec3 side; varying vec3 seen;
      void main() { float a = pow(abs(dot(normalize(side), normalize(seen))), 3.) * exp(-down * 4.2) * smoothstep(0., .05, down) * smoothstep(.8, .2, down) * .15 * on; gl_FragColor = vec4(vec3(1., .74, .44) * a, 1.); }`,
  }));
  const chance = dice(3);
  const places = new Float32Array(dots * 3);
  const sizes = new Float32Array(dots);
  for (let dot = 0; dot < dots; dot++) {
    const down = 0.08 + chance() * 0.75;
    const angle = chance() * 2 * Math.PI;
    const out = Math.sqrt(chance()) * (0.06 + down * OPEN);
    places.set([Math.cos(angle) * out, -down, Math.sin(angle) * out], dot * 3);
    sizes[dot] = 0.5 + chance() * chance() * 2;
  }
  const dust = new Points(new BufferGeometry().setAttribute("position", new BufferAttribute(places, 3)).setAttribute("size", new BufferAttribute(sizes, 1)), new ShaderMaterial({
    ...SHINES,
    uniforms: { on, second, pixels: { value: pixels } },
    vertexShader: `attribute float size; uniform float pixels, second; varying float bright;
      void main() { vec3 at = position + vec3(sin(second * .11 + position.z * 40.), sin(second * .07 + position.x * 50.), cos(second * .09 + position.y * 45.)) * .018;
        bright = exp(position.y * 2.2) * (.6 + .4 * sin(second * .5 + position.x * 90.)); vec4 p = modelViewMatrix * vec4(at, 1.); gl_PointSize = min(size * pixels * 2.4 / -p.z, 9.); gl_Position = projectionMatrix * p; }`,
    fragmentShader: "uniform float on; varying float bright; void main() { float a = smoothstep(.5, 0., length(gl_PointCoord - .5)); gl_FragColor = vec4(vec3(1., .82, .58) * a * bright * .42 * on, 1.); }",
  }));
  dust.frustumCulled = false;
  for (const part of [air, dust]) part.position.copy(from);
  return {
    parts: [air, dust],
    set(bright, now) {
      on.value = bright;
      second.value = now;
    },
  };
}

/** One of the front lights of a small car: a short cone of light along X. */
export function headlight(): Mesh<CylinderGeometry, ShaderMaterial> {
  const cone = new Mesh(new CylinderGeometry(0.007, 0.06, 0.3, 48, 1, true).translate(0, -0.15, 0), new ShaderMaterial({
    ...SHINES,
    side: DoubleSide,
    uniforms: { on: { value: 0 } },
    vertexShader: "varying float down; varying vec3 side; varying vec3 seen; void main() { down = -position.y; side = normalMatrix * normal; vec4 p = modelViewMatrix * vec4(position, 1.); seen = -p.xyz; gl_Position = projectionMatrix * p; }",
    fragmentShader: "uniform float on; varying float down; varying vec3 side; varying vec3 seen; void main() { float a = pow(abs(dot(normalize(side), normalize(seen))), 2.5) * exp(-down * 9.) * smoothstep(.3, .05, down) * .3 * on; gl_FragColor = vec4(vec3(1., .85, .6) * a, 1.); }",
  }));
  cone.rotation.z = Math.PI / 2 - 0.09;
  return cone;
}

/** The colour of a bulb that is this bright. */
export const glow = (bright: number) => new Color(0.03 + 4 * bright, 0.03 + 3.2 * bright, 0.03 + 2.2 * bright);
