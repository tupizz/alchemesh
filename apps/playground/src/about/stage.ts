/** The object in the hands of the reader: the file from the build first, and the engine as soon as a number changes. */
import {
  Box3, BufferAttribute, BufferGeometry, Color, Group, Matrix4, Mesh, MeshStandardMaterial, NeutralToneMapping, type Object3D, PCFShadowMap, PerspectiveCamera, PlaneGeometry, Scene, SpotLight, Vector3, WebGLRenderer,
} from "three";
import { Engine } from "../engine/engine.ts";
import type { Format, Geometry, Scene as Made } from "../engine/types.ts";
import { fetchGlb, readGlb } from "./glb.ts";
import { around, contact, dress, fade, soften, spot } from "./light.ts";

const DARK = "#0b0b0c";
/** The largest side of each object on the stage, in metres, before a number changes. */
const SIZE = 0.27;
const LIGHT = 4;
/** How fast the light comes back and the object turns, for each second. */
const HASTE = 9;

export interface Stage {
  /** Shows an object as its script was written, then gets the file of the next one. */
  show(id: string, turn: number, next?: string): void;
  /** Shows the same object with other numbers. Says what is wrong, if anything is. */
  change(script: string): Promise<string | null>;
  save(script: string, format: Format): Promise<Uint8Array<ArrayBuffer>>;
  close(): void;
}

