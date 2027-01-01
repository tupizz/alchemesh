/** The workshop at night. The lamp comes on, the machines start, and the page takes the camera from one to the next. */
import { Color, CustomToneMapping, DirectionalLight, Fog, MathUtils, PCFShadowMap, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from "three";
import { ALONE, Film } from "./film.ts";
import { loadGlb, type Model } from "./glb.ts";
import { Lamp } from "./lamp.ts";
import { around, keepColors, spot } from "./light.ts";
import { follow } from "./links.ts";
import { Machine } from "./machines.ts";
import { Pace } from "./pace.ts";
import { DARK, table, window as townAtNight } from "./room.ts";
import { between, near, type Shot, START, travel, whole } from "./shots.ts";
import { STATIONS } from "./stations.ts";
import { LAMP, NARROW, TABLE } from "./table.ts";

/** How fast the lamp follows, and the camera, for each second. */
const HASTE = { lamp: 9, camera: 7, turn: 9 };
/** The seconds of the opening. Each machine starts a little after the one before. */
const OPENING = { lamp: [0.3, 1.3], camera: [0.2, 3.5], machines: 1, after: 0.35, start: 0.9 } as const;
/** How much of a phone the machine has, above the words. The same as in the styles. */
const UPPER = 0.46;
/** More than this is not seen in the dark, and costs much. */
const SHARP = 1.5;

export interface Tour {
  /** Puts a machine that was made with other numbers in its place. */
  replace(id: string, model: Model): void;
  close(): void;
}

/** Whether the processor draws the pictures. Most browsers only say so by the name of what draws. */
function isDrawnByHand(context: WebGL2RenderingContext): boolean {
  const names = context.getExtension("WEBGL_debug_renderer_info");
  return /llvmpipe|softpipe|swiftshader|software|basic render/i.test(String(context.getParameter(names ? names.UNMASKED_RENDERER_WEBGL : context.RENDERER)));
}

/** Shows the scene when it is ready. Fails without WebGL. */
export async function openTour(root: HTMLElement, signal: AbortSignal): Promise<Tour> {
  const canvas = root.querySelector("canvas")!;
  const wish: WebGLContextAttributes = { antialias: true, powerPreference: "high-performance" };
  // The first one can fail without a graphics card. There the scene is light from the start, because one picture with everything takes seconds.
  const strong = canvas.getContext("webgl2", { ...wish, failIfMajorPerformanceCaveat: true });
  const context = strong ?? canvas.getContext("webgl2", wish);
  if (!context) throw new Error("This browser has no WebGL.");
  const renderer = new WebGLRenderer({ canvas, context });
  const stop = new AbortController();
  signal.addEventListener("abort", () => stop.abort(), { once: true });
  const close = () => {
    stop.abort();
    renderer.setAnimationLoop(null);
    renderer.dispose();
  };
  try {
    return { replace: await start(root, renderer, strong === null || isDrawnByHand(context), stop.signal), close };
  } catch (error) {
    close();
    throw error;
  }
}

async function start(root: HTMLElement, renderer: WebGLRenderer, isWeak: boolean, signal: AbortSignal): Promise<Tour["replace"]> {
  const page = root.closest("main")!;
  const view = renderer.domElement.parentElement!;
  const [lampFile, ...models] = await Promise.all([LAMP, ...TABLE].map(({ id }) => loadGlb(id, signal)));

  keepColors();
  renderer.toneMapping = CustomToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const scene = new Scene();
  scene.background = new Color(DARK);
  scene.fog = new Fog(DARK, 1.9, 4.2);
  scene.environment = around(renderer);
  const narrow = matchMedia(NARROW);
  const isStill = matchMedia("(prefers-reduced-motion: reduce)");
  const wood = table(scene);
  townAtNight(scene);
  const lamp = new Lamp(lampFile.model, narrow.matches ? 90 : 260, Math.min(devicePixelRatio, SHARP));
  const soft = spot();
  const machines = models.map((model, i) => new Machine(TABLE[i], model, root.querySelector<HTMLAnchorElement>(`[data-object="${TABLE[i].id}"]`)!, soft));
  const sun = (color: string, bright: number, x: number, y: number, z: number) => {
    const light = new DirectionalLight(color, bright);
    light.position.set(x, y, z);
    scene.add(light);
    return light;
  };
  sun("#7ea6ff", 0.7, 2.4, 1.6, -2.6);
  sun("#9db8ff", 0.16, -3, 2, 2);
  const key = sun("#ffcf9a", 0, 0.6, 1.5, 2.2);
  scene.add(lamp.model, ...machines.map(({ body }) => body));
  scene.traverse((one) => "isLight" in one && one.layers.enable(ALONE));

  const camera = new PerspectiveCamera(30, 1, 0.02, 20);
  let film: Film | null = narrow.matches || isWeak ? null : new Film(renderer);
  wood.isMirror = !narrow.matches && !isWeak;
  if (isWeak) lamp.lighten();
  const pace = new Pace(() => {
    lamp.lighten();
    film?.dispose();
    film = null;
    wood.isMirror = false;
    place();
  }, isWeak);

  /** Where the camera stands for each part of the page, and how far down that part is. */
  let shots: Shot[] = [];
  let stops: number[] = [];
  /** The parts without a machine, which go over the scene: where they start, and where the table is seen again. */
  const cover = root.querySelector<HTMLElement>("[data-cover]")!;
  let covers = { top: 0, bottom: 0 };
  let [width, height] = [1, 1];
  const place = () => {
    ({ clientWidth: width, clientHeight: height } = view);
    const isNarrow = narrow.matches;
    const [x, z] = isNarrow ? LAMP.narrow : LAMP.at;
    lamp.model.position.set(x, 0, z);
    lamp.angle = isNarrow ? 0.7 : 0.92;
    lamp.model.updateMatrixWorld(true);
    for (const machine of machines) machine.put(isNarrow);
    const sharp = Math.min(devicePixelRatio, pace.isLight ? 1 : SHARP);
    renderer.setPixelRatio(sharp);
    renderer.setSize(width, height, false);
    film?.size(Math.round(width * sharp), Math.round(height * sharp));
    wood.size(width, height);
    camera.aspect = width / height;
    shots = [whole(isNarrow, camera.aspect), ...STATIONS.map(({ id }) => near(id, isNarrow, camera.aspect))];
    // The page ends where it began.
    shots.push(shots[0]);
    measure();
  };
  const measure = () => {
    const isNarrow = narrow.matches;
    covers = { top: cover.offsetTop, bottom: cover.offsetTop + cover.offsetHeight };
    const articles = [...root.querySelectorAll<HTMLElement>("[data-station]")];
    stops = [0, ...articles.map(({ offsetTop, offsetHeight }) => (isNarrow ? offsetTop - height * UPPER : offsetTop + (offsetHeight - height) / 2)), covers.bottom];
  };
  /** Whether the reader is nearer to the end of the page than to the last machine. */
  const isAtEnd = () => page.scrollTop + height / 2 > (covers.top + covers.bottom) / 2;
  const isCovered = () => covers.top <= page.scrollTop && covers.bottom >= page.scrollTop + height;
  /** How much light is left while the next part comes over the scene. */
  const left = (): number => {
    if (!isMoving()) return 1;
    const tall = narrow.matches && !isAtEnd() ? height * UPPER : height;
    const hidden = Math.min(covers.bottom - page.scrollTop, tall) - Math.max(covers.top - page.scrollTop, 0);
    return 1 - MathUtils.smoothstep(hidden / tall, 0.1, 0.9);
  };
  /** How many parts of the page the reader has come down. */
  const down = (): number => {
    const top = page.scrollTop;
    const i = stops.findLastIndex((stop) => stop <= top);
    if (i < 0) return 0;
    if (i === stops.length - 1) return i;
    // No camera goes from the last machine to the end. It is there when the table is seen again.
    if (i === STATIONS.length) return isAtEnd() ? i + 1 : i;
    return i + (top - stops[i]) / (stops[i + 1] - stops[i]);
  };

  let seconds = 0;
  let isSeen = true;
  /** Seconds since the lamp comes on. Somebody who arrives in the middle of the page, or wants less motion, sees all of it at once. */
  let since = 0;
  const skip = () => (since = 60);
  let at = 0;
  /** Where the lamp looks on the first screen, and where it is on its way to. */
  const now = new Vector3();
  const goal = new Vector3();
  let lit: Machine | null = null;
  let haste = HASTE.lamp;
  const turns = new Map<Machine, number>();

  const isMoving = () => !isStill.matches && !pace.isStuck;

  /** The camera walks along with somebody who walks. */
  const shotOf = (i: number): Shot => {
    if (i > STATIONS.length) return { ...shots[i], look: now };
    const shot = shots[i];
    const { spot, body } = machines.find(({ standing }) => standing.id === STATIONS[i - 1].id)!;
    const gone = spot.sub(body.position).setY(0);
    return { ...shot, eye: shot.eye.clone().add(gone), at: shot.at.clone().add(gone), look: shot.look.clone().add(gone) };
  };

  const draw = () => {
    const part = Math.min(Math.floor(at), shots.length - 1);
    const way = travel(at - part);
    const table = { ...shots[0], look: now };
    const from = part ? shotOf(part) : table;
    const shot = way ? between(from, shotOf(part + 1), way) : from;
    // The opening: dark, then the lamp, then the machines.
    const on = MathUtils.smoothstep(since, ...OPENING.lamp) * left();
    const back = 1 - MathUtils.smootherstep(since, ...OPENING.camera);
    camera.position.copy(shot.eye).addScaledVector(START, back * Math.max(0, 1 - at));
    camera.fov = shot.fov;
    camera.lookAt(shot.at);
    const [right, up] = shot.aside;
    camera.setViewOffset(width, height, -right * width, up * height, width, height);
    camera.updateMatrixWorld();
    lamp.aim(shot.look);
    // Close to a machine the light in the air would lie over it.
    lamp.shine(on, shot.power, shot.blur ? 0.35 : 0.7, seconds);
    key.intensity = 0.55 * on * shot.fill;
    scene.environmentIntensity = 0.16 + 0.55 * on * shot.fill;
    machines.forEach((machine, i) => machine.light(MathUtils.smoothstep(since - OPENING.machines - i * OPENING.after, 0, OPENING.start)));

    const nearest = Math.round(at);
    const machine = machines.find(({ standing }) => standing.id === STATIONS[MathUtils.clamp(nearest - 1, 0, STATIONS.length - 1)].id)!;
    renderer.shadowMap.needsUpdate = true;
    // The mirror comes first: it is the only one that draws everything, which the shadows need.
    wood.mirror(renderer, scene, camera);
    if (film) film.draw(scene, camera, machine.body, camera.position.distanceTo(shot.at), shot.blur);
    else renderer.render(scene, camera);

    if (at < 1) for (const one of machines) one.cover(camera, width, height);
    root.toggleAttribute("data-away", at > 0.05 && at < STATIONS.length + 0.95);
    const shows = (Math.abs(at - nearest) < 0.1 && STATIONS[nearest - 1]?.id) || "";
    if (root.dataset.shows !== shows) root.dataset.shows = shows;
  };

  const step = (time: number) => {
    const passed = pace.passed(time);
    const near = (haste: number) => 1 - Math.exp(-haste * passed);
    seconds += passed;
    since += passed;
    machines.forEach((machine, i) => {
      machine.speed = MathUtils.smoothstep(since - OPENING.machines - i * OPENING.after, 0, OPENING.start);
      const goal = turns.get(machine) ?? 0;
      machine.turned += (goal - machine.turned) * near(HASTE.turn);
      machine.work(passed);
    });
    if (lit) goal.copy(lit.spot);
    now.lerp(goal, near(haste));
    at += (down() - at) * near(HASTE.camera);
    if (Math.abs(down() - at) < 0.0005) at = down();
    if (pace.isStuck) return rest();
    draw();
  };
  /** One picture of how things are, without a way there. */
  const rest = () => {
    run();
    skip();
    now.copy(goal);
    for (const machine of machines) {
      machine.turned = turns.get(machine) ?? 0;
      machine.stand();
    }
    // From one picture to the next, and none on the way.
    at = Math.round(down());
    draw();
  };
  const run = () => {
    pace.rest();
    renderer.setAnimationLoop(isSeen && isMoving() ? step : null);
  };
  /** For a change that somebody made. */
  const show = () => isMoving() || rest();
  /** Somebody is there, so what was slow can be over. */
  const wake = () => {
    if (pace.retry()) run();
  };

  const heard = { signal, passive: true };
  const onScroll = () => {
    // On a phone the words go by under the picture, which gets shorter as they come.
    const top = stops[1] + height * UPPER - page.scrollTop;
    view.style.setProperty("--low", `${narrow.matches && !isAtEnd() ? Math.max(height * UPPER, Math.min(height, top)) : height}px`);
    if (isSeen === isCovered()) {
      isSeen = !isSeen;
      if (isMoving()) at = down();
      run();
    }
    if (!isMoving() && Math.round(down()) !== at) rest();
  };
  page.addEventListener("scroll", onScroll, heard);

  // A hand turns the machine that it is at.
  let hand: number | null = null;
  const { domElement: canvas } = renderer;
  canvas.addEventListener("pointerdown", (event) => {
    hand = event.clientX;
    canvas.setPointerCapture(event.pointerId);
  }, heard);
  canvas.addEventListener("pointermove", ({ clientX }) => {
    const machine = machines.find(({ standing }) => standing.id === root.dataset.shows);
    if (hand === null || !machine) return;
    wake();
    turns.set(machine, (turns.get(machine) ?? 0) + (clientX - hand) * 0.009);
    hand = clientX;
    show();
  }, heard);
  for (const end of ["pointerup", "pointercancel"] as const) canvas.addEventListener(end, () => (hand = null), heard);

  /** Between the machines. */
  const home = () => shots[0].look;
  const size = new ResizeObserver(() => {
    const wasHome = now.lengthSq() === 0 || now.distanceTo(home()) < 0.001;
    place();
    if (wasHome) goal.copy(now.copy(home()));
    onScroll();
    if (isMoving()) draw();
    else rest();
  });
  // A picture that loads, or other commands, make what is over the scene higher.
  const parts = new ResizeObserver(() => {
    measure();
    onScroll();
  });
  signal.addEventListener("abort", () => {
    size.disconnect();
    parts.disconnect();
    film?.dispose();
  });
  isStill.addEventListener("change", () => (run(), show()), { signal });

  place();
  goal.copy(now.copy(home()));
  at = isStill.matches ? Math.round(down()) : down();
  if (isStill.matches || at) skip();
  else for (const machine of machines) machine.speed = 0;
  await (film ? film.prepare(scene, camera) : renderer.compileAsync(scene, camera));
  if (signal.aborted) throw new Error("The page is gone.");
  onScroll();
  draw();
  root.dataset.live = "";
  run();
  size.observe(view);
  parts.observe(cover);
  follow({
    screen: root.querySelector<HTMLElement>("[data-first]")!,
    machines,
    camera,
    left: lamp.model.position,
    signal,
    isStill: () => isStill.matches,
    isStuck: () => pace.isStuck,
    isSeen: () => isSeen && down() < 0.5,
    wake,
    home,
    lookAt(point, machine = null, isSlow = false) {
      lit = machine;
      haste = isSlow ? 3.5 : HASTE.lamp;
      goal.copy(point);
      show();
    },
    // The lamp goes round when the opening is over.
    wait: isStill.matches || at ? 0 : OPENING.camera[1] * 1000,
  });

  return (id, model) => {
    machines.find(({ standing }) => standing.id === id)!.replace(model);
    show();
  };
}
