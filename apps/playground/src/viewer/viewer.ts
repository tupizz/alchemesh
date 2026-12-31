/**
 * The 3D view. It takes the parts of a scene and knows nothing about scripts, panels or React.
 */
import {
  Box2,
  Box3,
  BufferAttribute,
  BufferGeometry,
  Color,
  EdgesGeometry,
  Frustum,
  Group,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  type Object3D,
  PCFShadowMap,
  Plane,
  Quaternion,
  Raycaster,
  Scene as ThreeScene,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { Blocks, MANY } from "./blocks.ts";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import { at, type ScriptCamera } from "../engine/cameras.ts";
import type { Joints, Placed } from "../engine/joints.ts";
import type { Edge } from "../engine/faces.ts";
import type { Movement } from "../engine/movement.ts";
import { spanOf } from "../engine/origin.ts";
import { hasSides } from "../engine/sides.ts";
import type { Bent, Box, Geometry, Image, Instant, Material, Part, Tint, Vec3, View } from "../engine/types.ts";
import { IN_A_METRE } from "../files/lines.ts";
import { copyIn, indexOf, isSet, sizeFor } from "../language/copies.ts";
import { Ball } from "./ball.ts";
import { hasShadow, put, surface } from "./bodies.ts";
import { type Pose, TurntableCamera, type ViewName } from "./camera.ts";
import { cutOut } from "./cutout.ts";
import { Dye, hasSameShape, isOnlyPainted } from "./dye.ts";
import { dropFew, Far, isFar, withFew } from "./far/far.ts";
import { Film, toCanvas } from "./film.ts";
import { Gizmo, type Handle, sizeAt, type Tool } from "./gizmo.ts";
import { describe, type Footing, Grab, type Motion } from "./grab.ts";
import { Backdrops } from "./lighting/backdrops.ts";
import { ENVIRONMENTS } from "./lighting/environments.ts";
import { LineWork } from "./lines/work.ts";
import type { AlchemeshLight } from "../../../../lib/index";
import { type Lamp, lampsOf } from "./lighting/lamps.ts";
import { Lighting } from "./lighting/lighting.ts";
import { type LookId, LOOKS } from "./looks.ts";
import { Materials, type Shading } from "./materials.ts";
import { navigate, PINCHES } from "./navigation.ts";
import { type Other, Others } from "./others.ts";
import { OUTLINED, Outline } from "./outline.ts";
import { Pace } from "./pace.ts";
import { isUpright, type Piece, Pieces } from "./piece.ts";
import { Player } from "./player.ts";
import { type Photo, Photographer, type Thing } from "./photo.ts";
import { Pull, Words } from "./pull.ts";
import type { Solid } from "./reach.ts";
import { SideArrow, SidePull } from "./side.ts";
import { Recording } from "./recording.ts";
import { frameIn, Shot, type Size, type Source } from "./shot.ts";
import { type Pointer, rayFrom, Sight } from "./sight.ts";
import { endsOf, placed, Skin } from "./skin.ts";
import { type Actor, Edges, Stage } from "./stage.ts";
import { type Target, Targets } from "./targets.ts";
import { Turn, turned } from "./turn.ts";
import type { WheelLike } from "./wheel.ts";

export type { Motion, Other, Piece, Pose, Shading, Tool, ViewName };

export interface ViewerEvents {
  /**
   * A click on a part, or on nothing. `adds` leaves the rest of the selection as it is, and `piece`
   * is the face or the edge there, on a part that shows its faces. `copy` is the place of the copy in its set.
   */
  picked: (part: string | null, adds: boolean, piece: Piece | null, copy: number) => void;
  /** The camera turned. Column-major rotation from the scene to the screen. */
  turned: (rotation: number[]) => void;
  /** The selection is being moved, turned or scaled. `null` means that the person let go of it. */
  grabbed: (motion: Motion | null, words: string) => void;
  /** The gesture ended. `null` means that the person took it back. */
  dropped: (motion: Motion | null) => void;
  /** The person drags the selection. Returns true when it cannot move, after saying why. */
  refuses: () => boolean;
  /** The hand left the view, whatever it did there. */
  released: () => void;
  /** The target of a joint is in the hand. `at` is `null` when the joint cannot get there. */
  aiming: (joint: string, at: Vec3 | null, words: string) => void;
  /** The person let go of the target of a joint in another place. */
  aimed: (joint: string, at: Vec3) => void;
  /** A hand, a foot, the hips or the head of a person is in the hand. */
  posing: (limb: string, at: Vec3) => void;
  /** The person let go of it in another place. */
  posed: (limb: string, at: Vec3) => void;
  /** The place in the scene under the pointer. `null` when the pointer is somewhere else. */
  pointed: (at: [number, number, number] | null) => void;
  /** The person moved the camera with their own hand. */
  steered: () => void;
  /** The scene is drawn at another second. */
  ticked: (second: number) => void;
}

/** How much a surface may lean and still carry something: under a degree. */
const LEVEL = 0.9999;
/** A view that is flatter than this sees the ground from its side, and a pointer has no place on it. */
const FLAT_VIEW = 0.12;
/** Near the horizon the ground has no end. A part goes this many times as far as what the camera looks at. */
const FURTHEST = 4;
const ARRIVAL_MS = 280;
/**
 * What is seen through glass in a saved picture, as a part of its size. Without a graphics card it takes
 * most of the time, and at half the size it has the points of a good screen. Rough glass blurs by the
 * points that it has, so at the whole size it would be clearer than on the screen.
 */
const THROUGH_GLASS = 0.5;
const SELECTION = "#ffaf29";
/** The selected parts that the panels are not about. */
const REST_OF_SELECTION = "#e0661f";
/** How much of the line around the face under the pointer is seen. */
const HOVERED = 0.55;
/** Finding the faces of a part with more triangles than this stops the page long enough to notice. A click still does it. */
const MOST_TO_HOVER = 40_000;
/** A press on a handle that goes less far than this is a click, as it is beside the handles. In pixels. */
const SLIP_PX = 4;
/** A click this near to an edge is about the edge. */
const EDGE_PX = 8;
/** Up to this width, in points of the page, the round buttons at the right stand beside the scene and not above it. */
const NARROW_PX = 600;
/** What a scene leaves free there: at the left a little, and at the right the buttons and a little. */
const BESIDE_PX = { left: 10, right: 44 };
/** The ways to look for it. */
const AROUND = Array.from({ length: 8 }, (_, i) => [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)]);
/** Looking for what is under the pointer takes time, and people do not see it more often than this. */
const POINT_MS = 80;
/** A photo stops the page. After one that took longer than this, the page is left alone for a while. The first one also prepares the card, so it says nothing about the next. */
const SLOW_MS = 4000;
const REST = 20;
/** The longer side of a picture to keep. */
const PICTURE = 3840;
/** Nothing moves any more when this time passes without a frame. */
const CALM_MS = 150;
/** At how many moments of a motion the parts must be in the view, and how many matrices that may take. */
const MOMENTS_IN_VIEW = 16;
const MOST_IN_VIEW = 20_000;
/** A part with fewer triangles than this, in all its copies, is quick to draw anyway. */
const HEAVY = 20_000;
/** What is far away may be this much beside its place, in metres. */
const FAR_ERROR = 0.001;
/** A scene that fills less than this part of the view, from side to side and from top to bottom, is hard to find. */
const SPECK = 1 / 6;
/** No camera draws this layer. */
const UNSEEN = 2;

/**
 * What the camera goes after by itself: a scene while it is being built, only the changes that end
 * out of sight, a scene that was whole in the view and would not be any more, the next scene when little
 * of it would be in the view, or nothing, because a person is working on what they see.
 */
export type Following = "scene" | "changes" | "whole" | "most" | "nothing";

interface Shape {
  source: Geometry;
  mesh: BufferGeometry;
  /** The same corners with fewer triangles, once they are there. */
  far: BufferGeometry | null;
  edges: BufferGeometry | null;
  /** With many triangles it can have no line at all, and then it stays solid. */
  hasNoLines: boolean;
  /** Its faces, once somebody looked for one. */
  pieces: Pieces | null;
  /** Boxes around its triangles, once a ray came, when it has many. */
  blocks: Blocks | null;
  /** Of someone who moves */
  skin: Skin | null;
}

/** A face with a line around it. */
interface Mark {
  part: string;
  face: number;
  edge: Edge | null;
  /** The geometry that has the face. */
  pieces: Pieces;
  mesh: ReturnType<Pieces["mesh"]>;
}

const isSame = (a: Pick<Mark, "face" | "edge">, b: Pick<Mark, "face" | "edge">): boolean =>
  a.edge && b.edge ? String(a.edge.lines[0]) === String(b.edge.lines[0]) : !a.edge && !b.edge && a.face === b.face;

interface Hit {
  name: string;
  distance: number;
  point: Vector3;
  triangle: number;
  copy: number;
}

interface Shown {
  part: Part;
  group: Group;
  /** Where the copies are drawn, also while a joint moves them. */
  places: Matrix4[];
  box: Box3;
  /** Fewer triangles look the same from where the camera is. */
  isFar: boolean;
  arrived: number;
  /** A joint or the time moved it since the scene came. */
  isPosed: boolean;
  /** Where it goes while the scene plays: some of its matrices, or of the places of its skin, and what they fill. */
  sweep: { matrices: number[][]; positions?: Float32Array; box: Box3 } | null;
}

/** What a video shows, and from where. No camera stands for what the person sees. */
export interface Filmed {
  look: LookId;
  aspect: number;
  camera: ScriptCamera | null;
  /** A click gives the view back, as a drag does. */
  endsWithClick?: boolean;
}

interface Preview extends Filmed {
  stage: Stage | null;
  edges: Edges | null;
}

/** `pose` has a handle on each part of a person that a hand can take. */
export type Mode = Tool | "pose";

/** The target of a joint, or a part of a person, that is in the hand. */
interface Lead {
  joint: string;
  /** Where it was when the hand took it. */
  from: Vec3;
  /** Where the hand had put it before, when the scene of that is not here yet. */
  earlier: Vec3 | undefined;
  /** Of a person. Only the engine knows how the body follows it. */
  isLimb: boolean;
}

/** Where the hand has what it leads. */
function goal({ from }: Pick<Lead, "from">, motion: Motion): Vec3 {
  const by = motion.kind === "move" ? motion.by : [0, 0, 0];
  return from.map((value, i) => Number((value + by[i]).toPrecision(12))) as Vec3;
}

/** `left_hand` in words. */
export const nameOf = (limb: string): string => limb[0].toUpperCase() + limb.slice(1).replace("_", " ");

