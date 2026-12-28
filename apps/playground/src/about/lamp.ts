/** The table of the first screen: a lamp that turns to the pointer, the finger or the focus, and lights what stands there. */
import {
  Box3, Color, Fog, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, NeutralToneMapping, PCFShadowMap, PerspectiveCamera, Plane, PlaneGeometry, PointLight, Quaternion, Raycaster, Scene, SpotLight,
  Vector2, Vector3, WebGLRenderer,
} from "three";
import { loadGlb } from "./glb.ts";
import { around, contact, dress, soften, spot } from "./light.ts";
import { LAMP, NARROW, TABLE } from "./table.ts";

const DARK = "#0b0b0c";
/** As in the script of the lamp. */
const LIMIT = (75 * Math.PI) / 180;
const HEAD = ["wrist", "shade", "socket", "bulb"];
/** How fast the lamp follows, for each second. */
const HASTE = 9;
/**
 * Each picture is work that the rest of the page waits for. When some in a row are slow, the lamp goes everywhere at once for a while.
 * In seconds: from where on a picture is slow, how long they take together, and how long until the lamp tries again. One slow picture alone is nothing.
 */
const SLOW = { each: 0.05, pictures: 3, together: 0.4, rest: 3 };
/** While nobody moves the lamp goes once from object to object. In milliseconds: until the first one, and at each. */
const ROUND = { wait: 2200, stay: 2600, haste: 3.5 };

interface Thing {
  body: Group;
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
  const [lamp, ...bodies] = await Promise.all([LAMP, ...TABLE].map(({ id }) => loadGlb(id)));

  Object.assign(renderer, { toneMapping: NeutralToneMapping, toneMappingExposure: 1 });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const scene = new Scene();
  scene.background = new Color(DARK);
  scene.fog = new Fog(DARK, 1.7, 3.3);
  scene.environment = around(renderer);
  scene.environmentIntensity = 0.5;
  const floor = new Mesh(new PlaneGeometry(14, 14), new MeshStandardMaterial({ color: "#8a7a68", roughness: 0.95, envMapIntensity: 0.03 }));
  floor.material.envMap = scene.environment;
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  soften(floor.material);
  scene.add(floor, lamp);

