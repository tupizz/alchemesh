/**
 * Small files that move, for the tests of `load("file.glb", clip="Walk")`. Each has what the characters of
 * `examples/characters` do not have.
 */

const FLOAT = 5126, [BYTE, SHORT, LONG] = [5121, 5123, 5125];
const ARRAYS = { [FLOAT]: Float32Array, [BYTE]: Uint8Array, [SHORT]: Uint16Array, [LONG]: Uint32Array };
const WIDTHS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

/** A turn around an axis, as a quaternion. */
export function turn(degrees, [x, y, z]) {
  const half = (degrees * Math.PI) / 360, long = Math.hypot(x, y, z);
  return [...[x, y, z].map((side) => (side / long) * Math.sin(half)), Math.cos(half)];
}

/** Writes a GLB. `json` gets the numbers through `put`, which gives the index of an accessor. */
export function glb(write) {
  const [chunks, bufferViews, accessors] = [[], [], []];
  let length = 0;
  const view = (typed) => {
    const bytes = Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength);
    bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length });
    chunks.push(bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4));
    length += bytes.length + ((4 - (bytes.length % 4)) % 4);
    return bufferViews.length - 1;
  };
  const put = (values, type, component = FLOAT, more = {}) => {
    const typed = new ARRAYS[component](values.flat(Infinity)), width = WIDTHS[type];
    const ends = [Math.min, Math.max].map((pick) => Array.from({ length: width }, (_, k) => typed.filter((_, i) => i % width === k).reduce((a, b) => pick(a, b))));
    accessors.push({ bufferView: view(typed), componentType: component, count: typed.length / width, type, ...(type === "MAT4" ? {} : { min: ends[0], max: ends[1] }), ...more });
    return accessors.length - 1;
  };
  /** Only some rows are in the file, and the others are zero. */
  const sparse = (count, rows) => {
    const end = (pick) => [0, 1, 2].map((side) => Math.fround(pick(0, ...rows.map(([, row]) => row[side]))));
    const [indices, values] = [view(new Uint16Array(rows.map(([at]) => at))), view(new Float32Array(rows.flatMap(([, row]) => row)))];
    accessors.push({ componentType: FLOAT, count, type: "VEC3", min: end(Math.min), max: end(Math.max), sparse: { count: rows.length, indices: { bufferView: indices, componentType: SHORT }, values: { bufferView: values } } });
    return accessors.length - 1;
  };
  const json = write({ put, sparse });
  const text = Buffer.from(JSON.stringify({ asset: { version: "2.0" }, scene: 0, ...json, accessors, bufferViews, buffers: [{ byteLength: length }] }));
  const words = (...all) => Buffer.from(new Uint32Array(all).buffer);
  const padded = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, " ")]);
  return Buffer.concat([Buffer.from("glTF"), words(2, 28 + padded.length + length, padded.length), Buffer.from("JSON"), padded, words(length), Buffer.from("BIN\0"), ...chunks]);
}

/** A closed tube along Y, with its points ring after ring. */
function tube({ x = 0, z = 0, from, to, radius, rings = 6, sides = 6 }) {
  const points = [], corners = [];
  for (let ring = 0; ring < rings; ring++)
    for (let side = 0; side < sides; side++) {
      const angle = (2 * Math.PI * side) / sides;
      points.push([x + radius * Math.cos(angle), from + ((to - from) * ring) / (rings - 1), z + radius * Math.sin(angle)]);
    }
  for (let ring = 0; ring + 1 < rings; ring++)
    for (let side = 0; side < sides; side++) {
      const [a, b] = [ring * sides + side, ring * sides + ((side + 1) % sides)];
      corners.push(a, a + sides, b, b, a + sides, b + sides);
    }
  for (let side = 1; side + 1 < sides; side++) corners.push(0, side, side + 1, (rings - 1) * sides, (rings - 1) * sides + side + 1, (rings - 1) * sides + side);
  return { points, corners };
}

