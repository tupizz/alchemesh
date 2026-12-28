import { BackSide, Color, Group, Mesh, MeshBasicMaterial, PlaneGeometry, SphereGeometry } from "three";
import type { Environment } from "./environment.ts";
import { softTones } from "./tones.ts";

/** A bright sheet that stands around the scene: `turn` in degrees from the X axis against the clock, `height` of its middle. */
function sheet(turn: number, middle: number, width: number, height: number, light: number): Mesh {
  const mesh = new Mesh(new PlaneGeometry(width, height), new MeshBasicMaterial({ color: new Color().setScalar(light) }));
  const angle = (turn * Math.PI) / 180;
  mesh.position.set(12 * Math.cos(angle), middle, -12 * Math.sin(angle));
  mesh.lookAt(0, 0, 0);
  return mesh;
}

/** Walls between a bright floor and a dark ceiling. Metal is dark where it finds nothing bright to show. */
function room(): Mesh {
  const geometry = new SphereGeometry(20, 32, 32);
  const [floor, wall, ceiling] = [0.42, 0.25, 0.14].map((light) => new Color().setScalar(light));
  const at = geometry.getAttribute("position");
  const colors = at.clone();
  for (let i = 0; i < at.count; i++) {
    const height = at.getY(i) / 20;
    const { r, g, b } = wall.clone().lerp(height < 0 ? floor : ceiling, Math.min(1, Math.abs(height) * 2));
    colors.setXYZ(i, r, g, b);
  }
  geometry.setAttribute("color", colors);
  return new Mesh(geometry, new MeshBasicMaterial({ vertexColors: true, side: BackSide }));
}

/** To look at what was made: a light room for pictures of things, with one sun and long bright strips. */
export const studio: Environment = {
  background: ["#b4b8bd", "#d9dbdd"],
  tone: softTones,
  hasGrid: false,
  contact: 0.4,
  sun: { towards: [-0.5, -0.75, 1.15], strength: 2.8 },
  // A scene is first seen from -54 degrees, and the sun stands at -124.
  around: (behind = 1) =>
    new Group().add(
      room(),
      sheet(-130, 1, 6, 26, 2.6),
      sheet(-20, 1, 1.4, 26, 1),
      sheet(70, 1, 2, 26, 2.8 * behind),
      sheet(160, 1, 1.4, 26, 2.8 * behind),
    ),
};