  const soft = spot();
  const things: Thing[] = bodies.map((model, i) => {
    const { id, turn, scale } = TABLE[i];
    const body = new Group().add(model);
    body.rotation.y = turn;
    body.scale.setScalar(scale);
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
    body.attach(contact(body, soft));
    return { body, metals, link: screen.querySelector<HTMLAnchorElement>(`[data-object="${id}"]`)! };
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

  const light = new SpotLight("#ffe6c8", 2.5, 0, 1.05, 0.9, 1);
  light.castShadow = true;
  light.shadow.mapSize.set(2048, 2048);
  light.shadow.radius = 4;
  light.shadow.bias = -0.0006;
  light.shadow.normalBias = 0.003;
  light.shadow.camera.near = 0.03;
  light.position.copy(rest).multiplyScalar(reach);
  light.target.position.copy(rest);
  const inside = new PointLight("#ffb96b", 0.045, 0.3, 2);
  inside.position.copy(rest).multiplyScalar(reach + 0.03);
  head.add(light, light.target, inside);
  const camera = new PerspectiveCamera();
  const place = () => {
    const { clientWidth: width, clientHeight: height } = screen;
    const isNarrow = matchMedia(NARROW).matches;
    lamp.position.set(...flat(isNarrow ? LAMP.narrow : LAMP.at));
    things.forEach(({ body, link }, i) => {
      const { at, narrow } = TABLE[i];
      body.visible = !isNarrow || narrow !== undefined;
      link.hidden = !body.visible;
      [body.position.x, , body.position.z] = flat((isNarrow && narrow) || at);
    });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    if (isNarrow) {
      camera.fov = 36;
      camera.position.set(-0.04, 0.46, 1.62);
      camera.lookAt(-0.03, 0.36, 0);
    } else {
      // The same width of table for every screen, so that the words keep their place.
      camera.fov = (2 * Math.atan(Math.tan((13 * Math.PI) / 180) * Math.max(1, 1.6 / camera.aspect)) * 180) / Math.PI;
      camera.position.set(-0.02, 0.35, 1.5);
      camera.lookAt(0.06, 0.215, 0);
      camera.setViewOffset(width, height, camera.aspect > 1.6 ? -(width - 1.6 * height) / 4 : 0, 0, width, height);
    }
    if (isNarrow) camera.clearViewOffset();
    // Less table takes less light, or every tap lights all of it.
    light.angle = isNarrow ? 0.7 : 1.05;
    camera.updateProjectionMatrix();
    scene.updateMatrixWorld(true);
    for (const { body, link } of things) if (body.visible) cover(link, body, camera, width, height);
  };

  const isStill = matchMedia("(prefers-reduced-motion: reduce)");
  /** Where the lamp looks, and where it is on its way to. */
  const now = new Vector3();
  const goal = new Vector3();
  const pivot = () => wrist.clone().add(lamp.position);
  const home = () => {
    if (matchMedia(NARROW).matches) return new Vector3(-0.07, 0, 0.07);
    const from = pivot();
    return from.addScaledVector(rest, -from.y / rest.y);
  };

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

  let last = 0;
  let haste = HASTE;
  /** The slow pictures in a row. */
  let slow = { pictures: 0, seconds: 0 };
  let restsUntil = 0;
  let isRoundOver = false;
  const step = (time: number) => {
    const isGoing = last > 0;
    const passed = isGoing ? (time - last) / 1000 : 1 / 60;
    last = time;
    if (isGoing) slow = passed > SLOW.each ? { pictures: slow.pictures + 1, seconds: slow.seconds + passed } : { pictures: 0, seconds: 0 };
    const isSlow = slow.pictures >= SLOW.pictures && slow.seconds > SLOW.together;
    if (isSlow) {
      slow = { pictures: 0, seconds: 0 };
      restsUntil = performance.now() + SLOW.rest * 1000;
      isRoundOver = true;
    }
    now.lerp(goal, 1 - Math.exp(-haste * passed));
    if (now.distanceTo(goal) < 0.0004 || isSlow) {
      now.copy(goal);
      renderer.setAnimationLoop(null);
      last = 0;
    }
    draw();
  };
  const lookAt = (point: Vector3) => {
    goal.copy(point);
    if (!isStill.matches && performance.now() >= restsUntil) return renderer.setAnimationLoop(step);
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
    return spot.set(Math.min(Math.max(spot.x, lamp.position.x - 0.75), lamp.position.x + 0.45), 0, Math.min(spot.z, 0.45));
  };
  const spotOf = ({ body }: Thing) => new Vector3(body.position.x, 0, body.position.z);

  const heard = { signal, passive: true };
  /** Lights an object, which then says what a click does. */
  const show = (thing: Thing) => {
    for (const { link } of things) delete link.dataset.lit;
    thing.link.dataset.lit = "";
    lookAt(spotOf(thing));
  };
  let isSeen = true;
  const sight = new IntersectionObserver(([{ isIntersecting }]) => (isSeen = isIntersecting));
  sight.observe(screen);
  signal.addEventListener("abort", () => sight.disconnect());
  let next = 0;
  const goRound = () => {
    const thing = things.filter(({ body }) => body.visible)[next];
    if (!thing || isRoundOver) {
      haste = HASTE;
      for (const { link } of things) delete link.dataset.lit;
      return lookAt(home());
    }
    if (!isStill.matches && isSeen && !document.hidden) {
      show(thing);
      next++;
    }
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
  screen.addEventListener("pointermove", (event) => (isStill.matches ? undefined : lookAt(under(event))), heard);
  screen.addEventListener("pointerdown", (event) => lookAt(under(event)), heard);
  for (const thing of things) {
    const { link } = thing;
    link.addEventListener("focus", () => link.matches(":focus-visible") && lookAt(spotOf(thing)), heard);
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
  isStill.addEventListener("change", () => lookAt(goal.clone()), { signal });

  place();
  now.copy(home());
  goal.copy(now);
  await renderer.compileAsync(scene, camera);
  draw();
  screen.dataset.live = "";
}

const flat = ([x, z]: readonly [number, number]): [number, number, number] => [x, 0, z];

/** Puts a link over the object that it opens. */
function cover(link: HTMLElement, body: Group, camera: PerspectiveCamera, width: number, height: number): void {
  const { min, max } = new Box3().setFromObject(body.children[0]);
  const [xs, ys]: [number[], number[]] = [[], []];
  for (const x of [min.x, max.x]) for (const y of [min.y, max.y]) for (const z of [min.z, max.z]) {
    const seen = new Vector3(x, y, z).project(camera);
    xs.push(((seen.x + 1) / 2) * width);
    ys.push(((1 - seen.y) / 2) * height);
  }
  const [left, top] = [Math.min(...xs), Math.min(...ys)];
  link.style.setProperty("--left", `${left}px`);
  Object.assign(link.style, { left: `${left}px`, top: `${top}px`, width: `${Math.max(...xs) - left}px`, height: `${Math.max(...ys) - top}px` });
}
