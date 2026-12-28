/** What the 3D pictures of this page share: the room that metal shows, and how things stand on the table. */
import {
  Box3, CanvasTexture, Color, FrontSide, type Group, Mesh, MeshBasicMaterial, type MeshStandardMaterial, PlaneGeometry, PMREMGenerator, Scene, type Texture, Vector3, type WebGLRenderer,
} from "three";
import { smoothShadow } from "../viewer/lighting/shadow.ts";

/** Draws the edge of a shadow without grain, as in the editor. */
export function soften(material: MeshStandardMaterial): void {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <shadowmap_pars_fragment>", smoothShadow());
  };
}

/** The light of an object on the table. */
export function dress(material: MeshStandardMaterial, room: Texture): void {
  Object.assign(material, { envMap: room, envMapIntensity: 1.7 });
  // From the side that the light sees. From the other side the table is lit right where an object touches it.
  material.shadowSide = FrontSide;
  soften(material);
}

/** A round place, white or black, that goes away towards its edge. Each step is a distance from the middle and how solid it is there. */
export function fade(steps: [at: number, solid: number][], bright: 0 | 255): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const context = canvas.getContext("2d")!;
  const round = context.createRadialGradient(128, 128, 0, 128, 128, 128);
  for (const [at, solid] of steps) round.addColorStop(at, `rgba(${bright},${bright},${bright},${solid})`);
  context.fillStyle = round;
  context.fillRect(0, 0, 256, 256);
  return new CanvasTexture(canvas);
}

/** The dark under an object. */
export const spot = () => fade([[0, 0.96], [0.58, 0.94], [0.66, 0.6], [0.8, 0.2], [1, 0]], 0);

/** The shadow where an object touches the table, as wide as what touches it. No light gets there, wherever the lamp looks. */
export function contact(body: Group, soft: CanvasTexture): Mesh {
  const foot = new Box3();
  const corner = new Vector3();
  body.traverse((mesh) => {
    if (!(mesh instanceof Mesh)) return;
    const { count } = mesh.geometry.getAttribute("position");
    // Also where the bones of a person put it.
    for (let i = 0; i < count; i++) if (mesh.getVertexPosition(i, corner).applyMatrix4(mesh.matrixWorld).y < 0.004) foot.expandByPoint(corner);
  });
  const { x, z } = foot.getSize(new Vector3());
  const mesh = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ map: soft, transparent: true, depthWrite: false }));
  mesh.rotation.x = -Math.PI / 2;
  // The texture is dark up to 0.58 of its width, which is where the object ends.
  mesh.scale.set(x * 1.7 + 0.012, z * 1.7 + 0.012, 1);
  mesh.position.copy(foot.getCenter(corner)).setY(0.0006);
  return mesh;
}

/** What metal shows: long bright strips in a dark room, warm in front and above, cold behind. */
export function around(renderer: WebGLRenderer) {
  const room = new Scene();
  room.background = new Color(0.035, 0.034, 0.036);
  const strip = (color: Color, [x, y, z]: [number, number, number], width: number, height: number) => {
    const sheet = new Mesh(new PlaneGeometry(width, height), new MeshBasicMaterial({ color }));
    sheet.position.set(x, y, z);
    sheet.lookAt(0, 0, 0);
    room.add(sheet);
  };
  strip(new Color(5, 3.9, 2.6), [-3, 7, 3], 5, 3);
  strip(new Color(2.6, 2, 1.4), [-8, 2, 5], 1.6, 8);
  strip(new Color(3, 2.4, 1.7), [6, 3, 6], 2, 4);
  strip(new Color(1.4, 1.9, 2.8), [8, 3, -4], 2, 9);
  // In front, for the flat metal that looks at the reader.
  strip(new Color(2, 1.5, 1), [1, 1.2, 9], 7, 1.1);
  strip(new Color(1.6, 1.5, 1.5), [-5, 5, 8], 3, 1.6);
  strip(new Color(0.5, 0.38, 0.24), [0, -6, 1], 12, 12);
  const generator = new PMREMGenerator(renderer);
  const { texture } = generator.fromScene(room, 0.02);
  generator.dispose();
  return texture;
}
