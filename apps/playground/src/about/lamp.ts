/** The table of the first screen: a lamp that turns to the pointer, the finger or the focus, and lights what stands there. */
import {
  Bone, Box3, Color, Fog, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, NeutralToneMapping, type Object3D, PCFShadowMap, PerspectiveCamera, Plane, PlaneGeometry, PointLight, Quaternion, Raycaster, Scene, SpotLight,
  Vector2, Vector3, WebGLRenderer,
} from "three";
import { loadGlb, type Model } from "./glb.ts";
import { around, contact, dress, soften, spot } from "./light.ts";
import { Pace } from "./pace.ts";
import { LAMP, NARROW, TABLE } from "./table.ts";

const DARK = "#0b0b0c";
/** As in the script of the lamp. */
const LIMIT = (75 * Math.PI) / 180;
const HEAD = ["wrist", "shade", "lining", "socket", "bulb"];
/** How fast the lamp follows, for each second. */
const HASTE = 9;
/** While nobody moves the lamp goes once from object to object. In milliseconds: until the first one, and at each. */
const ROUND = { wait: 2200, stay: 2600, haste: 3.5 };

interface Thing {
  body: Group;
  model: Model;
  /** What it fills on the table, at the second that a picture shows. */
  box: Box3;
  /** Somebody who walks takes the box and the shadow along. */
  walk: { bone: Bone; from: Vector3; shadow: Object3D; at: Vector3 } | null;
  link: HTMLAnchorElement;
  metals: MeshStandardMaterial[];
}

/** Shows the scene when it is ready, and returns how to close it. Fails without WebGL. */
export async function open(screen: HTMLElement): Promise<() => void> {
  const canvas = screen.querySelector("canvas")!;
  const context = canvas.getContext("webgl2", { antialias: true, powerPreference: "high-performance" });
  if (!context) throw new Error("This browser has no WebGL.");
  const renderer = new WebGLRenderer({ canvas, context });
  const stop = new AbortController();
  const close = () => {
    stop.abort();
    renderer.setAnimationLoop(null);
    renderer.dispose();
  };
  try {
    await start(screen, renderer, stop.signal);
  } catch (error) {
    close();
    throw error;
  }
  return close;
}