/** Fails without WebGL. */
export function openStage(frame: HTMLElement): Stage {
  const canvas = frame.querySelector("canvas")!;
  const context = canvas.getContext("webgl2", { antialias: true });
  if (!context) throw new Error("This browser has no WebGL.");
  const renderer = new WebGLRenderer({ canvas, context });
  Object.assign(renderer, { toneMapping: NeutralToneMapping });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  const stop = new AbortController();
  const isStill = matchMedia("(prefers-reduced-motion: reduce)");

  const scene = new Scene();
  scene.background = new Color(DARK);
  const room = around(renderer);
  const floor = new Mesh(new PlaneGeometry(0.56, 0.56), new MeshStandardMaterial({ color: "#8a7a68", roughness: 0.95, envMap: room, envMapIntensity: 0.03, transparent: true, depthWrite: false }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  // The table ends in the dark before the picture does, on every side.
  floor.material.map = fade([[0, 1], [0.4, 0.95], [0.6, 0.6], [0.8, 0.2], [1, 0]], 255);
  floor.renderOrder = -1;
  soften(floor.material);
  const light = new SpotLight("#ffe6c8", LIGHT, 0, 0.33, 1, 0);
  light.position.set(-0.45, 1.05, 0.3);
  light.castShadow = true;
  light.shadow.mapSize.set(2048, 2048);
  Object.assign(light.shadow, { radius: 4, bias: -0.0006, normalBias: 0.003 });
  light.shadow.camera.near = 0.1;
  const holder = new Group();
  scene.add(floor, light, light.target, holder);

  const camera = new PerspectiveCamera(26);
  camera.position.set(0, 0.42, 1.12);
  camera.lookAt(0, 0.115, 0);

  let turn = 0;
  let goal = 0;
  let last = 0;
  const step = (time: number) => {
    const near = 1 - Math.exp(-HASTE * (last ? (time - last) / 1000 : 1 / 60));
    last = time;
    light.intensity += (LIGHT - light.intensity) * near;
    turn += (goal - turn) * near;
    if (isStill.matches || (Math.abs(goal - turn) < 0.0005 && LIGHT - light.intensity < 0.01)) {
      [turn, light.intensity, last] = [goal, LIGHT, 0];
      renderer.setAnimationLoop(null);
    }
    holder.rotation.y = turn;
    renderer.shadowMap.needsUpdate = true;
    renderer.render(scene, camera);
  };
  const draw = () => renderer.setAnimationLoop(step);

  const soft = spot();
  let scale = 1;
  const middle = new Vector3();
  /** Puts the object, in metres and with Y up, on the table. */
  const put = (model: Group) => {
    const box = new Box3().setFromObject(model);
    // Another object has a size of its own.
    if (placed !== shown) {
      placed = shown;
      scale = SIZE / Math.max(...box.getSize(new Vector3()).toArray());
      box.getCenter(middle);
    }
    const body = new Group().add(model);
    // A number moves one side of the object, not all of it.
    model.position.sub(new Vector3(middle.x, box.min.y, middle.z));
    body.scale.setScalar(scale);
    body.traverse((mesh) => {
      if (!(mesh instanceof Mesh)) return;
      mesh.castShadow = mesh.receiveShadow = true;
      dress(mesh.material, room);
      if (mesh.material.metalness > 0.5) mesh.material.envMapIntensity = 2.6;
    });
    holder.children.forEach(free);
    holder.clear();
    holder.rotation.y = 0;
    holder.add(body);
    body.updateWorldMatrix(true, true);
    holder.attach(contact(body, soft));
    draw();
  };

  const engine = new Engine(() => {});
  /** What the last scene of the engine has. It does not send that again. */
  let known = new Map<string, Geometry>();
  /** The object on the stage. */
  let shown = "";
  /** Counts the changes of object. What comes late for an earlier one is not shown. */
  let visit = 0;
  /** Settles when the file of the object is on the stage, or did not arrive. */
  let arrived = Promise.resolve();
  /** The file of the object that comes next, so a large one is there in time on a slow network. */
  let ahead: { id: string; file: Promise<ArrayBuffer> } | null = null;
  /** The object that gave the scale. */
  let placed = "";

  const size = new ResizeObserver(() => {
    const { clientWidth: width, clientHeight: height } = frame;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    // The same width of table on a tall screen.
    camera.fov = (2 * Math.atan(Math.tan((13 * Math.PI) / 180) * Math.max(1, 1.05 / camera.aspect)) * 180) / Math.PI;
    camera.updateProjectionMatrix();
    draw();
  });
  size.observe(frame);

  let from: number | null = null;
  const heard = { signal: stop.signal };
  canvas.addEventListener("pointerdown", (event) => {
    from = event.clientX;
    canvas.setPointerCapture(event.pointerId);
  }, heard);
  canvas.addEventListener("pointermove", ({ clientX }) => {
    if (from === null) return;
    goal += (clientX - from) * 0.009;
    from = clientX;
    draw();
  }, heard);
  for (const end of ["pointerup", "pointercancel"] as const) canvas.addEventListener(end, () => (from = null), heard);

  const run = async (script: string): Promise<Made | string | null> => {
    const made = await engine.run(script, { isNew: true });
    if (made === null) return null;
    if (!made.ok) return made.message;
    const all = new Map([...known, ...made.geometries.map((geometry) => [geometry.id, geometry] as const)]);
    known = new Map(made.parts.map(({ geometry }) => [geometry, all.get(geometry)!]));
    return made;
  };

  return {
    show(id, at, next) {
      if (shown === id) return;
      shown = id;
      goal = at;
      const mine = ++visit;
      delete frame.dataset.made;
      const file = ahead?.id === id ? ahead.file.catch(() => fetchGlb(id)) : fetchGlb(id);
      arrived = file.then(readGlb).then(
        (model) => {
          if (visit !== mine || stop.signal.aborted) return;
          turn = goal - (isStill.matches ? 0 : 0.5);
          // The light goes out for the change.
          light.intensity = 0;
          put(model);
          frame.dataset.shows = id;
          if (!next) return;
          ahead = { id: next, file: fetchGlb(next) };
          // Whoever needs it asks again.
          ahead.file.catch(() => {});
        },
        (reason) => console.info("An object did not arrive:", reason),
      );
    },
    async change(script) {
      const mine = visit;
      const made = await run(script);
      if (typeof made === "string") return made;
      if (!made) return null;
      const changed = model(made, known);
      // The file gives the scale, and may come after the engine is ready.
      await arrived;
      if (visit === mine && !stop.signal.aborted) {
        put(changed);
        frame.dataset.made = script;
      }
      return null;
    },
    async save(script, format) {
      const made = await run(script);
      if (typeof made === "string") throw new Error(made);
      return engine.export(format);
    },
    close() {
      stop.abort();
      size.disconnect();
      engine.dispose();
      renderer.setAnimationLoop(null);
      renderer.dispose();
    },
  };
}

/** The scene of the engine, in metres and with Y up. */
function model({ parts, unit }: Made, geometries: Map<string, Geometry>): Group {
  const group = new Group();
  group.rotation.x = -Math.PI / 2;
  group.scale.setScalar(unit === "mm" ? 0.001 : 1);
  for (const { geometry: id, matrices } of parts) {
    const { positions, normals, indices, colors, groups, materials } = geometries.get(id)!;
    const geometry = new BufferGeometry().setAttribute("position", new BufferAttribute(positions, 3)).setAttribute("normal", new BufferAttribute(normals, 3)).setIndex(new BufferAttribute(indices, 1));
    if (colors) geometry.setAttribute("color", new BufferAttribute(colors, 4));
    for (const { start, count, material } of groups) {
      const { color, metallic, roughness, emissive } = materials[material];
      // One mesh for each material, as in the file.
      const piece = geometry.clone().setIndex(new BufferAttribute(indices.slice(start, start + count), 1));
      const look = new MeshStandardMaterial({ color: new Color(...color), metalness: metallic, roughness, emissive: new Color(...emissive), vertexColors: colors !== null });
      for (const matrix of matrices) {
        const mesh = new Mesh(piece, look);
        new Matrix4().fromArray(matrix).decompose(mesh.position, mesh.quaternion, mesh.scale);
        group.add(mesh);
      }
    }
  }
  return new Group().add(group);
}

function free(old: Object3D): void {
  old.traverse((mesh) => {
    if (!(mesh instanceof Mesh)) return;
    mesh.geometry.dispose();
    mesh.material.dispose();
  });
}