/** A tube that is not there when its clip starts, and grows. Its place cannot be read from its first moment. */
export const grows = (seconds = 2) =>
  glb(({ put }) => {
    const { points, corners } = tube({ x: 0.2, from: 0, to: 1.7, radius: 0.2 });
    return {
      scenes: [{ nodes: [0] }],
      nodes: [{ name: "plant", mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: put(points, "VEC3") }, indices: put(corners, "SCALAR", SHORT) }] }],
      animations: [{ name: "Grow", samplers: [{ input: put([0, seconds], "SCALAR"), output: put([[0, 0, 0], [1, 1, 1]], "VEC3") }], channels: [{ sampler: 0, target: { node: 0, path: "scale" } }] }],
    };
  });

/** A tube with many clips. Each has one key, so it is a pose and takes no time. The first one puts it 0.5 m up. */
export const poses = (count = 60) =>
  glb(({ put }) => {
    const { points, corners } = tube({ from: 0, to: 1.7, radius: 0.2 });
    const animation = (_, i) => ({ name: `Pose ${i}`, samplers: [{ input: put([0], "SCALAR"), output: put([[0, 0.5 + i, 0]], "VEC3") }], channels: [{ sampler: 0, target: { node: 0, path: "translation" } }] });
    return {
      scenes: [{ nodes: [0] }],
      nodes: [{ name: "pole", mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: put(points, "VEC3") }, indices: put(corners, "SCALAR", SHORT) }] }],
      animations: Array.from({ length: count }, animation),
    };
  });

const still = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
/** Takes a point back to a bone that stands at a place. */
const back = ([x, y, z]) => [...still, -x, -y, -z, 1];

/**
 * A figure of 1.7 m with two skins, an uneven scale in its skeleton, a face with two shapes, and a flag that moves
 * without a skin. The node of a skin has a place that nobody follows. Its clips jump, go by splines and go straight.
 */
