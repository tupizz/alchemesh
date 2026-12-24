/**
 * The 3D view. It takes the parts of a scene and knows nothing about scripts, panels or React.
 */
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  EdgesGeometry,
  Group,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  NeutralToneMapping,
  NoToneMapping,
  type Object3D,
  PCFShadowMap,
  PMREMGenerator,
  Quaternion,
  Raycaster,
  Scene as ThreeScene,
  type Texture,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import type { Geometry, Part } from "../engine/types.ts";
import { TurntableCamera, type ViewName } from "./camera.ts";
import { ContactShadow } from "./contact-shadow.ts";
import { Grid } from "./grid.ts";
import { Materials, type Shading } from "./materials.ts";
import { navigate } from "./navigation.ts";
import { OUTLINED, Outline } from "./outline.ts";

export type { Shading, ViewName };

export interface ViewerEvents {
  /** A click on a part, or on nothing. */
  picked: (part: string | null) => void;
  /** The camera turned. Column-major rotation from the scene to the screen. */
  turned: (rotation: number[]) => void;
}

const ARRIVAL_MS = 280;
/** No camera draws this layer. */
const UNSEEN = 2;

interface Shape {
  source: Geometry;
  mesh: BufferGeometry;
  edges: BufferGeometry | null;
}

interface Shown {
  part: Part;
  group: Group;
  box: Box3;
  arrived: number;
}

export class Viewer {
  #renderer: WebGLRenderer;
  #scene = new ThreeScene();
  #camera = new TurntableCamera();
  #grid = new Grid();
  #shadow = new ContactShadow();
  #outline = new Outline();
  #materials = new Materials();
  #environment: Texture;
  #sun = new DirectionalLight(0xffffff, 1.3);
  #wire = new LineBasicMaterial({ color: 0xc8c8c8, toneMapped: false });
  #shapes = new Map<string, Shape>();
  #shown = new Map<string, Shown>();
  #hidden: ReadonlySet<string> = new Set();
  #selected: string | null = null;
  #shading: Shading = "material";
  /** The camera follows the scene as it grows, until the person zooms or pans. */
  #follows = true;
  #framed = new Box3();
  #frame = 0;
  #shadowIsOld = true;
  #container: HTMLElement;
  #events: ViewerEvents;
  #stop: () => void;
  #still = matchMedia("(prefers-reduced-motion: reduce)");