async function start(screen: HTMLElement, renderer: WebGLRenderer, signal: AbortSignal): Promise<void> {
  const [{ model: lamp }, ...models] = await Promise.all([LAMP, ...TABLE].map(({ id }) => loadGlb(id)));

  Object.assign(renderer, { toneMapping: NeutralToneMapping, toneMappingExposure: 1 });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const scene = new Scene();
  scene.background = new Color(DARK);
  scene.fog = new Fog(DARK, 2.05, 3.7);
  scene.environment = around(renderer);
  scene.environmentIntensity = 0.7;
  const floor = new Mesh(new PlaneGeometry(14, 14), new MeshStandardMaterial({ color: "#8a7a68", roughness: 0.95, envMapIntensity: 0.03 }));
  floor.material.envMap = scene.environment;
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  soften(floor.material);
  scene.add(floor, lamp);

  const soft = spot();
  const things: Thing[] = models.map((model, i) => {
    const { id, turn, scale, still = 0 } = TABLE[i];
    model.at(still);
    const body = new Group().add(model.model);
    body.rotation.y = turn;
    body.scale.setScalar(scale);
    // The box of a person comes from the bones.
    body.updateMatrixWorld(true);
    // On the table, also when its script has its middle at zero.
    body.position.y = -new Box3().setFromObject(body).min.y;
    const metals: MeshStandardMaterial[] = [];
    body.traverse((mesh) => {
      if (!(mesh instanceof Mesh)) return;
      mesh.castShadow = mesh.receiveShadow = true;
      dress(mesh.material, scene.environment!);
      if (mesh.material.metalness > 0.5) metals.push(mesh.material);
    });
    scene.add(body);
    body.updateMatrixWorld(true);
    const shadow = contact(body, soft);
    body.attach(shadow);
    const bone = model.model.getObjectByProperty("isBone", true) as Bone | undefined;
    const walk = bone ? { bone, from: bone.getWorldPosition(new Vector3()), shadow, at: shadow.getWorldPosition(new Vector3()) } : null;
    return { body, model, metals, walk, box: new Box3().setFromObject(model.model), link: screen.querySelector<HTMLAnchorElement>(`[data-object="${id}"]`)! };
  });

  // The head turns around the wrist, away from the bulb that the script gives it.
  const middle = (name: string) => new Box3().setFromObject(lamp.getObjectByName(name)!).getCenter(new Vector3());
  const wrist = middle("wrist");
  const rest = middle("bulb").sub(wrist);
  const reach = rest.length();
  rest.normalize();
  const head = new Group();
  head.position.copy(wrist);
  lamp.add(head);
  for (const name of HEAD) head.attach(lamp.getObjectByName(name)!);
  lamp.traverse((mesh) => {
    if (!(mesh instanceof Mesh)) return;
    mesh.castShadow = /foot|post|collar|hip/.test(mesh.name + mesh.parent!.name);
    mesh.material.envMap = scene.environment;
    mesh.material.envMapIntensity = mesh.material.metalness > 0.5 ? 2 : 1.7;
    // The bulb is so near that its light would wash out the colour of the arm.
    if (!/lower|upper/.test(mesh.name + mesh.parent!.name)) return;
    mesh.material = mesh.material.clone();
    mesh.material.color.multiplyScalar(0.55);
    mesh.material.envMapIntensity = 3;
  });
  head.getObjectByName("bulb")!.traverse((mesh) => {
    if (mesh instanceof Mesh) mesh.material = new MeshBasicMaterial({ color: new Color(4, 3.2, 2.2) });
  });

  const light = new SpotLight("#ffe6c8", 3.6, 0, 1.05, 0.9, 1);
  light.castShadow = true;
  light.shadow.mapSize.set(2048, 2048);
  light.shadow.radius = 4;
  light.shadow.bias = -0.0006;
  light.shadow.normalBias = 0.003;
  light.shadow.camera.near = 0.03;
  light.position.copy(rest).multiplyScalar(reach);
  light.target.position.copy(rest);
  const inside = new PointLight("#ffb96b", 0.045, 0.3, 2);
  inside.position.copy(rest).multiplyScalar(reach);
  head.add(light, light.target, inside);
  const camera = new PerspectiveCamera();
  const pace = new Pace(() => {
    light.shadow.mapSize.set(1024, 1024);
    light.shadow.map?.dispose();
    light.shadow.map = null;
    place();
  });
  const place = () => {
    const { clientWidth: width, clientHeight: height } = screen;
    const isNarrow = matchMedia(NARROW).matches;
    lamp.position.set(...flat(isNarrow ? LAMP.narrow : LAMP.at));
    things.forEach(({ body, link }, i) => {
      const { at, narrow } = TABLE[i];
      body.visible = !isNarrow || narrow !== undefined;
      link.hidden = !body.visible;
      [body.position.x, body.position.z] = (isNarrow && narrow) || at;
      // Where two links meet, the click is for the object in front.
      link.style.setProperty("--front", `${Math.round(100 * (1 + body.position.z))}`);
    });
    renderer.setPixelRatio(Math.min(devicePixelRatio, pace.isLight ? 1 : 2));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    if (isNarrow) {
      camera.fov = 30;
      camera.position.set(0, 0.5, 2);
      camera.lookAt(0, 0.33, 0);
    } else {
      // The same width of table for every screen, so that the words keep their place.
      camera.fov = (2 * Math.atan(Math.tan((12 * Math.PI) / 180) * Math.max(1, 1.6 / camera.aspect)) * 180) / Math.PI;
      camera.position.set(0, 0.4, 1.86);
      camera.lookAt(0.165, 0.225, 0);
      camera.setViewOffset(width, height, camera.aspect > 1.6 ? -(width - 1.6 * height) / 4 : 0, 0, width, height);
    }
    if (isNarrow) camera.clearViewOffset();
    // Less table takes less light, or every tap lights all of it.
    light.angle = isNarrow ? 0.7 : 1.05;
    camera.updateProjectionMatrix();
    scene.updateMatrixWorld(true);
    for (const thing of things) cover(thing, camera, width, height);
  };
  /** Puts every machine where it is some seconds after the picture of it. */
  const move = (second: number) => {
    things.forEach((thing, i) => {
      const { model, body, walk } = thing;
      if (!model.seconds) return;
      model.at((second + (TABLE[i].still ?? 0)) % model.seconds);
      if (!walk) return;
      const { x, z } = walk.bone.getWorldPosition(new Vector3());
      walk.shadow.position.copy(body.worldToLocal(new Vector3(x - walk.from.x, 0, z - walk.from.z).add(walk.at)));
      cover(thing, camera, screen.clientWidth, screen.clientHeight);
    });
  };

  const isStill = matchMedia("(prefers-reduced-motion: reduce)");
  /** Where the lamp looks, and where it is on its way to. */
  const now = new Vector3();
  const goal = new Vector3();
  const pivot = () => wrist.clone().add(lamp.position);
  /** Between the machines. */
  const home = () => (matchMedia(NARROW).matches ? new Vector3(-0.02, 0, 0) : new Vector3(0.3, 0, 0));

  const turn = new Quaternion();
  const aim = () => {
    const towards = now.clone().sub(pivot()).normalize();
    const down = new Vector3(0, -1, 0);
    const angle = down.angleTo(towards);
    if (angle > LIMIT) towards.copy(down).applyAxisAngle(down.clone().cross(towards).normalize(), LIMIT);
    head.quaternion.copy(turn.setFromUnitVectors(rest, towards));
    // What is in the light has more to show in its metal: the table around it is bright.
    for (const { body, metals } of things) {
      const near = Math.max(0, 1 - Math.hypot(body.position.x - now.x, body.position.z - now.z) / 0.32);
      for (const metal of metals) metal.envMapIntensity = 1.6 + 1.4 * near;
    }
    renderer.shadowMap.needsUpdate = true;
  };
  const draw = () => {
    aim();
    renderer.render(scene, camera);
  };

  let second = 0;
  let isSeen = true;
  let isRoundOver = false;
  /** The light stays with it, also when it walks. */
  let lit: Thing | null = null;
  let haste = HASTE;
  const step = (time: number) => {
    const passed = pace.passed(time);
    second += passed;
    move(second);
    if (lit) goal.copy(spotOf(lit));
    now.lerp(goal, 1 - Math.exp(-haste * passed));
    if (pace.isStuck) {
      isRoundOver = true;
      now.copy(goal);
      run();
    }
    draw();
  };
  const isMoving = () => !isStill.matches && !pace.isStuck;
  /** The machines work as long as somebody sees them. */
  const run = () => {
    pace.rest();
    renderer.setAnimationLoop(isSeen && isMoving() ? step : null);
  };
  const lookAt = (point: Vector3, thing: Thing | null = null) => {
    lit = thing;
    goal.copy(point);
    if (isMoving()) return;
    now.copy(goal);
    draw();
  };

  const ray = new Raycaster();
  const table = new Plane(new Vector3(0, 1, 0), 0);
  const wall = new Plane(new Vector3(0, 0, 1), 0.3);
  /** The place on the table under a point of the screen. Above the table it is the far end. */
  const under = ({ clientX, clientY }: PointerEvent): Vector3 => {
    const box = screen.getBoundingClientRect();
    ray.setFromCamera(new Vector2(((clientX - box.left) / box.width) * 2 - 1, 1 - ((clientY - box.top) / box.height) * 2), camera);
    const point = ray.ray.intersectPlane(table, new Vector3());
    const spot = point && point.z > -0.3 ? point : ray.ray.intersectPlane(wall, new Vector3())!;
    return spot.set(Math.min(Math.max(spot.x, lamp.position.x - 0.9), lamp.position.x + 0.45), 0, Math.min(spot.z, 0.45));
  };
  const spotOf = ({ body, walk }: Thing) => (walk ? walk.bone.getWorldPosition(new Vector3()) : body.position.clone()).setY(0);

  const heard = { signal, passive: true };
  /** Lights an object, which then says what a click does. */
  const show = (thing: Thing) => {
    for (const { link } of things) delete link.dataset.lit;
    thing.link.dataset.lit = "";
    lookAt(spotOf(thing), thing);
  };
  let next = 0;
  const goRound = () => {
    const there = things.filter(({ body }) => body.visible);
    if (next >= there.length || isRoundOver) {
      haste = HASTE;
      for (const { link } of things) delete link.dataset.lit;
      return lookAt(home());
    }
    if (!isStill.matches && isSeen && !document.hidden) show(there[next++]);
    timer = setTimeout(goRound, ROUND.stay);
  };
  let timer = setTimeout(() => {
    haste = ROUND.haste;
    goRound();
  }, ROUND.wait);
  const endRound = (event: Event) => {
    clearTimeout(timer);
    if (haste === HASTE) return;
    haste = HASTE;
    // A tap on what says "Open" has to open. A mouse shows the words of what is under it, and takes them along.
    const isTap = (event as PointerEvent).pointerType === "touch";
    for (const { link } of things) if (!isTap || !link.contains(event.target as Node)) delete link.dataset.lit;
  };
  signal.addEventListener("abort", () => clearTimeout(timer));
  for (const kind of ["pointermove", "pointerdown", "keydown", "wheel", "touchmove"]) addEventListener(kind, endRound, { ...heard, once: true, capture: true });
  // With less motion the light only goes where somebody asks: to a tap, a click or the focus.
  screen.addEventListener("pointermove", (event) => {
    if (isStill.matches) return;
    if (pace.retry()) run();
    lookAt(under(event));
  }, heard);
  screen.addEventListener("pointerdown", (event) => lookAt(under(event)), heard);
  for (const thing of things) {
    const { link } = thing;
    link.addEventListener("focus", () => link.matches(":focus-visible") && lookAt(spotOf(thing), thing), heard);
    // A finger has no way to look first, so its first tap lights the object, and the second one opens it.
    link.addEventListener("click", (event) => {
      if ((event as PointerEvent).pointerType !== "touch" || link.dataset.lit !== undefined) return;
      event.preventDefault();
      show(thing);
    }, { signal });
  }
  const size = new ResizeObserver(() => {
    const wasHome = now.lengthSq() === 0 || now.distanceTo(home()) < 0.001;
    place();
    if (wasHome) goal.copy(now.copy(home()));
    draw();
  });
  size.observe(screen);
  signal.addEventListener("abort", () => size.disconnect());
  const sight = new IntersectionObserver((seen) => {
    const { isIntersecting } = seen.at(-1)!;
    isSeen = isIntersecting;
    run();
  });
  sight.observe(screen);
  signal.addEventListener("abort", () => sight.disconnect());
  isStill.addEventListener("change", () => (run(), lookAt(goal.clone())), { signal });

  place();
  now.copy(home());
  goal.copy(now);
  await renderer.compileAsync(scene, camera);
  draw();
  screen.dataset.live = "";
}

const flat = ([x, z]: readonly [number, number]): [number, number, number] => [x, 0, z];

/** Puts a link over the object that it opens. */
function cover({ link, box: { min, max }, body, walk }: Thing, camera: PerspectiveCamera, width: number, height: number): void {
  const [xs, ys]: [number[], number[]] = [[], []];
  const { x: along, z: away } = walk ? walk.bone.getWorldPosition(new Vector3()).sub(walk.from) : body.position;
  for (const x of [min.x, max.x]) for (const y of [min.y, max.y]) for (const z of [min.z, max.z]) {
    const seen = new Vector3(x + along, y, z + away).project(camera);
    xs.push(((seen.x + 1) / 2) * width);
    ys.push(((1 - seen.y) / 2) * height);
  }
  const [left, top] = [Math.min(...xs), Math.min(...ys)];
  link.style.setProperty("--left", `${left}px`);
  Object.assign(link.style, { left: `${left}px`, top: `${top}px`, width: `${Math.max(...xs) - left}px`, height: `${Math.max(...ys) - top}px` });
}
