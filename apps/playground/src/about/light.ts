/** What metal shows, and how things stand on the table. */
import {
  Box3, CanvasTexture, Color, FrontSide, type Group, Mesh, MeshBasicMaterial, type MeshStandardMaterial, PlaneGeometry, PMREMGenerator, Scene, ShaderChunk, type Texture, Vector3, type WebGLRenderer,
} from "three";
import { smoothShadow } from "../viewer/lighting/shadow.ts";

/** The light of an object on the table. */
export function dress(material: MeshStandardMaterial): void {
  // From the side that the light sees. From the other side the table is lit right where an object touches it.
  material.shadowSide = FrontSide;
  // The edge of a shadow has no grain, as in the editor.
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <shadowmap_pars_fragment>", smoothShadow());
  };
}

/**
 * Strong light on red gives salmon, and on orange pink, because the neutral curve of three.js takes the colour out of what is very bright.
 * This one is the same curve, and takes much less of it.
 */
export function keepColors(): void {
  const { tonemapping_pars_fragment: curves } = ShaderChunk;
  const neutral = curves.match(/vec3 NeutralToneMapping\( vec3 color \) (\{[^]*?\n\})/)![1];
  ShaderChunk.tonemapping_pars_fragment = curves.replace("vec3 CustomToneMapping( vec3 color ) { return color; }", `vec3 CustomToneMapping( vec3 color ) ${neutral.replace("Desaturation = 0.15", "Desaturation = 0.01")}`);
}

/** The dark under an object: a round place that goes away towards its edge. */
export function spot(): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const context = canvas.getContext("2d")!;
  const round = context.createRadialGradient(128, 128, 0, 128, 128, 128);
  for (const [at, solid] of [[0, 0.96], [0.58, 0.94], [0.66, 0.6], [0.8, 0.2], [1, 0]]) round.addColorStop(at, `rgba(0,0,0,${solid})`);
  context.fillStyle = round;
  context.fillRect(0, 0, 256, 256);
  return new CanvasTexture(canvas);
}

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

/** Long bright strips in a dark room: the warm lamp above and in front, the cold window behind. */
export function around(renderer: WebGLRenderer): Texture {
  const room = new Scene();
  room.background = new Color(0.02, 0.02, 0.024);
  const strip = (color: [number, number, number], [x, y, z]: [number, number, number], width: number, height: number) => {
    const sheet = new Mesh(new PlaneGeometry(width, height), new MeshBasicMaterial({ color: new Color(...color) }));
    sheet.position.set(x, y, z);
    sheet.lookAt(0, 0, 0);
    room.add(sheet);
  };
  strip([6, 4.4, 2.8], [-2, 7, 3], 4, 2.4);
  strip([2.2, 1.6, 1.1], [-8, 2, 5], 1.4, 8);
  strip([2.4, 1.8, 1.2], [6, 3, 6], 1.6, 4);
  // In front, for the flat metal that looks at the reader.
  strip([2, 1.5, 1], [1, 1.2, 9], 7, 1.1);
  strip([1.6, 1.5, 1.5], [-5, 5, 8], 3, 1.6);
  strip([1, 1.7, 3], [7, 3, -5], 3, 8);
  strip([0.6, 1, 1.9], [-6, 4, -6], 2, 6);
  strip([0.4, 0.28, 0.16], [0, -6, 1], 12, 12);
  const generator = new PMREMGenerator(renderer);
  const { texture } = generator.fromScene(room, 0.015);
  generator.dispose();
  return texture;
}