  constructor(container: HTMLElement, events: ViewerEvents) {
    this.#container = container;
    this.#events = events;
    const renderer = (this.#renderer = new WebGLRenderer({ antialias: true, powerPreference: "high-performance" }));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    renderer.domElement.style.cssText = "display:block;width:100%;height:100%;touch-action:none";
    container.append(renderer.domElement);

    const pmrem = new PMREMGenerator(renderer);
    this.#environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    this.#scene.background = new Color("#3b3b3b");
    this.#scene.environment = this.#environment;
    this.#scene.environmentIntensity = 0.95;
    // The room is Y-up and the scene is Z-up.
    this.#scene.environmentRotation.set(Math.PI / 2, 0, 0);
    this.#sun.castShadow = true;
    this.#sun.shadow.mapSize.set(2048, 2048);
    this.#sun.shadow.radius = 5;
    this.#scene.add(this.#sun, this.#sun.target, this.#grid, this.#shadow);

    const stopNavigation = navigate(renderer.domElement, this.#camera, {
      moved: (reframed) => {
        if (reframed) this.#follows = false;
        this.#draw();
      },
      clicked: (x, y) => events.picked(this.#pick(x, y)),
    });
    const observer = new ResizeObserver(() => this.#resize());
    observer.observe(container);
    this.#stop = () => {
      stopNavigation();
      observer.disconnect();
    };
    this.#resize();
  }

  /** Shows these parts. `geometries` are the ones that earlier calls did not bring. */
  show(parts: Part[], geometries: Geometry[]): void {
    for (const source of geometries) {
      this.#drop(source.id);
      this.#shapes.set(source.id, { source, mesh: toBuffer(source), edges: null });
    }
    const now = performance.now();
    const before = this.#shown;
    this.#shown = new Map();
    for (const part of parts) {
      const old = before.get(part.name);
      before.delete(part.name);
      if (old && old.part.geometry === part.geometry && samePlaces(old.part, part) && !geometries.some(({ id }) => id === part.geometry)) {
        old.part = part;
        this.#shown.set(part.name, old);
        continue;
      }
      if (old) this.#remove(old);
      this.#shown.set(part.name, this.#build(part, old ? 0 : now));
    }
    for (const gone of before.values()) this.#remove(gone);
    const used = new Set(parts.map((part) => part.geometry));
    for (const id of [...this.#shapes.keys()]) if (!used.has(id)) this.#drop(id);
    this.#refresh();
    if (this.#follows) this.#followScene();
  }

  select(part: string | null): void {
    this.#selected = part;
    this.#refresh();
  }

  hide(parts: ReadonlySet<string>): void {
    this.#hidden = parts;
    this.#refresh();
  }

  shade(shading: Shading): void {
    if (shading === this.#shading) return;
    this.#shading = shading;
    for (const [name, shown] of this.#shown) {
      this.#remove(shown);
      this.#shown.set(name, this.#build(shown.part, 0));
    }
    this.#refresh();
  }

  look(view: ViewName): void {
    this.#camera.isOrthographic = view !== "iso";
    this.#camera.look(view, this.#moves);
    if (this.#follows) this.#camera.frame(this.#bounds(), this.#moves);
    this.#draw();
  }

  toggleProjection(): void {
    this.#camera.isOrthographic = !this.#camera.isOrthographic;
    this.#draw();
  }

  /** Fits the selection, or the whole scene, in the view. */
  frame(selection = false): void {
    const only = selection && this.#selected ? this.#shown.get(this.#selected) : null;
    this.#follows = !only;
    this.#framed.copy(only ? only.box : this.#bounds());
    this.#camera.frame(this.#framed, this.#moves);
    this.#draw();
  }

  /** Lets the camera follow the scene again, for a build that is about to start. */
  follow(): void {
    this.#follows = true;
  }

  dispose(): void {
    this.#stop();
    cancelAnimationFrame(this.#frame);
    for (const id of [...this.#shapes.keys()]) this.#drop(id);
    this.#materials.dispose();
    this.#outline.dispose();
    this.#shadow.dispose();
    this.#environment.dispose();
    this.#wire.dispose();
    this.#renderer.dispose();
    this.#renderer.domElement.remove();
  }

  get #moves(): boolean {
    return !this.#still.matches;
  }

  #build(part: Part, arrived: number): Shown {
    const shape = this.#shapes.get(part.geometry)!;
    const { source } = shape;
    const group = new Group();
    const places = part.matrices.map((elements) => new Matrix4().fromArray(elements));
    if (this.#shading === "wire") {
      shape.edges ??= new EdgesGeometry(shape.mesh, 1);
      for (const place of places) {
        const lines = new LineSegments(shape.edges, this.#wire);
        lines.applyMatrix4(place);
        group.add(lines);
      }
    }
    const shading = this.#shading === "wire" ? "solid" : this.#shading;
    const materials = source.materials.map((material) => this.#materials.get(material, shading, source.colors !== null));
    const mesh = places.length > 1 ? new InstancedMesh(shape.mesh, materials, places.length) : new Mesh(shape.mesh, materials);
    if (mesh instanceof InstancedMesh) {
      places.forEach((place, i) => mesh.setMatrixAt(i, place));
      mesh.computeBoundingSphere();
    } else mesh.applyMatrix4(places[0]);
    mesh.castShadow = mesh.receiveShadow = this.#shading !== "wire" && source.materials.every((material) => material.transmission === 0);
    // Wire mode still needs the surface, to be picked and outlined.
    if (this.#shading === "wire") mesh.layers.set(UNSEEN);
    mesh.userData.solid = true;
    group.add(mesh);
    this.#scene.add(group);
    shape.mesh.computeBoundingBox();
    const box = new Box3();
    for (const place of places) box.union(shape.mesh.boundingBox!.clone().applyMatrix4(place));
    return { part, group, box, arrived };
  }

  #remove({ group }: Shown): void {
    this.#scene.remove(group);
    for (const child of group.children) if (child instanceof InstancedMesh) child.dispose();
  }

  #drop(id: string): void {
    const shape = this.#shapes.get(id);
    shape?.mesh.dispose();
    shape?.edges?.dispose();
    this.#shapes.delete(id);
  }

  #refresh(): void {
    for (const [name, { group }] of this.#shown) {
      group.visible = !this.#hidden.has(name);
      for (const child of group.children) {
        if (!child.userData.solid) continue;
        if (name === this.#selected) child.layers.enable(OUTLINED);
        else child.layers.disable(OUTLINED);
      }
    }
    this.#shadowIsOld = true;
    this.#draw();
  }

  #bounds(): Box3 {
    const box = new Box3();
    for (const { box: part, group } of this.#shown.values()) if (group.visible) box.union(part);
    return box;
  }

  #followScene(): void {
    const box = this.#bounds();
    if (box.isEmpty() || box.equals(this.#framed)) return;
    const first = this.#framed.isEmpty();
    this.#framed.copy(box);
    this.#camera.frame(box, this.#moves && !first);
    this.#draw();
  }

  #pick(clientX: number, clientY: number): string | null {
    const rect = this.#renderer.domElement.getBoundingClientRect();
    const ray = new Raycaster();
    ray.layers.enableAll();
    ray.setFromCamera(
      new Vector2(((clientX - rect.left) / rect.width) * 2 - 1, 1 - ((clientY - rect.top) / rect.height) * 2),
      this.#camera.active,
    );
    let nearest = Infinity;
    let picked: string | null = null;
    for (const [name, { group }] of this.#shown) {
      const solid = group.visible && group.children.find((child: Object3D) => child.userData.solid);
      const hit = solid && ray.intersectObject(solid, false)[0];
      if (hit && hit.distance < nearest) [nearest, picked] = [hit.distance, name];
    }
    return picked;
  }

  #resize(): void {
    const { clientWidth: width, clientHeight: height } = this.#container;
    if (!width || !height) return;
    const pixelRatio = Math.min(devicePixelRatio, 2);
    this.#renderer.setPixelRatio(pixelRatio);
    this.#renderer.setSize(width, height, false);
    this.#outline.resize(width, height, pixelRatio);
    this.#camera.resize(width / height);
    if (this.#follows) this.#camera.frame(this.#bounds(), false);
    this.#render(performance.now());
  }

  /** Draws in the next frame. Nothing is drawn while nothing changes. */
  #draw(): void {
    this.#frame ||= requestAnimationFrame((now) => {
      this.#frame = 0;
      this.#render(now);
    });
  }

  #render(now: number): void {
    const moving = this.#camera.update(now);
    const arriving = this.#arrive(now);
    const camera = this.#camera.active;
    const box = this.#bounds();
    if (this.#shadowIsOld || arriving) {
      this.#shadowIsOld = false;
      this.#light(box);
      this.#shadow.draw(this.#renderer, this.#scene, this.#shading === "wire" ? new Box3() : box, [this.#grid]);
    }
    const back = camera.getWorldDirection(new Vector3()).negate();
    const target = camera.position.clone().addScaledVector(back, -this.#camera.distance);
    this.#grid.follow(target, this.#camera.distance);
    this.#shadow.seenFrom(this.#camera.isOrthographic ? back.z * Infinity || 0 : camera.position.z);
    this.#renderer.toneMapping = this.#shading === "material" ? NeutralToneMapping : NoToneMapping;
    this.#renderer.render(this.#scene, camera);
    if (this.#selected && this.#shown.get(this.#selected)?.group.visible) this.#outline.draw(this.#renderer, this.#scene, camera);
    this.#events.turned(new Matrix4().makeRotationFromQuaternion(new Quaternion().copy(camera.quaternion).invert()).toArray());
    if (moving || arriving) this.#draw();
  }

  /** New parts grow into place. Returns true while one still does. */
  #arrive(now: number): boolean {
    let arriving = false;
    for (const shown of this.#shown.values()) {
      if (!shown.arrived) continue;
      const t = this.#moves ? Math.min(1, Math.max(0, now - shown.arrived) / ARRIVAL_MS) : 1;
      const scale = 0.82 + 0.18 * (1 - (1 - t) ** 4);
      const center = shown.box.getCenter(new Vector3());
      shown.group.scale.setScalar(scale);
      shown.group.position.copy(center).multiplyScalar(1 - scale);
      if (t === 1) shown.arrived = 0;
      else arriving = true;
    }
    return arriving;
  }

  #light(box: Box3): void {
    if (box.isEmpty()) return;
    const center = box.getCenter(new Vector3());
    const radius = box.getSize(new Vector3()).length() / 2;
    this.#sun.target.position.copy(center);
    this.#sun.position.copy(center).add(new Vector3(-0.5, -0.75, 1.15).normalize().multiplyScalar(radius * 3));
    this.#sun.shadow.normalBias = radius * 0.004;
    this.#sun.shadow.bias = -0.0004;
    Object.assign(this.#sun.shadow.camera, { left: -radius, right: radius, top: radius, bottom: -radius, near: radius, far: radius * 5 });
    this.#sun.shadow.camera.updateProjectionMatrix();
  }
}

function toBuffer(source: Geometry): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(source.positions, 3));
  geometry.setAttribute("normal", new BufferAttribute(source.normals, 3));
  if (source.colors) geometry.setAttribute("color", new BufferAttribute(source.colors, 4));
  geometry.setIndex(new BufferAttribute(source.indices, 1));
  for (const { start, count, material } of source.groups) geometry.addGroup(start, count, material);
  return geometry;
}

function samePlaces(a: Part, b: Part): boolean {
  return a.matrices.length === b.matrices.length && a.matrices.every((matrix, i) => matrix.every((value, k) => value === b.matrices[i][k]));
}
