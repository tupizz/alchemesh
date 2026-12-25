/** Pictures of a scene for a model, drawn by the renderer of the page and copied before anyone sees them. */
import {
  Box3,
  Group,
  type Mesh,
  MeshBasicMaterial,
  type OrthographicCamera,
  type PerspectiveCamera,
  Scene,
  Vector2,
  Vector3,
  type WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import type { View } from "../engine/types.ts";
import { TurntableCamera } from "./camera.ts";
import { Lighting } from "./lighting/lighting.ts";
import { studio } from "./lighting/studio.ts";
import { reach, type Solid } from "./reach.ts";

export interface Thing {
  mesh: Mesh;
  solid: Solid;
  /** The picture is about it. */
  isSubject: boolean;
}

export interface Photo {
  canvas: OffscreenCanvas;
  /** Something stood in front of the subject, and was cut away. */
  isCut: boolean;
}

const SIDE = 640;
const QUAD = ["front", "right", "top", "iso"] as const;
/** With less than this part of the subject in sight, the picture would be about something else. */
const ENOUGH = 0.4;

export function photograph(renderer: WebGLRenderer, things: Thing[], view: View): Photo {
  const views = view === "quad" ? QUAD : [view];
  const columns = Math.sqrt(views.length);
  const side = SIDE / columns;
  const canvas = new OffscreenCanvas(SIDE, SIDE);
  const paper = canvas.getContext("2d")!;
  const [size, ratio] = [renderer.getSize(new Vector2()), renderer.getPixelRatio()];
  const scene = new Scene();
  const model = new Group().add(...things.map(({ mesh }) => mesh));
  scene.add(model);
  const lighting = new Lighting(renderer, scene, studio);
  const subject = things.filter(({ isSubject }) => isSubject).map(({ solid }) => solid);
  let isCut = false;
  try {
    lighting.fit(things.reduce((all, { solid }) => all.union(solid.box), new Box3()));
    renderer.setPixelRatio(1);
    renderer.setSize(side, side, false);
    views.forEach((name, i) => {
      const turntable = new TurntableCamera();
      turntable.isOrthographic = name !== "iso";
      turntable.look(name, false);
      turntable.frame(subject, false);
      turntable.update(0);
      const camera = turntable.active;
      if (inSight(renderer, model, things, camera) < ENOUGH) {
        cut(camera, subject);
        isCut = true;
      }
      lighting.draw(camera, turntable.distance);
      const [x, y] = [(i % columns) * side, Math.floor(i / columns) * side];
      paper.drawImage(renderer.domElement, x, y);
      if (views.length > 1) label(paper, name, x, y);
    });
  } finally {
    renderer.setPixelRatio(ratio);
    renderer.setSize(size.x, size.y, false);
    lighting.dispose();
  }
  return { canvas, isCut };
}

/** How much of the subject nothing else hides, from 0 to 1. */
function inSight(renderer: WebGLRenderer, model: Group, things: Thing[], camera: PerspectiveCamera | OrthographicCamera): number {
  if (things.every(({ isSubject }) => isSubject)) return 1;
  const side = 96;
  const target = new WebGLRenderTarget(side, side);
  const [white, black] = [0xffffff, 0].map((color) => new MeshBasicMaterial({ color, toneMapped: false }));
  const own = things.map(({ mesh }) => mesh.material);
  for (const { mesh, isSubject } of things) mesh.material = isSubject ? white : black;
  const count = () => {
    const pixels = new Uint8Array(side * side * 4);
    renderer.setRenderTarget(target);
    renderer.render(model, camera);
    renderer.readRenderTargetPixels(target, 0, 0, side, side, pixels);
    return pixels.reduce((sum, value, i) => sum + Number(i % 4 === 0 && value > 127), 0);
  };
  const seen = count();
  for (const { mesh, isSubject } of things) mesh.visible = isSubject;
  const whole = count();
  renderer.setRenderTarget(null);
  things.forEach(({ mesh }, i) => Object.assign(mesh, { material: own[i], visible: true }));
  for (const made of [target, white, black]) made.dispose();
  return whole ? seen / whole : 1;
}

/** Draws only what is as far as the subject, or further. */
function cut(camera: PerspectiveCamera | OrthographicCamera, subject: Solid[]): void {
  const back = camera.getWorldDirection(new Vector3()).negate();
  const front = camera.position.dot(back) - reach(subject, back);
  camera.near = front - Math.abs(front) * 1e-4;
  camera.updateProjectionMatrix();
}

function label(paper: OffscreenCanvasRenderingContext2D, name: string, x: number, y: number): void {
  paper.font = "600 13px sans-serif";
  paper.fillStyle = "#1d1d1d";
  paper.fillText(name, x + 10, y + 20);
}