export const KINDS = { clips: ["Jumps", "Bends", undefined, "Walk", "Walk"], seconds: [1.5, 2, 1, 1.2, 0.8] };
export const kinds = () =>
  glb(({ put, sparse }) => {
    const [body, coat, face, flag] = [tube({ from: 0, to: 1.4, radius: 0.12, rings: 9 }), tube({ from: 0.6, to: 1.3, radius: 0.16, rings: 6 }), tube({ from: 1.4, to: 1.7, radius: 0.1, rings: 4 }), tube({ x: 0.5, from: 1, to: 1.5, radius: 0.03 })];
    const mesh = ({ points, corners }, attributes, more = {}, material = 0) => ({ primitives: [{ attributes: { POSITION: put(points, "VEC3"), ...attributes }, indices: put(corners, "SCALAR", SHORT), material, ...more }] });
    const up = ({ points }) => points.map(([, y]) => Math.min(1, Math.max(0, (y - 0.5) / 0.4)));
    // The first skin has numbers of 8 bits for its bones. The second has them in another order, in 16 bits, and short weights.
    const bodies = { JOINTS_0: put(up(body).map(() => [0, 1, 0, 0]), "VEC4", BYTE), WEIGHTS_0: put(up(body).map((part) => [1 - part, part, 0, 0]), "VEC4") };
    const coats = { JOINTS_0: put(up(coat).map(() => [0, 1, 0, 0]), "VEC4", SHORT), WEIGHTS_0: put(up(coat).map((part) => [Math.round(255 * part), 255 - Math.round(255 * part), 0, 0]), "VEC4", BYTE, { normalized: true }) };
    const smile = put(face.points.map(([x, y]) => [0.3 * x, y > 1.5 ? 0.05 : 0, 0.02]), "VEC3");
    const nod = sparse(face.points.length, [[2, [0, 0.04, 0]], [9, [0.03, 0, 0.05]]]);
    const times = (...all) => put(all, "SCALAR");
    const [x, z] = [[1, 0, 0], [0, 0, 1]];
    const zero3 = [0, 0, 0], zero4 = [0, 0, 0, 0];
    const animation = (name, tracks) => ({
      ...(name && { name }),
      samplers: tracks.map(([, , interpolation, input, output]) => ({ input, output, interpolation })),
      channels: tracks.map(([node, path], sampler) => ({ sampler, target: { node, path } })),
    });
    return {
      scenes: [{ nodes: [0, 3, 4] }],
      nodes: [
        { name: "stand", rotation: turn(20, [0, 1, 0]), scale: [1.2, 0.9, 1], children: [1, 5] },
        { name: "hip", translation: [0, 0.5, 0], children: [2] },
        { name: "chest", translation: [0, 0.4, 0], rotation: turn(5, x), children: [6] },
        { name: "body", mesh: 0, skin: 0, translation: [3, 1, 2] },
        { name: "coat", mesh: 1, skin: 1 },
        { name: "flag", mesh: 3, translation: [0.1, 0, 0] },
        { name: "face", mesh: 2, translation: [0, -0.9, 0], weights: [0.25, 0] },
      ],
      meshes: [mesh(body, bodies), mesh(coat, coats, {}, 1), mesh(face, {}, { targets: [{ POSITION: smile }, { POSITION: nod }] }), mesh(flag, {}, {}, 1)],
      skins: [
        { joints: [1, 2], skeleton: 1, inverseBindMatrices: put([back([0, 0.5, 0]), back([0, 0.9, 0])], "MAT4") },
        { joints: [2, 1], inverseBindMatrices: put([back([0, 0.95, 0.01]), back([0, 0.5, 0])], "MAT4") },
      ],
      materials: [{ name: "skin", pbrMetallicRoughness: { baseColorFactor: [0.8, 0.5, 0.4, 1], metallicFactor: 0 } }, { name: "cloth", pbrMetallicRoughness: { baseColorFactor: [0.1, 0.2, 0.6, 1], metallicFactor: 0 } }],
      animations: [
        animation("Jumps", [
          [1, "rotation", "STEP", times(0, 0.4, 0.9), put([turn(0, z), turn(35, z), turn(-20, z)], "VEC4")],
          [5, "translation", "STEP", times(0.2, 1.5), put([[0.1, 0, 0], [0.1, 0.3, 0.2]], "VEC3")],
          [2, "scale", "LINEAR", times(0, 1.5), put([[1, 1, 1], [1.1, 0.8, 1.3]], "VEC3")],
        ]),
        animation("Bends", [
          // The slope before a key, its value and the slope after it.
          [2, "rotation", "CUBICSPLINE", times(0, 0.7, 2), put([zero4, turn(0, x), [0.4, 0, 0, 0], [0.1, 0, 0.1, 0], turn(50, x), [0.1, 0, 0.1, 0], zero4, turn(-10, [1, 0, 1]), zero4], "VEC4")],
          [1, "translation", "CUBICSPLINE", times(0, 2), put([zero3, [0, 0.5, 0], [0, 0.6, 0], [0, -0.2, 0.3], [0.1, 0.55, 0.2], zero3], "VEC3")],
          [6, "weights", "LINEAR", times(0, 1, 2), put([0, 0, 1, 0.5, 0.2, 1], "SCALAR")],
        ]),
        animation(undefined, [[1, "rotation", "LINEAR", times(0, 1), put([turn(0, z), turn(60, z)], "VEC4")]]),
        // It starts after zero, and the two turns of its last step are the same one with the other sign.
        animation("Walk", [[2, "rotation", "LINEAR", times(0.3, 0.8, 1.2), put([turn(0, x), turn(80, x), turn(100, x).map((side) => -side)], "VEC4")]]),
        animation("Walk", [[5, "rotation", "LINEAR", times(0, 0.8), put([turn(0, x), turn(90, x)], "VEC4")]]),
      ],
    };
  });