export class Viewer {
  #renderer: WebGLRenderer;
  #scene = new ThreeScene();
  #camera = new TurntableCamera();
  #backdrops: Backdrops;
  #lighting: Lighting;
  #photographer: Photographer | null = null;
  /** The photographer has the scene of now. */
  #isPosed = false;
  #restsUntil = 0;
  #hasLooked = false;
  /** The last photo took long, and not because it was the first. */
  #isSlowAtPhotos = false;
  #outline = new Outline();
  #others: Others;
  #pointing = 0;
  #gizmo = new Gizmo();
  /** How far the pointer went since it took a handle, in pixels. */
  #travelled = 0;
  #ball: Ball;
  #sideArrow: SideArrow;
  /** The middle of the chosen side and the way out of it, when a person can pull it. */
  #side: { at: Vector3; out: Vector3 } | null = null;
  #words: Words;
  #targets = new Targets();
  #limbs = new Targets();
  /** Names the handle under the pointer. */
  #tag = document.createElement("span");
  #tagged: string | null = null;
  #joints: Joints | null = null;
  /** Where the hand put targets since the scene came. */
  #aimed = new Map<string, Vec3>();
  /** The scene has the target that is in the hand, from a moment ago. */
  #isAhead = false;
  #canAim = false;
  /** The geometry of someone who has another body than the scene, while a hand drags them. */
  #bent: string | null = null;
  #movement: Movement | null = null;
  #player = new Player();
  #overlay = new ThreeScene();
  #materials = new Materials(() => {
    // The photographer has the materials that were there before.
    this.#isPosed = false;
    this.#draw();
  });
  #lineWork = new LineWork(
    () => new Worker(new URL("./lines/lines.worker.ts", import.meta.url), { type: "module" }),
    ({ id, lines }) => {
      const shape = this.#shapes.get(id);
      if (!shape) return;
      if (lines.length) shape.edges = new BufferGeometry().setAttribute("position", new BufferAttribute(lines, 3));
      else shape.hasNoLines = true;
      this.#strike();
      if (this.#shading === "wire") this.#dress();
    },
  );
  #far = new Far(
    () => new Worker(new URL("./far/far.worker.ts", import.meta.url), { type: "module" }),
    (id, few) => {
      const shape = this.#shapes.get(id);
      if (!shape) return;
      shape.far = withFew(drawnOf(shape), few);
      this.#draw();
    },
  );
  /** Whether the graphics card can move the points of a skin by itself. */
  #canBend = true;
  #wire = new LineBasicMaterial({ color: 0xc8c8c8, toneMapped: false });
  #shapes = new Map<string, Shape>();
  #shown = new Map<string, Shown>();
  /** The parts with a colour that is still in the hand, and its tone of now. */
  #dyes = new Map<string, Dye>();
  #tone: Vec3 | null = null;
  #hidden: ReadonlySet<string> = new Set();
  /** The last one is the one that the panels are about. */
  #selection: readonly string[] = [];
  #movable = false;
  /** The face that the panels are about, and the one under the pointer. */
  #chosen: Mark | null = null;
  #hovered: Mark | null = null;
  #receiver: string | null = null;
  #tool: Mode = "move";
  #grab: { hand: Grab | Pull; motion: Motion | null; pointer: number | null; coarse: boolean; lead: Lead | null } | null = null;
  #pointer = { x: 0, y: 0 };
  /** A drag from here moves the selection. */
  #isOverSelection = false;
  #unit = "";
  #shading: Shading = "material";
  #following: Following = "scene";
  /** The lamps of the script. */
  #lamps: readonly Lamp[] = [];
  #framed = new Box3();
  #frame = 0;
  #pace = new Pace();
  #calm = 0;
  /** What the camera saw in the last picture. */
  #view = new Matrix4();
  #isPointing = false;
  /** A part has another shape or place than in the last picture, and more of them can come, as while someone drags a number. */
  #isChanging = false;
  #shadowIsOld = true;
  /** The view shows what a video of the scene has. The stage is `null` until the scene of now is on it. */
  #filmed: Preview | null = null;
  #shot = new Shot();
  /** Marks the picture of the video, and darkens what is around it. */
  #border = document.createElement("div");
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
    this.#canBend = renderer.capabilities.maxVertexTextures > 0;
    renderer.debug.onShaderError = (card, program, corners, surfaces) => {
      if (card.getShaderSource(corners)?.includes("#define USE_SKINNING")) this.#canBend = false;
      else console.error("The graphics card refused a program.", card.getProgramInfoLog(program), card.getShaderInfoLog(corners), card.getShaderInfoLog(surfaces));
    };
    renderer.domElement.style.cssText = "display:block;width:100%;height:100%;touch-action:none";
    container.append(renderer.domElement);
    this.#others = new Others(container);
    this.#border.className = "film";
    this.#border.hidden = true;
    container.append(this.#border);
    this.#tag.className = "tag";
    this.#tag.hidden = true;
    container.append(this.#tag);

    this.#backdrops = new Backdrops(renderer);
    this.#lighting = new Lighting(renderer, this.#scene, this.#backdrops, ENVIRONMENTS[this.#shading]);
    this.#overlay.add(this.#gizmo, this.#targets, this.#limbs);
    this.#ball = new Ball(container);
    this.#sideArrow = new SideArrow(container);
    this.#words = new Words(container);
    const stopHands = this.#listen(renderer.domElement);
    this.#letPull(this.#ball.element, renderer.domElement, () => this.#ball.at && this.#turn(true, this.#ball.at));
    this.#letPull(this.#sideArrow.element, renderer.domElement, () => this.#sideArrow.at && this.#side && new SidePull(this.#sight, this.#side.at, this.#side.out, this.#unit, this.#sideArrow.at, this.#pointer));
    const stopNavigation = navigate(renderer.domElement, this.#camera, {
      taken: () => this.#takeCamera(),
      moved: (reframed) => {
        if (reframed) this.#following = "nothing";
        this.#draw();
        events.steered();
      },
      clicked: (x, y, adds) => {
        if (!this.#filmed) return this.#pick(this.#aimedAt(x, y, adds), x, y, adds);
        if (!this.#filmed.endsWithClick) return;
        this.#takeCamera();
        events.steered();
      },
      dragged: (x, y, pointer) => this.#takeSelection(x, y, pointer),
      released: () => this.#events.released(),
    });
    // After three.js, which listens since it was made.
    const isBack = () => this.#paintAgain();
    renderer.domElement.addEventListener("webglcontextrestored", isBack);
    const observer = new ResizeObserver(() => this.#resize());
    observer.observe(container);
    this.#stop = () => {
      stopHands();
      stopNavigation();
      renderer.domElement.removeEventListener("webglcontextrestored", isBack);
      observer.disconnect();
    };
    this.#resize();
  }

  /** Shows these parts. `geometries` and `images` are the ones that earlier calls did not bring, and `hand` is what the parts in the hand are called now. */
  show(parts: Part[], geometries: Geometry[], images: Image[], unit: string, hand: readonly string[] | null = null, movement: Movement | null = null, lights: readonly AlchemeshLight[] = []): void {
    if (this.#grab && hand) this.#selection = hand;
    this.unbend();
    this.undye();
    const isSameUnit = unit === this.#unit;
    this.#unit = unit;
    this.#isPosed = false;
    for (const source of geometries) {
      this.#drop(source.id);
      const mesh = toBuffer(source);
      const person = movement?.person(source.id);
      this.#shapes.set(source.id, { source, mesh, far: null, edges: null, hasNoLines: false, pieces: null, blocks: null, skin: person ? new Skin(person, source, mesh) : null });
    }
    const now = performance.now();
    const before = this.#shown;
    // A part that is new, or was in sight, must not end up out of sight.
    const away = new Set([...before.keys()].filter((name) => !this.#sees(name)));
    const [share, span] = this.#following === "most" ? [this.#share(), this.#span()] : [0, 0];
    this.#shown = new Map();
    for (const part of parts) {
      const old = before.get(part.name);
      before.delete(part.name);
      if (old && !old.isPosed && old.part.geometry === part.geometry && samePlaces(old.part, part) && !geometries.some(({ id }) => id === part.geometry)) {
        old.part = part;
        if (!old.arrived) place(old.group, null);
        this.#shown.set(part.name, old);
        continue;
      }
      if (old) {
        this.#remove(old);
        this.#isChanging = true;
      }
      // A copy that somebody chose was there already.
      this.#shown.set(part.name, this.#build(part, old || part.copyOf ? 0 : now));
    }
    for (const gone of before.values()) this.#remove(gone);
    const used = new Set(parts.map((part) => part.geometry));
    for (const id of [...this.#shapes.keys()]) if (!used.has(id)) this.#drop(id);
    // The same numbers in another unit may lose more, or less.
    if (!isSameUnit) for (const shape of this.#shapes.values()) this.#dropFar(shape);
    this.#lineWork.keep(used);
    this.#far.keep(new Set(isSameUnit ? [...used].filter((id) => !geometries.some((geometry) => geometry.id === id)) : []));
    // The card draws copies from one list of points, so it cannot also bend them.
    const copied = new Set(parts.flatMap(({ geometry, matrices }) => (matrices.length > 1 ? [geometry] : [])));
    for (const [id, shape] of this.#shapes) this.#bendOnCard(shape, this.#canBend && !copied.has(id));
    this.#materials.take(images, [...this.#shapes.values()].flatMap(({ source }) => source.materials));
    this.#movement = movement;
    this.#player.take(movement?.seconds ?? 0, this.#moves);
    this.#lamps = lampsOf(lights, IN_A_METRE[unit] ?? 1);
    this.#lighting.use(ENVIRONMENTS[this.#shading], this.#lamps);
    this.#sweep();
    this.#showMoment();
    this.#refresh();
    this.#keepHold();
    if (this.#following === "scene") this.#followScene();
    else if (this.#following === "changes" && parts.some(({ name }) => !away.has(name) && !this.#sees(name))) this.#fit(false);
    else if (this.#following === "whole" && !away.size && parts.some(({ name }) => !this.#sees(name))) this.#fit(false);
    else if (this.#following === "most") {
      // Whoever looks at a detail has little of the scene in the view, and keeps it as long as the scene is there.
      const isLost = share > 0.5 && this.#share() < share / 2;
      if (isLost || this.#span() < Math.min(SPECK, span / 2)) this.#fit(false);
      this.#following = "nothing";
    }
  }

  /**
   * Gets ready to show the tones of a colour, from what the parts are with a `trial` of it, until `undye` or
   * the next `show`. Returns the materials of each part, or `null` when only a new scene can show it.
   */
  dye({ parts, geometries }: Tint, trial: Vec3): Map<string, Material[]> | null {
    this.undye();
    // The video has a scene of its own.
    if (this.#filmed) return null;
    const isPainted = ({ color }: Material) => color.every((value, i) => value === trial[i]);
    const dyes = new Map<string, Dye>();
    const materials = new Map<string, Material[]>();
    for (const { name, geometry } of parts) {
      const shape = this.#shapes.get(this.#shown.get(name)?.part.geometry ?? "");
      const source = geometries.find(({ id }) => id === geometry)!;
      if (!shape || !isOnlyPainted({ source, isPainted }, shape.source)) return null;
      const isSameShape = hasSameShape(source, shape.source);
      // Its skin is made for the corners that it has.
      if (!isSameShape && shape.skin) return null;
      dyes.set(name, new Dye({ source, isPainted }, isSameShape ? null : toBuffer(source), this.#materials));
      materials.set(name, source.materials);
    }
    this.#dyes = dyes;
    return materials;
  }

  /** The dyed parts get this tone. */
  tone(color: Vec3): void {
    this.#tone = color;
    this.#putTone();
    // On a slow card what takes long waits until the hand rests.
    this.#isChanging = true;
    this.#draw();
  }

  #putTone(): void {
    if (!this.#tone || this.#shading === "wire") return;
    for (const [name, dye] of this.#dyes) if (dye.put(solidOf(this.#shown.get(name)!.group)!, this.#tone, this.#shading)) this.#shadowIsOld = true;
  }

  /** The parts have the colours of the scene again. */
  undye(): void {
    if (!this.#dyes.size) return;
    for (const [name, dye] of this.#dyes) {
      const { part, group } = this.#shown.get(name)!;
      const [solid, shape] = [solidOf(group)!, this.#shapes.get(part.geometry)!];
      const { source } = shape;
      if (this.#shading !== "wire") {
        const look = this.#shading;
        solid.material = source.materials.map((material) => this.#materials.get(material, look, source.colors !== null));
        solid.geometry = drawnOf(shape);
        solid.castShadow = solid.receiveShadow = hasShadow(source);
      }
      dye.dispose();
    }
    this.#dyes.clear();
    this.#tone = null;
    this.#shadowIsOld = true;
    this.#draw();
  }

  /**
   * Another body for a person of the scene, until `unbend` or the next `show`. Returns false when it cannot
   * show that: the lines of the wireframe are made with the scene.
   */
  bend({ geometry, positions, normals }: Pick<Bent, "geometry" | "positions" | "normals">): boolean {
    const shape = this.#shapes.get(geometry);
    if (!shape || shape.skin || this.#shading === "wire") return false;
    this.#bent = geometry;
    this.#fill(shape, positions, normals);
    this.#draw();
    return true;
  }

  /** The person has the body of the scene again. */
  unbend(): void {
    const shape = this.#bent === null ? undefined : this.#shapes.get(this.#bent);
    this.#bent = null;
    if (!shape) return;
    this.#fill(shape, shape.source.positions, shape.source.normals);
    this.#draw();
  }

  #fill(shape: Shape, positions: Float32Array, normals: Float32Array): void {
    for (const [name, array] of [["position", positions], ["normal", normals]] as const) {
      const attribute = shape.mesh.getAttribute(name) as BufferAttribute;
      attribute.array = array;
      attribute.needsUpdate = true;
    }
    shape.mesh.computeBoundingBox();
    shape.mesh.computeBoundingSphere();
    for (const shown of this.#shown.values()) if (this.#shapes.get(shown.part.geometry) === shape) shown.box = boxOf(shape, shown.places);
    this.#shadowIsOld = true;
  }

  /** The joints of the parts that `show` brings next. They are of this view from here on. `isAhead` is for a scene with the target that the hand still moves. */
  hold(joints: Joints | null, isAhead = false): void {
    this.#joints?.free();
    this.#joints = joints;
    this.#isAhead = isAhead;
    if (!isAhead) this.#aimed.clear();
    this.#targets.show(joints?.targets ?? []);
    for (const [joint, at] of this.#aimed) this.#targets.move(joint, at);
    this.#draw();
  }

  /** `null` for a scene that stands still. */
  get time(): { length: number; second: number; isPlaying: boolean } | null {
    const { length, second, isPlaying } = this.#player;
    return this.#movement && { length, second, isPlaying };
  }

  play(isPlaying: boolean): void {
    this.#player.play(isPlaying);
    this.#draw();
  }

  goToSecond(second: number): void {
    this.#player.goTo(second);
    this.#showMoment();
    this.#draw();
  }

  /** Shows what a hand makes of the second of now, until the next scene. `null` goes back to the scene. */
  holdInstant(instant: Instant | null): void {
    this.#movement?.hold(instant);
    this.#filmed?.stage?.goTo(this.#player.second, true);
    // Only the picture of the video has the camera of the script.
    if (this.#showMoment() || this.#filmed) this.#draw();
  }

  /** The camera of the script as it is at a second, also while a hand changes its keys. */
  #cameraAt(camera: ScriptCamera, second: number): ScriptCamera {
    const held = this.#movement?.camera(camera.name, second);
    return held ? { ...camera, fov: held.fov, seconds: [0], eyes: held.eye, turns: held.turn } : camera;
  }

  /** Puts handles on the targets of the joints, or takes them away. */
  letAim(canAim: boolean): void {
    this.#canAim = canAim;
    if (!canAim && this.#grab?.lead) this.#release(false);
    this.#draw();
  }

  /** The joints go where the script says. */
  forgetTargets(): void {
    this.#aimed.clear();
    for (const { name, at } of this.#joints?.targets ?? []) this.#targets.move(name, at);
    this.#pose();
  }

  /** `movable` puts handles on the parts, and `turns` puts the ring there too. */
  select(parts: readonly string[], movable: boolean, turns = movable): void {
    if (this.#grab && !this.#grab.lead && !sameNames(parts, this.#selection)) this.#release(false);
    this.#selection = parts;
    this.#movable = movable;
    this.#gizmo.turns = turns;
    if (this.#hovered?.part !== this.#opened) this.#hovered = this.#mark(this.#hovered, null);
    this.#refresh();
  }

  /** What is under a point of the page: a part and one of its triangles, or `null` beside them. `undefined` outside of the view. */
  under(clientX: number, clientY: number): { part: string; triangle: number } | null | undefined {
    if (document.elementFromPoint(clientX, clientY) !== this.#renderer.domElement) return undefined;
    const hit = this.#hit(this.#rayAt(clientX, clientY));
    return hit && { part: hit.name, triangle: hit.triangle };
  }

  /** Marks the part that gets what the hand holds over the page. */
  mark(part: string | null): void {
    if (part === this.#receiver) return;
    this.#receiver = part;
    this.#draw();
  }

  /** How large a part is where the script makes it, whatever its copies do. */
  sizeOf(part: string): Vec3 | null {
    const shape = this.#shapes.get(this.#shown.get(part)?.part.geometry ?? "");
    return shape ? filledBy(shape).getSize(new Vector3()).toArray() : null;
  }

  /** The word of the language for only this face. */
  sideOf({ part, face }: Piece): string | null {
    return this.#piecesOf(part)?.sideOf(face) ?? null;
  }

  materialOf({ part, face }: Piece): Material | null {
    return this.#piecesOf(part)?.materialOf(face) ?? null;
  }

  /** Which of the six ways the face looks, as the language says it. */
  wayOf({ part, face }: Piece): string | null {
    return this.#piecesOf(part)?.wayOf(this.#placeOf(part), face) ?? null;
  }

  /** Whether the part, in each of its copies, has the side up that is up in the script. */
  isUpright(part: string): boolean {
    return this.#shown.get(part)?.part.matrices.every(isUpright) ?? false;
  }

  /** The face at this place of the page, and the edge that is near. */
  #under({ name, triangle }: Hit, clientX: number, clientY: number): { face: number; edge: Edge | null } {
    const { left, top, width, height } = this.#renderer.domElement.getBoundingClientRect();
    const project = (point: Vector3): [number, number] | null => {
      const { x, y, z } = point.project(this.#camera.active);
      return z < 1 ? [left + ((x + 1) / 2) * width, top + ((1 - y) / 2) * height] : null;
    };
    return this.#piecesOf(name)!.under(this.#placeOf(name), triangle, project, [clientX, clientY], EDGE_PX);
  }

  /** The edge that comes after another one around its face, or before it. */
  edgeAfter(part: string, piece: Piece | null, by: 1 | -1): Piece | null {
    return this.#piecesOf(part)?.nextEdge(part, this.#placeOf(part), piece, by) ?? null;
  }

  /** The face that comes after another one, or before it. */
  pieceAfter(part: string, face: number | null, by: 1 | -1): Piece | null {
    return this.#piecesOf(part)?.next(part, this.#placeOf(part), face, by) ?? null;
  }

  /** The face or the edge of this scene that looks most like one of another scene. */
  pieceLike({ part, look }: Piece, isEdge: boolean): Piece | null {
    return this.#piecesOf(part)?.like(part, this.#placeOf(part), look, isEdge) ?? null;
  }

  /** Draws a line around the face that the panels are about. */
  choosePiece(piece: Piece | null): void {
    this.#chosen = this.#mark(this.#chosen, piece);
    if (!piece || piece.edge) this.#side = null;
    else if (this.#side) this.letPullSide(true);
    this.#draw();
  }

  /** The side in the hand can go no further than this. */
  limitPull(by: number): void {
    if (!(this.#grab?.hand instanceof SidePull)) return;
    this.#grab.hand.limit(by);
    this.#carry(this.#grab.coarse);
  }

  /** Whether the chosen side has an arrow to pull it with. */
  letPullSide(can: boolean): void {
    const shown = can && this.#chosen && this.#shown.get(this.#chosen.part);
    this.#side = shown ? this.#chosen!.pieces.middleOf(shown.places[0], this.#chosen!.face) : null;
    this.#draw();
  }

  /** The parts of the selected person that a hand can take. */
  holdLimbs(limbs: readonly Target[]): void {
    if (limbs.length && limbs.length === this.#limbs.children.length) for (const { name, at } of limbs) this.#limbs.move(name, at);
    else this.#limbs.show(limbs);
    if (!limbs.length && this.#grab?.lead?.isLimb) this.#release(false);
    this.#draw();
  }

  use(tool: Mode): void {
    this.#tool = tool;
    this.#gizmo.tool = tool === "pose" ? "move" : tool;
    if (this.#following === "scene") this.#camera.frame(this.#solids, this.#moves);
    this.#draw();
  }

  /** Takes the selection in the hand, as G, R and S do in Blender. */
  grab(tool: Tool): boolean {
    if (this.#grab || !this.#handled.length) return false;
    this.#take(tool, "all", null);
    return true;
  }

  /** The person wrote a number for what is in the hand. */
  get isNumbered(): boolean {
    return Boolean(this.#grab?.hand.typed);
  }

  /** The keys that mean something while the selection is in the hand. */
  key(key: string, coarse: boolean): boolean {
    if (!this.#grab) return false;
    const { hand } = this.#grab;
    const axis = ["x", "y", "z"].indexOf(key.toLowerCase());
    // The pointer says all of a pull. A letter would do something else to the part that it has.
    if (hand instanceof Pull && !["Enter", "Escape"].includes(key)) return !coarse;
    if (hand instanceof Pull) this.#release(key === "Enter");
    else if (axis >= 0) hand.axis = hand.axis === axis ? "all" : (axis as Handle);
    else if (/^[\d.]$/.test(key)) hand.typed += key;
    else if (key === "-") hand.typed = hand.typed.startsWith("-") ? hand.typed.slice(1) : `-${hand.typed}`;
    else if (key === "Backspace") hand.typed = hand.typed.slice(0, -1);
    else if (key === "Enter") {
      this.#release(true);
      return true;
    } else if (key === "Escape") {
      this.#release(false);
      return true;
    } else return false;
    if (this.#grab) this.#carry(coarse);
    return true;
  }

  hide(parts: ReadonlySet<string>): void {
    this.#hidden = parts;
    this.#refresh();
  }

  shade(shading: Shading): void {
    if (shading === this.#shading) return;
    this.#shading = shading;
    if (shading !== "wire") this.#lineWork.keep(new Set());
    this.#dress();
  }

  get pose(): Pose {
    return this.#camera.pose;
  }

  /** Goes where someone else looks from. */
  goTo(pose: Pose, animate = this.#moves): void {
    this.#following = "nothing";
    this.#camera.goTo(pose, animate);
    this.#draw();
  }

  /** The other people who look at this scene. */
  showOthers(others: Other[]): void {
    this.#others.show(others);
    this.#draw();
  }

  /** The person takes the camera from the script, and goes on from where it is. */
  #takeCamera(): void {
    const filmed = this.#filmed;
    if (!filmed?.camera) return;
    const { eye, turn } = at(this.#cameraAt(filmed.camera, this.#player.second), this.#player.second);
    const view = this.#size;
    const ahead = new Vector3(0, 0, -1).applyQuaternion(new Quaternion(...turn));
    const ray = new Raycaster(new Vector3(...eye), ahead);
    ray.layers.enableAll();
    // Beside every part it turns around what is as far away as the middle of the scene.
    const middle = this.#bounds().getCenter(new Vector3()).sub(ray.ray.origin);
    const distance = this.#hit(ray)?.distance ?? Math.max(middle.dot(ahead), middle.length() * 0.1);
    this.#camera.takeFrom({ eye, turn, fov: filmed.camera.fov, frame: frameIn(view, filmed.aspect), view }, distance);
    this.#following = "nothing";
    filmed.camera = null;
  }

  look(view: ViewName): void {
    this.#takeCamera();
    this.#camera.isOrthographic = view !== "iso";
    this.#camera.look(view, this.#moves);
    if (this.#following === "scene") this.#camera.frame(this.#solids, this.#moves);
    this.#draw();
    this.#events.steered();
  }

  toggleProjection(): void {
    this.#takeCamera();
    this.#camera.isOrthographic = !this.#camera.isOrthographic;
    this.#draw();
    this.#events.steered();
  }

  /** Fits the selection, or the whole scene, in the view. */
  frame(selection = false): void {
    this.#takeCamera();
    this.#fit(selection);
    if (!selection && this.#camera.height < this.#ground) {
      // Nobody finds the way back from under the ground.
      this.#camera.isOrthographic = false;
      this.#camera.look("iso", this.#moves);
      this.#fit(false);
    }
    this.#events.steered();
  }

  #fit(selection: boolean): void {
    const only = selection ? this.#selected : [];
    if (only.length) this.#following = "nothing";
    this.#framed.copy(only.length ? around(only) : this.#bounds());
    this.#camera.frame(only.length ? only.map((shown) => this.#solid(shown)) : this.#solids, this.#moves);
    this.#draw();
  }

  follow(what: Following): void {
    this.#following = what;
  }

  /** The scene comes later. Whoever looks at a detail until then keeps it. */
  waitForScene(): void {
    if (this.#following === "nothing") this.#following = "whole";
  }

  /** The graphics card answers. */
  get canDraw(): boolean {
    return !this.#renderer.getContext().isContextLost();
  }

  /**
   * A picture of what the script makes, for someone who is not at the screen. It has nothing of the
   * person in it, not even what they hid, and they see nothing of it. No name stands for the whole
   * scene. `null` when the graphics card does not answer, or is too slow for it. One that nobody
   * asked for waits for no slow card, and takes nothing from the ones that somebody asks for.
   */
  photograph(view: View, name: string | null, isAsked = true): Photo | null {
    return this.#photographed((photographer) => photographer.take(view, name), isAsked);
  }

  /** The whole scene for a person, lying down, on the same terms. */
  photographWide(): OffscreenCanvas | null {
    return this.#photographed((photographer) => photographer.takeWide(), true);
  }

  #photographed<T>(take: (photographer: Photographer) => T, isAsked: boolean): T | null {
    if (!this.#shown.size || !this.canDraw) return null;
    const start = performance.now();
    if (start < this.#restsUntil || (this.#isSlowAtPhotos && !isAsked)) return null;
    const isFirst = this.#photographer === null;
    this.#photographer ??= new Photographer(this.#renderer, this.#backdrops);
    if (!this.#isPosed) this.#photographer.place([...this.#shown.values()].map((shown) => this.#thing(shown)), this.#lamps);
    this.#isPosed = true;
    this.#bend(0);
    let photo: T;
    try {
      photo = take(this.#photographer);
      if (this.#standsIn()) {
        this.#bend(0);
        photo = take(this.#photographer);
      }
    } finally {
      // Also after a card that failed in the middle: the next drawing is for the screen.
      this.#renderer.setRenderTarget(null);
      this.#bend();
    }
    const took = performance.now() - start;
    this.#isSlowAtPhotos = took > SLOW_MS && !isFirst;
    if (isAsked) {
      if (took > SLOW_MS && this.#hasLooked) this.#restsUntil = start + took * REST;
      this.#hasLooked = true;
    }
    return photo;
  }

  /** What the person sees, `size` pixels long and without the handles, the outlines and the other people. `null` when the graphics card does not answer. */
  picture(hasBackground: boolean, size = PICTURE): OffscreenCanvas | null {
    const card = this.#renderer.getContext();
    if (card.isContextLost()) return null;
    // What went wrong before says nothing about this picture.
    hasRefused(card);
    const { clientWidth, clientHeight } = this.#container;
    const scale = Math.min(size, this.#renderer.capabilities.maxTextureSize) / Math.max(clientWidth, clientHeight);
    const film = new Film(this.#renderer, Math.round(clientWidth * scale), Math.round(clientHeight * scale));
    const thin = this.#thicken();
    this.#lighting.line = scale / this.#renderer.getPixelRatio();
    this.#renderer.transmissionResolutionScale = THROUGH_GLASS;
    try {
      // Nobody keeps a picture of a part that still grows.
      this.#arrive(Infinity);
      this.#place(performance.now());
      this.#shade();
      const { active: camera, distance } = this.#camera;
      const images: ImageData[] = [];
      this.#renderer.setRenderTarget(film.target);
      if (hasBackground) this.#lighting.draw(camera, distance);
      else {
        this.#lighting.drawAlone(camera, distance, [new Color("black"), new Color("white")], () => {
          images.push(film.develop());
          this.#renderer.setRenderTarget(film.target);
        });
      }
      const [image, other] = hasBackground ? [film.develop()] : images;
      if (other) cutOut(image.data, other.data);
      // A picture of this size can be too much for the card, and then there is nothing in it.
      return card.isContextLost() || hasRefused(card) ? null : toCanvas(image);
    } finally {
      this.#renderer.setRenderTarget(null);
      this.#renderer.transmissionResolutionScale = 1;
      this.#lighting.line = 1;
      thin();
      film.dispose();
      // Glass keeps a drawing of the scene as large as the last one, and this gives it back.
      this.#draw();
    }
  }

  /** Shows what a video of the scene has, without anything to work with. `null` goes back to work. */
  preview(filmed: Filmed | null): void {
    this.#strike();
    if (filmed && this.#grab) this.#release(false);
    this.#hover(null);
    this.#filmed = filmed && { ...filmed, stage: null, edges: null };
    this.#border.hidden = !filmed;
    this.#container.classList.toggle("films", filmed !== null);
    this.#shadowIsOld = true;
    this.#draw();
  }

  /** The frames of a video of the scene as it is now. What changes later is not in it. `null` when nothing moves. */
  record({ look, aspect, camera }: Filmed, size: readonly [number, number], frames: number): Recording | null {
    if (!this.#movement) return null;
    const frame = frameIn(this.#size, aspect);
    const { stage, edges } = this.#stageOf(look, frame);
    const active = this.#camera.active;
    const source: Source = camera ? { script: camera } : { view: active.clone(), share: frame.height / this.#size.height };
    const shapes = [...this.#shapes.values()];
    return new Recording(this.#renderer, stage, source, size, frames, () => {
      edges?.dispose();
      // The card got the meshes again when the scene of the view had already let go of them.
      const used = new Set(this.#shapes.values());
      for (const shape of shapes) if (!used.has(shape)) letGo(shape);
    });
  }

  dispose(): void {
    this.#stop();
    this.#strike();
    this.#border.remove();
    this.#mark(this.#chosen, null);
    this.#mark(this.#hovered, null);
    cancelAnimationFrame(this.#frame);
    clearTimeout(this.#calm);
    clearTimeout(this.#pointing);
    this.#others.dispose();
    this.#far.dispose();
    this.#lineWork.keep(new Set());
    for (const dye of this.#dyes.values()) dye.dispose();
    for (const id of [...this.#shapes.keys()]) this.#drop(id);
    this.#materials.dispose();
    this.#outline.dispose();
    this.#gizmo.dispose();
    this.#ball.dispose();
    this.#sideArrow.dispose();
    this.#words.dispose();
    this.#targets.dispose();
    this.#limbs.dispose();
    this.#joints?.free();
    this.#lighting.dispose();
    this.#photographer?.dispose();
    this.#backdrops.dispose();
    this.#wire.dispose();
    this.#renderer.dispose();
    this.#renderer.domElement.remove();
  }

  get #size(): Size {
    const { clientWidth: width, clientHeight: height } = this.#container;
    return { width, height };
  }

  /** A stage with what the person sees now. `size` is of the drawing in points of the page. */
  #stageOf(look: LookId, size: Size): { stage: Stage; edges: Edges | null } {
    const { surface: skin, environment } = LOOKS[look](this.#shading);
    const edges = skin === "wire" ? new Edges(this.#wire.color, 1 / this.#renderer.getPixelRatio(), size) : null;
    const seen = [...this.#shown].filter(([, { group }]) => group.visible);
    const actors = seen.map(([name, { part }]): Actor => {
      const shape = this.#shapes.get(part.geometry)!;
      const places = part.matrices.map((elements) => new Matrix4().fromArray(elements));
      const group = new Group();
      const outline = skin === "wire" ? this.#linesOf(shape) : null;
      if (!outline) {
        const mesh = surface(shape, places, this.#materials, skin === "wire" ? "solid" : skin);
        mesh.userData.solid = true;
        return { name, places, group: group.add(mesh) };
      }
      for (const place of places) {
        const lines = edges!.of(outline);
        lines.applyMatrix4(place);
        group.add(lines);
      }
      return { name, places, group };
    });
    const box = seen.reduce((all, [, { box, sweep }]) => all.union(sweep?.box ?? box), new Box3());
    const skins = new Set(seen.flatMap(([, { part }]) => this.#shapes.get(part.geometry)!.skin ?? []));
    const bend = (second: number) => {
      for (const one of skins) one.bend(second, edges !== null);
      if (skins.size) edges?.follow();
    };
    return { stage: new Stage(this.#renderer, this.#backdrops, environment, this.#lamps, actors, this.#movement, box, bend, skins.size > 0), edges };
  }

  /** The scene changed, so the next picture needs another stage. */
  #strike(): void {
    if (!this.#filmed) return;
    this.#filmed.stage?.dispose();
    this.#filmed.edges?.dispose();
    this.#filmed.stage = this.#filmed.edges = null;
  }

  get #moves(): boolean {
    return !this.#still.matches;
  }

  /** What these parts fill, or the whole scene, also what is hidden. `null` when that is nothing. */
  bounds(parts: Iterable<string> = this.#shown.keys()): Box | null {
    const box = around([...parts].flatMap((name) => this.#shown.get(name) ?? []));
    return box.isEmpty() ? null : { min: box.min.toArray(), max: box.max.toArray() };
  }

  get #selected(): Shown[] {
    return this.#selection.flatMap((name) => this.#shown.get(name) ?? []);
  }

  /** The parts that move with the handles, which are the ones on the screen. */
  get #handled(): Shown[] {
    return this.#movable && !this.#filmed ? this.#selected.filter(({ group }) => group.visible) : [];
  }

  get #center(): Vector3 {
    return around(this.#handled).getCenter(new Vector3());
  }

  /** The middle of the lowest side of what moves, where the view shows it. One that still grows gets its whole size at once in the hand. */
  get #base(): Vector3 {
    const box = this.#handled.reduce((all, shown) => all.union(shown.arrived ? shown.box : drawnBox(shown)), new Box3());
    return box.getCenter(new Vector3()).setZ(tidy(box.min.z));
  }

  /** What the scene stands on: the grid, or its lowest point when that is under the grid. */
  get #ground(): number {
    return Math.min(0, tidy(this.#bounds().min.z));
  }

  #carryTo(motion: Motion | null): void {
    for (const shown of this.#handled) {
      // A new part that still arrives would leave the hand.
      shown.arrived = 0;
      place(shown.group, motion);
    }
  }

  /** Runs before the navigation, and keeps from it what belongs to a gesture. */
  #listen(element: HTMLElement): () => void {
    const at = (event: PointerEvent) => {
      const rect = element.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    const mine = (event: Event) => {
      event.stopImmediatePropagation();
      event.preventDefault();
    };
    const down = (event: PointerEvent) => {
      this.#pointer = at(event);
      if (this.#grab) {
        // Two fingers are for the camera, also when the first one landed on a part.
        if (this.#grab.hand.stands) return this.#release(false);
        mine(event);
        this.#release(event.button === 0);
        return;
      }
      const limb = event.button === 0 ? this.#limbAt(event) : null;
      const picked = event.button === 0 ? this.#handleAt(event) : null;
      // The middle of the arrows is a part of what they move: a click there is a click on it.
      const handle = this.#tool === "move" && picked === "all" ? null : picked;
      const joint = event.button === 0 && handle === null && limb === null ? this.#jointAt(event) : null;
      if (handle === null && joint === null && limb === null) return;
      mine(event);
      element.setPointerCapture(event.pointerId);
      this.#travelled = 0;
      if (limb !== null) this.#take("move", "all", event.pointerId, { joint: limb, from: this.#limbs.at(limb)!, earlier: undefined, isLimb: true });
      else if (joint !== null) this.#lead(joint, event.pointerId);
      else if (handle === "ring") this.#pull(this.#turn(false, this.#pointer), event.pointerId);
      else this.#take(this.#gizmo.tool, handle!, event.pointerId);
    };
    let last: PointerEvent;
    const point = (event: PointerEvent) => {
      if (this.#filmed) return;
      last = event;
      this.#pointing ||= window.setTimeout(() => {
        this.#pointing = 0;
        const ray = this.#rayAt(last.clientX, last.clientY);
        const hit = this.#hit(ray);
        this.#hover(last.pointerType === "touch" || last.buttons || this.#handleAt(last) !== null || this.#limbAt(last) !== null || this.#jointAt(last) !== null ? null : hit, last.clientX, last.clientY);
        this.#events.pointed(this.#placeAt(ray, hit));
        this.#isOverSelection = this.#tool === "move" && this.#handled.some(({ part }) => part.name === hit?.name);
        if (!last.buttons && this.#isOverSelection) element.style.cursor = "grab";
      }, POINT_MS);
    };
    const left = () => {
      clearTimeout(this.#pointing);
      this.#pointing = 0;
      this.#tagged = null;
      this.#limbs.hover(null);
      this.#hover(null);
      this.#isOverSelection = false;
      this.#events.pointed(null);
      // The ball lies over the picture, so the pointer goes from the ring to it without a move here.
      if (this.#gizmo.hover(null)) this.#draw();
    };
    const move = (event: PointerEvent) => {
      const { x, y } = this.#pointer;
      this.#pointer = at(event);
      this.#travelled += Math.abs(this.#pointer.x - x) + Math.abs(this.#pointer.y - y);
      point(event);
      if (this.#grab) {
        // The navigation keeps count of the fingers.
        if (!this.#grab.hand.stands) mine(event);
        if (this.#grab.pointer !== null && this.#grab.pointer !== event.pointerId) return;
        if (this.#grab.hand instanceof Pull) this.#grab.hand.isFree = event.shiftKey;
        this.#grab.hand.follow(this.#pointer);
        this.#carry(event.ctrlKey || event.metaKey);
      } else if (!event.buttons) {
        const handle = this.#handleAt(event);
        const limb = this.#limbAt(event);
        const joint = handle === null && limb === null ? this.#jointAt(event) : null;
        element.style.cursor = handle === null && joint === null && limb === null && !this.#isOverSelection ? "" : "grab";
        this.#tagged = limb;
        const isOther = [this.#gizmo.hover(handle), this.#targets.hover(joint), this.#limbs.hover(limb)];
        if (isOther.includes(true)) this.#draw();
      }
    };
    const up = (event: PointerEvent) => {
      if (!this.#grab || this.#grab.pointer !== event.pointerId) return;
      const { stands, typed } = this.#grab.hand;
      if (!stands) mine(event);
      const isClick = event.type === "pointerup" && this.#travelled < SLIP_PX && !stands && !typed && !this.#grab.lead;
      this.#release(event.type === "pointerup" && !isClick);
      if (!isClick) return;
      // The handles lie over the parts, and a click means the part. Beside all of them it was only a slip.
      const adds = event.shiftKey || event.ctrlKey || event.metaKey;
      const hit = this.#aimedAt(event.clientX, event.clientY, adds);
      if (hit) this.#pick(hit, event.clientX, event.clientY, adds);
    };
    const wheel = (event: Event) => this.#grab && mine(event);
    const options = { capture: true, passive: false };
    element.addEventListener("pointerdown", down, options);
    element.addEventListener("pointermove", move, options);
    element.addEventListener("pointerup", up, options);
    element.addEventListener("pointercancel", up, options);
    for (const kind of ["wheel", ...PINCHES]) element.addEventListener(kind, wheel, options);
    element.addEventListener("pointerleave", left);
    return () => {
      element.removeEventListener("pointerdown", down, options);
      element.removeEventListener("pointermove", move, options);
      element.removeEventListener("pointerup", up, options);
      element.removeEventListener("pointercancel", up, options);
      for (const kind of ["wheel", ...PINCHES]) element.removeEventListener(kind, wheel, options);
      element.removeEventListener("pointerleave", left);
    };
  }

  /** The handle lies over the picture. What is not a pull of it goes to the picture. `take` is what the hand has from there. */
  #letPull(handle: HTMLElement, element: HTMLElement, take: () => Pull | null): void {
    handle.addEventListener("pointerdown", (event) => {
      event.stopPropagation();
      if (event.button !== 0 || handle.hidden) return void element.dispatchEvent(new PointerEvent(event.type, event));
      event.preventDefault();
      const { left, top } = element.getBoundingClientRect();
      this.#pointer = { x: event.clientX - left, y: event.clientY - top };
      const hand = take();
      if (!hand) return;
      element.setPointerCapture(event.pointerId);
      this.#travelled = 0;
      this.#pull(hand, event.pointerId);
    });
    handle.addEventListener("wheel", (event) => {
      event.preventDefault();
      const copy = new WheelEvent(event.type, event);
      // Firefox leaves these out, and they tell a mouse from a trackpad.
      for (const name of ["wheelDeltaX", "wheelDeltaY"] as const) Object.defineProperty(copy, name, { value: (event as WheelLike)[name] });
      element.dispatchEvent(copy);
    }, { passive: false });
    handle.addEventListener("contextmenu", (event) => event.preventDefault());
  }

  /** The hand has a handle with a way of its own, from now until it lets go. */
  #pull(hand: Pull, pointer: number): void {
    this.#grab = { hand, motion: null, pointer, coarse: false, lead: null };
    this.#hover(null);
    this.#carry(false);
  }

  #turn(isBall: boolean, start: Pointer): Turn {
    return new Turn(isBall, this.#sight, this.#center, this.#base, start, this.#pointer);
  }

  get #sight(): Sight {
    const { clientWidth, clientHeight } = this.#container;
    return new Sight(this.#camera.active, new Vector2(clientWidth, clientHeight));
  }

  #lead(joint: string, pointer: number): void {
    const from = this.#targets.at(joint)!;
    this.#take("move", "all", pointer, { joint, from, earlier: this.#aimed.get(joint), isLimb: false });
  }

  /** The hand drags from this place of the page. Returns true when it has the selection from now on. */
  #takeSelection(x: number, y: number, pointer: number): boolean {
    if (this.#filmed || this.#grab || this.#tool !== "move") return false;
    const isHandle = this.#handleAt({ clientX: x, clientY: y }) === "all";
    if (!isHandle && !this.#selection.includes(this.#hit(this.#rayAt(x, y))?.name ?? "")) return false;
    if (this.#events.refuses() || !this.#handled.length) return false;
    const now = this.#pointer;
    const { left, top } = this.#renderer.domElement.getBoundingClientRect();
    this.#pointer = { x: x - left, y: y - top };
    const ground = this.#ground;
    this.#take("move", "all", pointer, null, { base: this.#base, under: (line) => this.#standAt(line, ground) });
    this.#pointer = now;
    this.#grab!.hand.follow(now);
    this.#carry(false);
    return true;
  }

  /** On a level surface of another part, or on the ground. `null` on a slope or a wall, and where the view has no ground. */
  #standAt(line: Raycaster, ground: number): Vector3 | null {
    const own = new Set(this.#handled);
    const set = this.#handled.flatMap(({ part }) => this.#shown.get(part.copyOf ?? "") ?? []);
    let hit = this.#hit(line, own);
    let top = hit && this.#levelAt(hit);
    // One tree goes over the land and between the others, and not up their slopes.
    if (hit && top === null && set.some(({ part }) => part.name === hit!.name)) {
      hit = this.#hit(line, new Set([...own, ...set]));
      top = hit && this.#levelAt(hit);
    }
    if (hit) return top === null ? null : hit.point.setZ(top);
    const { origin, direction } = line.ray;
    const { active, isOrthographic, distance } = this.#camera;
    if (origin.z <= ground || active.getWorldDirection(new Vector3()).z > -FLAT_VIEW) return null;
    const far = direction.z < 0 ? (ground - origin.z) / direction.z : Infinity;
    return line.ray.at(isOrthographic ? far : Math.min(far, distance * FURTHEST), new Vector3()).setZ(ground);
  }

  /** How high the surface is there, or `null` when it leans or looks down. */
  #levelAt({ name, triangle, copy }: Hit): number | null {
    const { part, places } = this.#shown.get(name)!;
    const { positions, indices } = this.#shapes.get(part.geometry)!.source;
    const [a, b, c] = [0, 1, 2].map((k) => new Vector3().fromArray(positions, indices[triangle * 3 + k] * 3).applyMatrix4(places[copy]));
    const normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    // A copy that is mirrored has its corners the other way round.
    return normal.z * Math.sign(places[copy].determinant()) > LEVEL ? tidy(Math.max(a.z, b.z, c.z)) : null;
  }

  #take(tool: Tool, handle: Handle, pointer: number | null, lead: Lead | null = null, footing: Footing | null = null): void {
    const { clientWidth, clientHeight } = this.#container;
    const center = lead ? new Vector3(...lead.from) : this.#center;
    const hand = new Grab(tool, handle, center, this.#camera.active, new Vector2(clientWidth, clientHeight), this.#pointer, footing);
    this.#grab = { hand, motion: null, pointer, coarse: false, lead };
    this.#hover(null);
    if (pointer === null) this.#carry(false);
  }

  #carry(coarse: boolean): void {
    const grab = this.#grab!;
    grab.coarse = coarse;
    grab.motion = this.#asCopies(grab.hand.motion(coarse));
    if (grab.lead?.isLimb) return this.#events.posing(grab.lead.joint, goal(grab.lead, grab.motion));
    if (grab.lead) {
      const isThere = this.#aim(grab.lead, grab.motion);
      const words = describe(grab.motion, grab.hand.axis, grab.hand.typed, this.#unit, grab.lead.joint);
      return this.#events.aiming(grab.lead.joint, isThere ? this.#aimed.get(grab.lead.joint)! : null, words);
    }
    if (grab.hand instanceof Pull) this.#words.show(grab.hand.words(grab.motion), grab.hand.at, this.#container.clientWidth);
    this.#carryTo(grab.motion);
    this.#shadowIsOld = true;
    this.#draw();
    this.#events.grabbed(grab.motion, describe(grab.motion, grab.hand.axis, grab.hand.typed, this.#unit));
  }

  /**
   * What is in the hand can be a set of copies, which not every size is for. One copy turns and grows where the
   * script places it, such as the foot of a tree, when that is not beside it. Several, or a set, grow from under the
   * lowest one, so that they stay on what they stand on.
   */
  #asCopies(motion: Motion): Motion {
    if (!("around" in motion) || this.#grab?.lead) return motion;
    const sets = this.#handled.filter(({ part }) => isSet(part.name) || part.copyOf);
    const [one, other] = this.#handled;
    const place = one?.part.copyOf && !other ? new Vector3().setFromMatrixPosition(one.places[0]) : null;
    const [x, y] = motion.around;
    const isAllCopies = sets.length > 0 && sets.length === this.#handled.length && motion.kind !== "rotate";
    const under: Vec3 = isAllCopies ? [x, y, around(this.#handled).min.z] : motion.around;
    const foot = place && one.box.distanceToPoint(place) < 1e-6 ? place.toArray() : under;
    if (motion.kind !== "scale" || !sets.length) return { ...motion, around: foot };
    return { ...motion, around: foot, by: sizeFor(sets.flatMap(({ part }) => part.matrices), motion.by) };
  }

  /** The target goes with the hand for as long as the joint gets there, and waits at the last such place. */
  #aim({ joint, from }: Lead, motion: Motion): boolean {
    const at = goal({ from }, motion);
    if (!this.#pose(new Map(this.#aimed).set(joint, at))) return false;
    this.#aimed.set(joint, at);
    this.#targets.move(joint, at);
    return true;
  }

  /** Draws the parts where the joints put them. Returns false when the joints cannot, and then nothing moves. */
  #pose(targets: ReadonlyMap<string, Vec3> = this.#aimed): boolean {
    const placed = this.#joints?.pose(targets);
    if (!placed) return false;
    this.#putAll(placed);
    for (const part of new Set(placed.map(({ part }) => part))) {
      const shown = this.#shown.get(part);
      if (!shown) continue;
      // A new part that still arrives would leave the joint.
      shown.arrived = 0;
      place(shown.group, null);
    }
    this.#shadowIsOld = true;
    this.#draw();
    return true;
  }

  /** Returns false when all of them are there already. */
  #putAll(placed: Placed[]): boolean {
    const moved = new Set<Shown>();
    for (const one of placed) {
      const shown = this.#shown.get(one.part);
      if (shown && put(shown, one)) moved.add(shown);
    }
    for (const shown of moved) {
      shown.isPosed = true;
      shown.box = boxOf(this.#shapes.get(shown.part.geometry)!, shown.places);
      const solid = solidOf(shown.group);
      if (solid instanceof InstancedMesh) solid.computeBoundingSphere();
    }
    if (!moved.size) return false;
    this.#shadowIsOld = true;
    return true;
  }

  /** Puts everything where it is at the second of now. Returns false when the scene looks as it did. */
  #showMoment(): boolean {
    if (!this.#movement) return false;
    this.#bend();
    let isOther = this.#putAll(this.#movement.at(this.#player.second));
    for (const shown of this.#shown.values()) {
      const shape = this.#shapes.get(shown.part.geometry)!;
      if (!shape.skin) continue;
      shown.box = boxOf(shape, shown.places);
      this.#shadowIsOld = isOther = true;
    }
    this.#events.ticked(this.#player.second);
    return isOther;
  }

  /** Puts the skin of the people where it is at a second. A photo or a video can have left it at another one. */
  #bend(second = this.#player.second): void {
    for (const { skin } of this.#shapes.values()) skin?.bend(second, this.#shading === "wire");
  }

  #bendOnCard(shape: Shape, isOnCard: boolean): void {
    if (!shape.skin || shape.skin.isOnCard === isOnCard) return;
    shape.skin.isOnCard = isOnCard;
    if (!shape.far) return;
    const few = { indices: shape.far.getIndex()!.array as Uint32Array, groups: shape.far.groups.map(({ start, count, materialIndex }) => ({ start, count, material: materialIndex! })) };
    this.#dropFar(shape);
    shape.far = withFew(drawnOf(shape), few);
  }

  /** The card refused the program that bends a skin, so it draws the people as it did all the rest. Returns true when that is new. */
  #standsIn(): boolean {
    if (this.#canBend || ![...this.#shapes.values()].some(({ skin }) => skin?.isOnCard)) return false;
    for (const shape of this.#shapes.values()) this.#bendOnCard(shape, false);
    return true;
  }

  /** Finds out where the parts go while the scene plays. The camera, the light and the floor are set for all of it, so they stay still. */
  #sweep(): void {
    const movement = this.#movement;
    if (!movement) return;
    const swept = new Map<string, number[][]>();
    const nodes = Math.max(1, movement.at(0).length);
    const steps = Math.min(MOMENTS_IN_VIEW, Math.max(2, Math.floor(MOST_IN_VIEW / nodes)));
    for (let step = 0; step <= steps; step++) {
      for (const { part, matrix } of movement.at((movement.seconds * step) / steps)) {
        const matrices = swept.get(part) ?? [];
        matrices.push(Array.from(matrix));
        swept.set(part, matrices);
      }
    }
    for (const [name, matrices] of swept) {
      const shown = this.#shown.get(name);
      if (shown) shown.sweep = { matrices, box: boxOf(this.#shapes.get(shown.part.geometry)!, matrices.map((elements) => new Matrix4().fromArray(elements))) };
    }
    for (const shown of this.#shown.values()) {
      const samples = this.#shapes.get(shown.part.geometry)!.skin?.samples(movement.seconds, steps);
      if (!samples) continue;
      const fills = samples.map(({ points, box }, step) => {
        const places = shown.part.matrices.map((elements) => new Matrix4().fromArray(elements));
        for (const { part, copy, matrix } of movement.at((movement.seconds * step) / steps)) if (part === shown.part.name) places[copy].fromArray(matrix);
        return { positions: placed(points, places), box: places.reduce((all, place) => all.union(box.clone().applyMatrix4(place)), new Box3()) };
      });
      const positions = Float32Array.from(fills.flatMap(({ positions }) => Array.from(positions)));
      shown.sweep = { matrices: [new Matrix4().toArray()], positions, box: fills.reduce((all, { box }) => all.union(box), new Box3()) };
    }
  }

  /** A joint is posed at the start of a motion, because that is where the joints know the parts. */
  get #aims(): boolean {
    return this.#canAim && !this.#filmed && (!this.#movement || (!this.#player.isPlaying && this.#player.second === 0));
  }

  /** A gesture can start before the scene of the one before it is here. It goes on in the new scene. */
  #keepHold(): void {
    // The hand went on since that scene was asked for.
    if (this.#isAhead) return void this.#pose();
    if (!this.#grab) return;
    const { lead } = this.#grab;
    // The hand goes on from where it took that part, and the body comes after it.
    if (lead?.isLimb) return;
    if (lead) {
      const from = this.#targets.at(lead.joint);
      if (!from) return this.#release(false);
      [lead.from, lead.earlier] = [from, undefined];
      const at = new Vector3(...from);
      this.#grab.hand.recenter(at, at);
      if (this.#grab.motion) this.#carry(this.#grab.coarse);
      return;
    }
    if (!this.#handled.length) return this.#release(false);
    this.#grab.hand.recenter(this.#center, this.#base);
    if (this.#grab.motion) this.#carry(this.#grab.coarse);
  }

  #release(keep: boolean): void {
    const { motion, lead, hand } = this.#grab!;
    this.#grab = null;
    this.#words.hide();
    // The pointer can be far from the handle by now. It lights up again when it is over one.
    this.#gizmo.hover(null);
    if (hand instanceof Turn && keep) this.#ball.leave(motion);
    if (lead?.isLimb) {
      const isMoved = keep && motion && moves(motion);
      this.#draw();
      return isMoved ? this.#events.posed(lead.joint, goal(lead, motion)) : this.#events.dropped(null);
    }
    if (lead) return this.#releaseTarget(lead, keep);
    const kept = keep && motion && moves(motion) ? motion : null;
    if (!kept) this.#carryTo(null);
    this.#refresh();
    this.#events.dropped(kept);
  }

  #releaseTarget({ joint, from, earlier }: Lead, keep: boolean): void {
    this.#targets.hover(null);
    const at = this.#aimed.get(joint);
    if (keep && at && at.some((value, i) => value !== from[i])) {
      this.#draw();
      return this.#events.aimed(joint, at);
    }
    // The joints of a scene that is ahead have the target of the hand.
    const back = earlier ?? (this.#isAhead ? from : null);
    if (back) this.#aimed.set(joint, back);
    else this.#aimed.delete(joint);
    this.#targets.move(joint, from);
    this.#pose();
    this.#draw();
    this.#events.dropped(null);
  }

  #build(part: Part, arrived: number): Shown {
    const shape = this.#shapes.get(part.geometry)!;
    const { source } = shape;
    const group = new Group();
    const places = part.matrices.map((elements) => new Matrix4().fromArray(elements));
    const edges = this.#shading === "wire" ? this.#linesOf(shape) : null;
    if (edges) {
      for (const place of places) {
        const lines = new LineSegments(edges, this.#wire);
        lines.applyMatrix4(place);
        group.add(lines);
      }
    }
    const shading = this.#shading === "wire" ? "solid" : this.#shading;
    const mesh = surface(shape, places, this.#materials, shading);
    if (this.#shading === "wire") mesh.castShadow = false;
    // Wire mode still needs the surface, to be picked and outlined.
    if (edges) mesh.layers.set(UNSEEN);
    mesh.userData.solid = true;
    group.add(mesh);
    this.#scene.add(group);
    if (!shape.skin) shape.mesh.computeBoundingBox();
    return { part, group, places, box: boxOf(shape, places), isFar: false, arrived, isPosed: false, sweep: null };
  }

  /** `null` while the lines of a part with many triangles are on their way. */
  #linesOf(shape: Shape): BufferGeometry | null {
    if (shape.edges || shape.hasNoLines) return shape.edges;
    if (isLarge(shape)) {
      this.#lineWork.want(shape.source.id, shape.source);
      return null;
    }
    return (shape.edges = edgesOf(shape));
  }

  /** A line of WebGL is one point wide, however small the points are. This gives the wireframe the width that it has on the screen, until the result is called. */
  #thicken(): () => void {
    if (this.#shading !== "wire") return () => {};
    // The width is in points of the page, and holds for a film of any size.
    const material = new LineMaterial({ color: this.#wire.color, toneMapped: false, linewidth: 1 / this.#renderer.getPixelRatio() });
    const shapes = new Map<BufferGeometry, LineSegmentsGeometry>();
    const lines = [...this.#shown.values()].flatMap(({ group }) => group.children.filter((child) => child instanceof LineSegments));
    const thick = lines.map((line) => {
      const shape = shapes.get(line.geometry) ?? new LineSegmentsGeometry().setPositions(endsOf(line.geometry));
      shapes.set(line.geometry, shape);
      const copy = new LineSegments2(shape, material);
      copy.applyMatrix4(line.matrix);
      line.parent!.add(copy);
      line.visible = false;
      return copy;
    });
    return () => {
      for (const line of lines) line.visible = true;
      for (const copy of thick) copy.removeFromParent();
      for (const shape of shapes.values()) shape.dispose();
      material.dispose();
    };
  }

  #remove({ group }: Shown): void {
    this.#scene.remove(group);
    for (const child of group.children) if (child instanceof InstancedMesh) child.dispose();
  }

  #drop(id: string): void {
    const shape = this.#shapes.get(id);
    if (!shape) return;
    this.#dropFar(shape);
    letGo(shape);
    shape.edges?.dispose();
    this.#shapes.delete(id);
  }

  #dropFar(shape: Shape): void {
    if (shape.far) dropFew(shape.far);
    shape.far = null;
  }

  /** Everything on the screen, in the light and the materials of now, with the tone of a colour that is still in the hand. */
  #dress(): void {
    this.#lighting.use(ENVIRONMENTS[this.#shading], this.#lamps);
    for (const [name, shown] of this.#shown) {
      this.#remove(shown);
      this.#shown.set(name, this.#build(shown.part, 0));
    }
    this.#putTone();
    this.#sweep();
    this.#showMoment();
    this.#refresh();
    this.#keepHold();
  }

  /**
   * A graphics card that was lost comes back empty. three.js sends the shapes again, but what was
   * drawn into a texture is gone, and after a crash also what the browser painted for one.
   */
  #paintAgain(): void {
    this.#materials.forget();
    this.#backdrops.dispose();
    this.#photographer?.dispose();
    this.#photographer = null;
    this.#isPosed = false;
    this.#dress();
  }

  #refresh(): void {
    for (const [name, { group }] of this.#shown) group.visible = !this.#hidden.has(name);
    this.#shadowIsOld = true;
    this.#strike();
    this.#draw();
  }

  /** The parts in the view. The handles of a person count too: the one of the head is over it. */
  get #solids(): Solid[] {
    const shown = [...this.#shown.values()].filter(({ group }) => group.visible).map((shown) => this.#solid(shown));
    return this.#poses ? [...shown, this.#limbs.solid] : shown;
  }

  /** How far the part goes along each of these ways. `null` when it is not in the view, or there more than once. */
  spansOf(name: string, ways: readonly [Vec3, Vec3, Vec3]): Vec3 | null {
    const { part } = this.#shown.get(name) ?? {};
    if (part?.matrices.length !== 1) return null;
    const [m] = part.matrices;
    const { positions } = this.#shapes.get(part.geometry)!.source;
    return ways.map(([x, y, z]) => spanOf(positions, [0, 4, 8].map((k) => m[k] * x + m[k + 1] * y + m[k + 2] * z) as Vec3)) as Vec3;
  }

  /** It has all the places of a part that moves. */
  #solid({ part, box, sweep }: Shown): Solid {
    return { positions: this.#shapes.get(part.geometry)!.source.positions, matrices: part.matrices, box, ...sweep };
  }

  #thing(shown: Shown): Thing {
    const places = shown.part.matrices.map((elements) => new Matrix4().fromArray(elements));
    const shape = this.#shapes.get(shown.part.geometry)!;
    const mesh = surface(shape, places, this.#materials, "material");
    // A photo is of the start.
    const start = shape.skin ? new Box3().setFromArray(shape.source.positions) : null;
    const box = start ? places.reduce((all, place) => all.union(start.clone().applyMatrix4(place)), new Box3()) : shown.sweep ? boxOf(shape, places) : shown.box;
    return { name: shown.part.name, mesh, solid: { positions: shape.source.positions, matrices: shown.part.matrices, box } };
  }

  #bounds(): Box3 {
    return this.#solids.reduce((all, { box }) => all.union(box), new Box3());
  }

  /** What the parts fill where they are drawn now, which is not `#bounds` while one is in the hand or grows. */
  #filled(): Box3 {
    return [...this.#shown.values()].reduce((all, shown) => (shown.group.visible ? all.union(drawnBox(shown, shown.sweep?.box)) : all), new Box3());
  }

  /** Whether the whole part is in the view. */
  #sees(name: string): boolean {
    const box = this.#shown.get(name)?.box;
    if (!box) return false;
    const corner = new Vector3();
    for (let i = 0; i < 8; i++) {
      corner.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(this.#camera.active);
      if (Math.abs(corner.x) > 1 || Math.abs(corner.y) > 1) return false;
    }
    return true;
  }

  /** How much of the box around the scene is in the view, from 0 to 1. Nothing is missing from an empty one. */
  #share(): number {
    const box = this.#bounds();
    if (box.isEmpty()) return 1;
    const { min, max } = box;
    const { projectionMatrix, matrixWorldInverse } = this.#camera.active;
    const view = new Frustum().setFromProjectionMatrix(projectionMatrix.clone().multiply(matrixWorldInverse));
    const steps = Array.from({ length: 9 }, (_, i) => i / 8);
    const point = new Vector3();
    const isSeen = (x: number, y: number, z: number) => view.containsPoint(point.set(x, y, z).multiply(max.clone().sub(min)).add(min));
    return steps.flatMap((x) => steps.flatMap((y) => steps.filter((z) => isSeen(x, y, z)))).length / steps.length ** 3;
  }

  /** How much of the view the box around the scene takes, from side to side or from top to bottom, from 0 to 1. An empty one is not too small. */
  #span(): number {
    const box = this.#bounds();
    if (box.isEmpty()) return 1;
    const { min, max } = box;
    const { projectionMatrix, matrixWorldInverse } = this.#camera.active;
    const seen = new Box2();
    const corner = new Vector3();
    let behind = 0;
    for (let i = 0; i < 8; i++) {
      corner.set(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z).applyMatrix4(matrixWorldInverse);
      if (corner.z >= 0) {
        behind++;
        continue;
      }
      corner.applyMatrix4(projectionMatrix).clampScalar(-1, 1);
      seen.expandByPoint(new Vector2(corner.x, corner.y));
    }
    // The camera is in the middle of it.
    if (behind) return behind < 8 ? 1 : 0;
    const { x, y } = seen.getSize(new Vector2());
    return Math.min(x, y) > 0 ? Math.max(x, y) / 2 : 0;
  }

  #followScene(): void {
    const box = this.#bounds();
    // A part that fits in the box around the others can still be out of the view: a corner of it is nearer than they are.
    if (box.isEmpty() || (box.equals(this.#framed) && this.#camera.holds(this.#solids))) return;
    const first = this.#framed.isEmpty();
    this.#framed.copy(box);
    this.#camera.frame(this.#solids, this.#moves && !first);
    this.#draw();
  }

  /** None once the part is let go, also before the next frame takes the handles away. */
  #handleAt({ clientX, clientY, pointerType }: Pick<PointerEvent, "clientX" | "clientY"> & Partial<PointerEvent>): Handle | "ring" | null {
    const handle = this.#handled.length && !this.#poses ? this.#gizmo.pick(this.#rayAt(clientX, clientY)) : null;
    // On a small screen the line lies where a finger turns the view. The ball is there for it.
    return handle === "ring" && pointerType === "touch" ? null : handle;
  }

  #jointAt(event: PointerEvent): string | null {
    return this.#aims ? this.#targetOf(this.#targets, event) : null;
  }

  #limbAt(event: PointerEvent): string | null {
    return this.#poses ? this.#targetOf(this.#limbs, event) : null;
  }

  #targetOf(targets: Targets, { clientX, clientY, pointerType }: PointerEvent): string | null {
    const { left, top, width, height } = this.#renderer.domElement.getBoundingClientRect();
    return targets.pick({ x: clientX - left, y: clientY - top }, pointerType === "touch" ? "touch" : "mouse", this.#camera.active, width, height);
  }

  /** The handles of a person are there. */
  get #poses(): boolean {
    return this.#tool === "pose" && this.#handled.length === 1 && this.#limbs.children.length > 0;
  }

  #pick(hit: Hit | null, x: number, y: number, adds: boolean): void {
    this.#events.picked(hit?.name ?? null, adds, hit && !adds && hit.name === this.#opened ? this.#piecesOf(hit.name)!.at(hit.name, this.#placeOf(hit.name), hit.triangle, this.#under(hit, x, y).edge) : null, hit?.copy ?? 0);
  }

  /** The part whose faces a click finds: the only selected one, when a person can change it. The faces of someone who moves are not where they were. */
  get #opened(): string | null {
    const [shown, other] = this.#handled;
    return shown && !other && this.#selection.length === 1 && shown.places.length === 1 && !shown.part.copyOf && !this.#shapes.get(shown.part.geometry)!.skin && hasSides(shown.part) ? shown.part.name : null;
  }

  #piecesOf(part: string): Pieces | null {
    const shown = this.#shown.get(part)?.part;
    const shape = shown && hasSides(shown) ? this.#shapes.get(shown.geometry) : undefined;
    return shape ? (shape.pieces ??= new Pieces(shape.source)) : null;
  }

  /** Where the script puts the part. */
  #placeOf(part: string): Matrix4 {
    return new Matrix4().fromArray(this.#shown.get(part)!.part.matrices[0]);
  }

  /** Puts a line around a face instead of the last one. */
  #mark(last: Mark | null, next: Pick<Piece, "part" | "face" | "edge"> | null): Mark | null {
    const pieces = next && this.#piecesOf(next.part);
    if (last && next && last.pieces === pieces && last.part === next.part && isSame(last, next)) return last;
    last?.mesh.geometry.dispose();
    return next && pieces ? { part: next.part, face: next.face, edge: next.edge, pieces, mesh: pieces.mesh(next.face, next.edge) } : null;
  }

  /** The face under the pointer has a line around it before the click. A slow card draws nothing that nobody asked for. */
  #hover(hit: Hit | null, x = 0, y = 0): void {
    const before = this.#hovered;
    const isOpen = hit !== null && hit.name === this.#opened && !this.#grab && !this.#isSlow;
    const shape = isOpen ? this.#shapes.get(this.#shown.get(hit.name)!.part.geometry)! : null;
    const isShown = shape && (shape.pieces || shape.source.indices.length / 3 <= MOST_TO_HOVER);
    this.#hovered = this.#mark(before, isShown ? { part: hit!.name, ...this.#under(hit!, x, y) } : null);
    if (this.#hovered !== before) this.#draw();
  }

  /** What a click there is about. Beside an edge of the part that is chosen it is about that edge, also when another part is behind it. */
  #aimedAt(x: number, y: number, adds = false): Hit | null {
    const hit = this.#hit(this.#rayAt(x, y));
    const open = this.#opened;
    if (!open || adds || hit?.name === open) return hit;
    for (const far of [EDGE_PX / 4, EDGE_PX / 2, EDGE_PX]) {
      for (const [dx, dy] of AROUND) {
        const beside = this.#hit(this.#rayAt(x + far * dx, y + far * dy));
        if (beside?.name === open && this.#under(beside, x, y).edge) return beside;
      }
    }
    return hit;
  }

  /** The nearest part that the ray meets, apart from the ones that it goes through. */
  #hit(ray: Raycaster, through?: ReadonlySet<Shown>): Hit | null {
    let nearest: Hit | null = null;
    for (const [name, shown] of this.#shown) {
      const solid = shown.group.visible && !through?.has(shown) && solidOf(shown.group);
      if (!solid) continue;
      const { geometry } = solid;
      const shape = this.#shapes.get(shown.part.geometry)!;
      // The faces that a click finds are the ones of the scene.
      if (this.#dyes.get(name)?.hasOwnShape) solid.geometry = shape.mesh;
      const [hit] = isLarge(shape) ? (shape.blocks ??= new Blocks(shape.source)).hits(ray, solid) : ray.intersectObject(solid, false);
      solid.geometry = geometry;
      if (hit && hit.distance < (nearest?.distance ?? Infinity)) nearest = { name, distance: hit.distance, point: hit.point, triangle: hit.faceIndex!, copy: hit.instanceId ?? 0 };
    }
    return nearest;
  }

  /** On the surface of a part, or beside the scene when there is none. */
  #placeAt(ray: Raycaster, hit: Hit | null): [number, number, number] {
    if (hit) return hit.point.toArray();
    const camera = this.#camera.active;
    const back = camera.getWorldDirection(new Vector3()).negate();
    const beside = new Plane().setFromNormalAndCoplanarPoint(back, new Vector3(...this.#camera.pose.target));
    return (ray.ray.intersectPlane(beside, new Vector3()) ?? new Vector3()).toArray();
  }

  #rayAt(clientX: number, clientY: number): Raycaster {
    const rect = this.#renderer.domElement.getBoundingClientRect();
    return rayFrom(this.#camera.active, ((clientX - rect.left) / rect.width) * 2 - 1, 1 - ((clientY - rect.top) / rect.height) * 2);
  }

  #resize(): void {
    const { clientWidth: width, clientHeight: height } = this.#container;
    if (!width || !height) return;
    const pixelRatio = Math.min(devicePixelRatio, 2);
    this.#renderer.setPixelRatio(pixelRatio);
    this.#renderer.setSize(width, height, false);
    // Its lines are as wide as the size of the view says.
    if (this.#filmed?.edges) this.#strike();
    this.#outline.resize(width, height, pixelRatio);
    this.#camera.resize(width / height, width > NARROW_PX ? undefined : { left: BESIDE_PX.left / width, right: BESIDE_PX.right / width });
    if (this.#following === "scene") this.#camera.frame(this.#solids, false);
    this.#render(performance.now(), this.#isSlow);
  }

  /** Draws in the next frame. Nothing is drawn while nothing changes. */
  #draw(): void {
    if (this.#frame) return;
    const asked = performance.now();
    this.#frame = requestAnimationFrame((now) => {
      this.#frame = 0;
      this.#pace.came(performance.now() - asked);
      this.#render(now, this.#isSlow);
    });
  }

  /** Puts the camera and the parts where they are at this moment. Returns true while something moves. */
  #place(now: number): boolean {
    const moving = this.#camera.update(now);
    if (this.#player.tick(now, this.#grab !== null)) this.#showMoment();
    const arriving = this.#arrive(now);
    return moving || arriving || (this.#player.isPlaying && !this.#grab);
  }

  /** Puts the shadows and the skin of the people where the parts are. */
  #shade(): void {
    this.#bend();
    if (!this.#shadowIsOld) return;
    this.#shadowIsOld = false;
    this.#lighting.fit(this.#filled());
  }

  /** Gives fewer triangles to what is far away, until the result is called. Only the view has them: a click, a photo, a video and a saved picture meet the whole shape. */
  #thin(camera: TurntableCamera["active"]): () => void {
    if (this.#shading === "wire") return () => {};
    if (this.#grab) this.#far.wait();
    const { height } = this.#renderer.getDrawingBufferSize(new Vector2());
    const error = FAR_ERROR * (IN_A_METRE[this.#unit] ?? 1);
    const thinned: { solid: Mesh; mesh: BufferGeometry }[] = [];
    for (const [name, shown] of this.#shown) {
      const shape = this.#shapes.get(shown.part.geometry)!;
      if (!shown.group.visible || (shape.source.indices.length / 3) * shown.places.length < HEAVY) continue;
      shown.isFar = isFar(camera, height, drawnBox(shown), shown.places, error, shown.isFar);
      // Fewer triangles are in the order of the scene, which is not the one of a side that gets its first colour.
      if (!shown.isFar || this.#dyes.get(name)?.hasOwnShape) continue;
      if (!shape.far) {
        this.#far.want(shape.source.id, shape.source, error);
        continue;
      }
      const solid = solidOf(shown.group)!;
      // three.js looks for it in every picture. The skin of someone who moves has another one for each scene.
      const mesh = drawnOf(shape);
      if (!mesh.boundingSphere) mesh.computeBoundingSphere();
      shape.far.boundingSphere = mesh.boundingSphere;
      solid.geometry = shape.far;
      thinned.push({ solid, mesh });
    }
    return () => {
      for (const { solid, mesh } of thinned) solid.geometry = mesh;
    };
  }

  get #isSlow(): boolean {
    return this.#pace.isSlow && this.#shading === "material";
  }

  /** What takes long, after everything stopped. */
  #settle(): void {
    // A frame that is still to come draws what moves, and then waits again.
    if (this.#frame) return;
    const start = performance.now();
    this.#render(start);
    this.#pace.sent(this.#renderer.getContext() as WebGL2RenderingContext, start);
  }

  /** On a slow card it leaves out what takes long while something moves. */
  #render(now: number, isSlow = false): void {
    clearTimeout(this.#calm);
    const moving = this.#place(now);
    if (this.#filmed) return this.#renderFilmed(this.#filmed, moving, isSlow && moving);
    const camera = this.#camera.active;
    camera.updateMatrixWorld();
    const view = camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse);
    const wasPointing = this.#isPointing;
    this.#isPointing = this.#others.draw(camera, now, this.#moves);
    const isMoving = moving || wasPointing || this.#isPointing || this.#isChanging || Boolean(this.#grab?.motion) || !view.equals(this.#view);
    const isInHurry = isSlow && isMoving;
    this.#view = view;
    this.#isChanging = false;
    if (isInHurry) this.#calm = window.setTimeout(() => this.#settle(), CALM_MS);
    const thick = this.#thin(camera);
    try {
      this.#shade();
      this.#lighting.draw(camera, this.#camera.distance, isInHurry);
    } finally {
      thick();
    }
    if (this.#standsIn()) return this.#render(now, isSlow);
    for (const { selected, color } of this.#others.all) if (selected) this.#drawOutline([selected], color, camera);
    this.#drawOutline(this.#selection.slice(0, -1), REST_OF_SELECTION, camera);
    this.#drawOutline(this.#selection.slice(-1), this.#chosen ? REST_OF_SELECTION : SELECTION, camera);
    if (this.#receiver) this.#drawOutline([this.#receiver], SELECTION, camera);
    if (!this.#hovered || !this.#chosen || !isSame(this.#hovered, this.#chosen)) this.#drawMark(this.#hovered, HOVERED, camera);
    this.#drawMark(this.#chosen, 1, camera);
    this.#drawHandles(camera);
    this.#events.turned(new Matrix4().makeRotationFromQuaternion(new Quaternion().copy(camera.quaternion).invert()).toArray());
    if (moving || this.#isPointing) this.#draw();
  }

  /** The picture of the video, in its place in the view. */
  #renderFilmed(filmed: Preview, moving: boolean, isInHurry: boolean): void {
    const size = this.#size;
    const { second } = this.#player;
    const frame = frameIn(size, filmed.aspect);
    if (!filmed.stage) Object.assign(filmed, this.#stageOf(filmed.look, size));
    const stage = filmed.stage!;
    stage.goTo(second);
    const source: Source = filmed.camera ? { script: this.#cameraAt(filmed.camera, second) } : { view: this.#camera.active, share: frame.height / size.height };
    stage.draw(this.#shot.aim(source, second, filmed.aspect, stage.box), { ...frame, whole: size }, isInHurry);
    if (this.#standsIn()) return this.#renderFilmed(filmed, moving, isInHurry);
    if (isInHurry) this.#calm = window.setTimeout(() => this.#settle(), CALM_MS);
    Object.assign(this.#border.style, { left: `${frame.left}px`, top: `${frame.top}px`, width: `${frame.width}px`, height: `${frame.height}px` });
    if (moving) this.#draw();
  }

  #drawOutline(parts: readonly string[], color: string, camera: TurntableCamera["active"]): void {
    const lent: Mesh[] = [];
    const solids = parts.flatMap((name) => {
      const shown = this.#shown.get(name);
      const solid = shown ? shown.group.visible && solidOf(shown.group) : this.#lend(name);
      if (solid && !shown) lent.push(solid);
      return solid || [];
    });
    if (!solids.length) return;
    for (const solid of solids) solid.layers.enable(OUTLINED);
    this.#outline.draw(this.#renderer, this.#scene, camera, color);
    for (const solid of solids) solid.layers.disable(OUTLINED);
    for (const solid of lent) solid.removeFromParent();
  }

  /** A copy that only a friend has chosen is one of many in the mesh of its set here, so its line needs a mesh of its own. */
  #lend(name: string): Mesh | null {
    const copy = copyIn(name);
    const shown = copy && this.#shown.get(copy.set);
    const place = shown?.group.visible && shown.places[indexOf(shown.part, copy!.number)];
    if (!place) return null;
    const mesh = new Mesh(this.#shapes.get(shown.part.geometry)!.mesh);
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(place);
    mesh.matrixWorldNeedsUpdate = true;
    shown.group.add(mesh);
    return mesh;
  }

  /** The face is in the scene only for its line, so no picture has it. */
  #drawMark(mark: Mark | null, strength: number, camera: TurntableCamera["active"]): void {
    const shown = mark && this.#shown.get(mark.part);
    // A new scene can come before somebody looks for the face in it.
    if (!shown?.group.visible || this.#shapes.get(shown.part.geometry)?.pieces !== mark!.pieces) return;
    const { mesh } = mark!;
    shown.group.updateMatrix();
    mesh.matrix.multiplyMatrices(shown.group.matrix, shown.places[0]);
    mesh.matrixWorldNeedsUpdate = true;
    this.#scene.add(mesh);
    this.#outline.draw(this.#renderer, this.#scene, camera, SELECTION, strength, mark!.edge !== null);
    this.#scene.remove(mesh);
  }

  #drawHandles(camera: TurntableCamera["active"]): void {
    const { hand, lead } = this.#grab ?? {};
    const pull = hand instanceof Turn ? this.#grab : null;
    this.#gizmo.visible = this.#handled.length > 0 && !this.#poses && (!this.#grab || pull !== null);
    if (this.#gizmo.visible && this.#gizmo.turns && this.#gizmo.tool === "move") {
      this.#ball.show(this.#sight, this.#center, sizeAt(this.#center, camera), pull?.motion ?? null, pull !== null);
    } else this.#ball.hide();
    const isPulled = hand instanceof SidePull;
    if (this.#side && !this.#filmed && !this.#poses && (!this.#grab || isPulled)) this.#sideArrow.show(this.#sight, this.#side.at, this.#side.out, this.#center, sizeAt(this.#side.at, camera), isPulled);
    else this.#sideArrow.hide();
    this.#targets.visible = this.#aims && this.#targets.children.length > 0 && (!this.#grab || lead?.isLimb === false);
    this.#limbs.visible = this.#poses && (!this.#grab || lead?.isLimb === true);
    const { clientWidth, clientHeight } = this.#container;
    const tag = this.#limbs.visible && !this.#grab && this.#tagged !== null ? this.#limbs.spot(this.#tagged, camera, clientWidth, clientHeight) : null;
    this.#tag.hidden = !tag;
    if (tag) {
      this.#tag.textContent = nameOf(this.#tagged!);
      this.#tag.style.transform = `translate(${tag.x + 16}px, ${tag.y - 13}px)`;
    }
    if (!this.#gizmo.visible && !this.#targets.visible && !this.#limbs.visible) return;
    if (this.#gizmo.visible) this.#gizmo.follow(this.#center, camera, pull && turned(pull.motion));
    if (this.#targets.visible) this.#targets.follow(camera, clientHeight);
    if (this.#limbs.visible) this.#limbs.follow(camera, clientHeight);
    const { autoClear } = this.#renderer;
    this.#renderer.autoClear = false;
    this.#renderer.clearDepth();
    this.#renderer.render(this.#overlay, camera);
    this.#renderer.autoClear = autoClear;
  }

  /** New parts grow into place. Returns true while one still does. */
  #arrive(now: number): boolean {
    let arriving = false;
    for (const shown of this.#shown.values()) {
      if (!shown.arrived) continue;
      this.#shadowIsOld = true;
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
}

/** Without room for a drawing, a card leaves it empty and goes on. This also forgets the errors that it finds. */
function hasRefused(card: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  let isRefused = false;
  for (let error = card.getError(); error !== card.NO_ERROR; error = card.getError()) {
    isRefused ||= error === card.OUT_OF_MEMORY || error === card.INVALID_FRAMEBUFFER_OPERATION;
  }
  return isRefused;
}

/** The surface of a part, which is there in every shading. */
const solidOf = (group: Group): Mesh | undefined => group.children.find((child): child is Mesh => child.userData.solid);

/** Someone who moves has another surface at each moment, and never so many triangles. */
const isLarge = ({ skin, source }: Shape): boolean => !skin && source.indices.length / 3 > MANY;

const edgesOf = ({ skin, mesh }: Shape): BufferGeometry => skin?.edges() ?? new EdgesGeometry(mesh, 1);

/** Without any place, as it is now */
const filledBy = ({ skin, mesh }: Shape): Box3 => skin?.box ?? mesh.boundingBox!;

/** The corners that the graphics card has */
const drawnOf = ({ skin, mesh }: Shape): BufferGeometry => skin?.drawn ?? mesh;

function letGo({ skin, mesh }: Shape): void {
  mesh.dispose();
  skin?.dispose();
}

function boxOf(shape: Shape, places: readonly Matrix4[]): Box3 {
  const own = filledBy(shape);
  return places.reduce((box, place) => box.union(own.clone().applyMatrix4(place)), new Box3());
}

/** What a part fills where it is drawn now, which is not its `box` while it is in the hand or grows. */
function drawnBox({ group, box }: Shown, whole = box): Box3 {
  group.updateMatrix();
  return whole.clone().applyMatrix4(group.matrix);
}

/** Corners are stored with seven digits, and what comes after those is noise. */
const tidy = (value: number) => Number(value.toPrecision(7));

/** Shows a motion before the engine makes it real. */
function place(group: Group, motion: Motion | null): void {
  group.position.set(0, 0, 0);
  group.rotation.set(0, 0, 0);
  group.scale.set(1, 1, 1);
  // A pulled side comes with the next scene.
  if (!motion || motion.kind === "pull") return;
  if (motion.kind === "move") {
    group.position.set(...motion.by);
    return;
  }
  const center = new Vector3(...motion.around);
  if (motion.kind === "scale") group.scale.set(...motion.by);
  if (motion.kind === "turn") group.scale.setScalar(motion.factor);
  if (motion.kind !== "scale") group.quaternion.setFromAxisAngle(new Vector3().setComponent(motion.kind === "turn" ? 2 : motion.axis, 1), (motion.degrees * Math.PI) / 180);
  group.position.copy(center).sub(center.clone().multiply(group.scale).applyQuaternion(group.quaternion));
}

/** The box around the parts. */
const around = (parts: Shown[]): Box3 => parts.reduce((all, { box }) => all.union(box), new Box3());

export const sameNames = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((name, i) => name === b[i]);

const moves = (motion: Motion) => motion.kind === "pull" ? motion.by !== 0 : (motion.kind === "rotate" || motion.kind === "turn" ? motion.degrees !== 0 || turned(motion).factor !== 1 : motion.by.some((value) => value !== (motion.kind === "move" ? 0 : 1)));

function toBuffer(source: Geometry): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(source.positions, 3));
  geometry.setAttribute("normal", new BufferAttribute(source.normals, 3));
  if (source.colors) geometry.setAttribute("color", new BufferAttribute(source.colors, 4));
  if (source.uvs) geometry.setAttribute("uv", new BufferAttribute(source.uvs, 2));
  geometry.setIndex(new BufferAttribute(source.indices, 1));
  for (const { start, count, material } of source.groups) geometry.addGroup(start, count, material);
  return geometry;
}

function samePlaces(a: Part, b: Part): boolean {
  return a.matrices.length === b.matrices.length && a.matrices.every((matrix, i) => matrix.every((value, k) => value === b.matrices[i][k]));
}
