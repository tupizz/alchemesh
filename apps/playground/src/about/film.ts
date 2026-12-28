/** The picture as a camera takes it: the object in focus is sharp, and what is far from it gets soft. */
import {
  type Camera, DepthTexture, HalfFloatType, LinearFilter, Mesh, type Object3D, OrthographicCamera, PlaneGeometry, type PerspectiveCamera, type Scene, ShaderMaterial, type Texture, Vector2, type WebGLRenderer, WebGLRenderTarget,
} from "three";

const COVER = "varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0., 1.); }";
/** Every step has half of the width of the one before. */
const STEPS = 4;

const SMALLER = `uniform sampler2D map; uniform vec2 texel; varying vec2 at;
void main() {
  vec3 sum = vec3(0.);
  // Bright points must not flicker when they get small.
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) sum += min(texture2D(map, at + vec2(x, y) * texel * 1.4).rgb, vec3(5.)) * float((2 - abs(x)) * (2 - abs(y)));
  gl_FragColor = vec4(sum / 16., 1.);
}`;

const TOGETHER = `uniform sampler2D sharp, deep, front, soft0, soft1, soft2, soft3; uniform vec2 texel; uniform float focus, blur, near, far; varying vec2 at;
vec3 tent(sampler2D map, float size) {
  vec3 sum = vec3(0.); vec2 t = texel * size;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) sum += texture2D(map, at + vec2(x, y) * t).rgb * float((2 - abs(x)) * (2 - abs(y)));
  return sum / 16.;
}
void main() {
  float z = texture2D(deep, at).x * 2. - 1.;
  float away = 2. * near * far / (far + near - z * (far - near));
  float step = clamp(abs(1. - focus / away) * 2.2 - .12, 0., 1.) * blur * 4.;
  vec3 color = mix(texture2D(sharp, at).rgb, tent(soft0, 1.), clamp(step, 0., 1.));
  color = mix(color, tent(soft1, 2.), clamp(step - 1., 0., 1.));
  color = mix(color, tent(soft2, 4.), clamp(step - 2., 0., 1.));
  color = mix(color, tent(soft3, 8.), clamp(step - 3., 0., 1.));
  // Without blur nothing was drawn on its own, and the picture there is an old one.
  vec4 object = blur > 0. ? texture2D(front, at) : vec4(0.);
  gl_FragColor = vec4(color * (1. - object.a) + object.rgb, 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** The layer of the object in focus, and of the lights. */
export const ALONE = 1;

export class Film {
  #renderer: WebGLRenderer;
  #back = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4, depthTexture: new DepthTexture(1, 1) });
  #front = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4 });
  #softs = Array.from({ length: STEPS }, () => new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false, minFilter: LinearFilter }));
  #smaller = new ShaderMaterial({ depthTest: false, depthWrite: false, toneMapped: false, uniforms: { map: { value: null as Texture | null }, texel: { value: new Vector2() } }, vertexShader: COVER, fragmentShader: SMALLER });
  #together = new ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      sharp: { value: this.#back.texture }, deep: { value: this.#back.depthTexture }, front: { value: this.#front.texture },
      ...Object.fromEntries(this.#softs.map(({ texture }, i) => [`soft${i}`, { value: texture }])),
      texel: { value: new Vector2() }, focus: { value: 1 }, blur: { value: 0 }, near: { value: 0 }, far: { value: 0 },
    },
    vertexShader: COVER,
    fragmentShader: TOGETHER,
  });
  #sheet = new Mesh(new PlaneGeometry(2, 2), this.#smaller as ShaderMaterial);
  #flat = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

  constructor(renderer: WebGLRenderer) {
    this.#renderer = renderer;
    this.#sheet.frustumCulled = false;
  }

  /** In pixels of the screen. */
  size(width: number, height: number): void {
    this.#back.setSize(width, height);
    this.#front.setSize(width, height);
    this.#softs.forEach((soft, i) => soft.setSize(Math.max(1, width >> (i + 1)), Math.max(1, height >> (i + 1))));
    this.#together.uniforms.texel.value.set(1 / width, 1 / height);
  }

  /** Everything has to be made for a picture that is not the screen yet. */
  async prepare(scene: Scene, camera: PerspectiveCamera): Promise<void> {
    this.#renderer.setRenderTarget(this.#back);
    await this.#renderer.compileAsync(scene, camera);
    this.#renderer.setRenderTarget(null);
  }

  /** Draws the scene with one object in focus. The object is drawn on its own, so its colours stay out of what is soft behind it. */
  draw(scene: Scene, camera: PerspectiveCamera, object: Object3D, away: number, blur: number): void {
    const renderer = this.#renderer;
    const { background } = scene;
    const isAlone = blur > 0;
    object.visible = !isAlone;
    renderer.setRenderTarget(this.#back);
    renderer.render(scene, camera);
    object.visible = true;
    if (isAlone) {
      renderer.setRenderTarget(this.#front);
      renderer.setClearColor(0, 0);
      scene.background = null;
      object.traverse((part) => part.layers.enable(ALONE));
      camera.layers.set(ALONE);
      renderer.render(scene, camera);
      object.traverse((part) => "isLight" in part || part.layers.disable(ALONE));
      camera.layers.set(0);
      scene.background = background;
    }

    let from = this.#back;
    for (const soft of isAlone ? this.#softs : []) {
      this.#smaller.uniforms.map.value = from.texture;
      this.#smaller.uniforms.texel.value.set(1 / from.width, 1 / from.height);
      this.#pass(this.#smaller, soft, this.#flat);
      from = soft;
    }
    Object.assign(this.#together.uniforms.focus, { value: away });
    Object.assign(this.#together.uniforms.blur, { value: blur });
    Object.assign(this.#together.uniforms.near, { value: camera.near });
    Object.assign(this.#together.uniforms.far, { value: camera.far });
    this.#pass(this.#together, null, this.#flat);
  }

  #pass(material: ShaderMaterial, to: WebGLRenderTarget | null, camera: Camera): void {
    this.#sheet.material = material;
    this.#renderer.setRenderTarget(to);
    this.#renderer.render(this.#sheet, camera);
  }

  dispose(): void {
    for (const one of [this.#back, this.#front, ...this.#softs, this.#smaller, this.#together]) one.dispose();
  }
}
