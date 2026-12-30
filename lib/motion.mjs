/** Plays what `animate(...)` and the moves of a person do in a script. It is only arithmetic, so it runs beside the engine, in any thread. */

import { cutsIn, MOMENTS_PER_SECOND, NEAR, SAME_MOMENT } from "./cuts.mjs";

/** A point in the mesh, before the moments of each node */
const POINT = 3;
/** A shift, a quaternion and a size */
const WIDTH = 10;
/** The numbers are short. A step that is smaller than this part of them can be their rounding. */
const ROUNDING = 1e-5;

/**
 * @param {import("./index.js").AlchemeshMotionData} motion
 * @param {readonly import("./index.js").AlchemeshNode[]} all
 */
export function openMotion(motion, all) {
  const { seconds, nodes, places, cuts } = motion;
  const length = places.length / nodes.length;
  const last = (length - POINT) / WIDTH - 1;
  const rests = new Map(all.map(({ name, matrix }) => [name, matrix]));
  const starts = nodes.map((name) => rests.get(name));
  const points = starts.map((start, node) => {
    const [x, y, z] = places.subarray(node * length, node * length + POINT);
    return [0, 1, 2].map((row) => start[row] * x + start[4 + row] * y + start[8 + row] * z + start[12 + row]);
  });
  const moments = Float64Array.from({ length: last + 1 }, (_, moment) => Math.min(moment / MOMENTS_PER_SECOND, seconds));
  const jumps = cuts?.seconds ?? [];
  // The engine knows the keys, so nothing is a guess when it says where the cuts are.
  const guessed = nodes.map((_, node) => (cuts ? null : cutsIn(moments, stepsOf(places, points[node], node * length + POINT))));
  const matrices = new Float32Array(16 * nodes.length);

  function at(second) {
    const time = Math.min(Math.max(second, 0), seconds);
    const before = Math.min(Math.floor((time + SAME_MOMENT) * MOMENTS_PER_SECOND), last);
    const after = Math.min(before + 1, last);
    // The last moment is at the end, which can come sooner than the others.
    // A cut has a place right before it and one on it. Between two moments they come before the ones of the moments.
    let next = 0;
    while (next < jumps.length && jumps[next] <= time + NEAR) next++;
    const isAfterCut = next > 0 && jumps[next - 1] >= moments[before] - NEAR;
    const isBeforeCut = next < jumps.length && jumps[next] <= moments[after] + NEAR;
    const from = isAfterCut ? jumps[next - 1] : moments[before];
    const to = isBeforeCut ? jumps[next] : moments[after];
    const part = to > from ? Math.min(Math.max((time - from) / (to - from), 0), 1) : 0;
    for (let node = 0; node < nodes.length; node++) {
      const first = node * length + POINT;
      const shown = guessed[node] ? guessed[node][before] : -1;
      const [a, b] = shown < 0 ? [before, after] : [shown, shown];
      const jump = 2 * jumps.length * node;
      write(
        starts[node], points[node],
        isAfterCut ? cuts.places : places, isAfterCut ? WIDTH * (jump + 2 * next - 1) : first + WIDTH * a,
        isBeforeCut ? cuts.places : places, isBeforeCut ? WIDTH * (jump + 2 * next) : first + WIDTH * b,
        part, matrices, 16 * node,
      );
    }
  }

  at(0);
  return { seconds, nodes, matrices, at };
}

/** Four numbers for each bone in the data: the one that carries it, and its place before any pose. */
const BONE = 4;
/** The rows of a matrix without the last one */
const ROWS = 12;

/** The skin of someone who moves. `person` is one of `motion.people`, and `mesh` is what `session.mesh(person.mesh)` gave. */
export const openPerson = (person, mesh) => (person.recorded ? openRecording(person, mesh) : openBody(person, mesh));

/** A file that moves. It has the matrix of each bone at some seconds, and starts again when it ends. */
function openRecording({ bones, numbers, recorded: { seconds, moments, shapes, start } }, { positions, normals, follows, rest: bodies, shapes: moved }) {
  const width = ROWS * bones + shapes;
  const times = numbers.subarray(0, moments);
  const takes = new Float64Array(ROWS * bones);
  const [columns, amounts] = [new Float32Array(16 * bones), new Float32Array(shapes)];
  const count = positions.length / 3;

  function pose(second) {
    // A pose takes no time.
    const time = second > seconds ? (seconds > 0 ? second % seconds : 0) : Math.max(second, 0);
    // The last moment that is not after it. A jump has two at one second, and the later one counts.
    let [before, after] = [0, moments];
    while (after - before > 1) {
      const middle = (before + after) >> 1;
      if (times[middle] <= time + NEAR) before = middle;
      else after = middle;
    }
    after = Math.min(after, moments - 1);
    const span = times[after] - times[before];
    const part = span > 0 ? Math.min(Math.max((time - times[before]) / span, 0), 1) : 0;
    const [a, b] = [moments + width * before, moments + width * after];
    for (let i = 0; i < takes.length; i++) takes[i] = numbers[a + i] + (numbers[b + i] - numbers[a + i]) * part;
    for (let i = 0; i < shapes; i++) amounts[i] = numbers[a + takes.length + i] + (numbers[b + takes.length + i] - numbers[a + takes.length + i]) * part;
    for (let bone = 0; bone < bones; bone++) {
      for (let row = 0; row < 3; row++) for (let column = 0; column < 4; column++) columns[16 * bone + 4 * column + row] = takes[ROWS * bone + 4 * row + column];
      columns[16 * bone + 15] = 1;
    }
  }

  // What the moment of the mesh did to the light on each vertex, taken back.
  const sides = new Float32Array(3 * count);
  pose(start);
  for (let vertex = 0; vertex < count; vertex++) {
    blend(takes, follows, 8 * vertex, 65535);
    invert(MEAN);
    const at = 3 * vertex;
    for (let row = 0; row < 3; row++) sides[at + row] = BACK[4 * row] * normals[at] + BACK[4 * row + 1] * normals[at + 1] + BACK[4 * row + 2] * normals[at + 2];
  }

  pose(0);
  const person = { positions: positions.slice(), normals: normals.slice(), rest: { positions: bodies, normals: sides }, bones: columns, amounts, pose, at };
  function at(second) {
    pose(second);
    const { positions, normals } = person;
    for (let vertex = 0; vertex < count; vertex++) {
      blend(takes, follows, 8 * vertex, 65535);
      const to = 3 * vertex;
      let [x, y, z] = [bodies[to], bodies[to + 1], bodies[to + 2]];
      for (let shape = 0; shape < shapes; shape++) {
        const from = 3 * (count * shape + vertex);
        x += amounts[shape] * moved[from];
        y += amounts[shape] * moved[from + 1];
        z += amounts[shape] * moved[from + 2];
      }
      const [nx, ny, nz] = [sides[to], sides[to + 1], sides[to + 2]];
      for (let row = 0; row < 3; row++) {
        const [a, b, c] = [MEAN[4 * row], MEAN[4 * row + 1], MEAN[4 * row + 2]];
        positions[to + row] = a * x + b * y + c * z + MEAN[4 * row + 3];
        normals[to + row] = a * nx + b * ny + c * nz;
      }
    }
  }
  if (start) at(0);
  return person;
}

function openBody({ bones, numbers }, { positions, normals, follows }) {
  const place = numbers.subarray(0, ROWS);
  const width = 3 + 4 * bones;
  const moments = numbers.subarray(ROWS + BONE * bones);
  const last = moments.length / width - 1;
  const parents = Int32Array.from({ length: bones }, (_, bone) => numbers[ROWS + BONE * bone]);
  const rests = Float64Array.from({ length: 3 * bones }, (_, i) => numbers[ROWS + BONE * Math.floor(i / 3) + 1 + (i % 3)]);
  /** Where each bone is, and then how far it takes the skin, from the body before any pose to the mesh. */
  const [there, takes] = [new Float64Array(ROWS * bones), new Float64Array(ROWS * bones)];
  const columns = new Float32Array(16 * bones);

  function pose(second) {
    const time = Math.min(Math.max(second * MOMENTS_PER_SECOND + 1e-9, 0), last);
    const before = Math.floor(time);
    const [a, b, part] = [width * before, width * Math.min(before + 1, last), time - before];
    for (let bone = 0; bone < bones; bone++) {
      turnBetween(moments, a + 3 + 4 * bone, moments, b + 3 + 4 * bone, part);
      NOW[7] = NOW[8] = NOW[9] = 1;
      turnOf(NOW, 3);
      const parent = parents[bone];
      for (let i = 0; i < 3; i++) FIRST[i] = parent < 0 ? moments[a + i] + (moments[b + i] - moments[a + i]) * part : rests[3 * bone + i] - rests[3 * parent + i];
      join(parent < 0 ? place : there, Math.max(parent, 0) * ROWS, there, ROWS * bone);
      for (let row = 0; row < 3; row++) {
        const at = ROWS * bone + 4 * row;
        let shift = there[at + 3];
        for (let i = 0; i < 3; i++) shift -= (takes[at + i] = there[at + i]) * rests[3 * bone + i];
        takes[at + 3] = shift;
        for (let column = 0; column < 4; column++) columns[16 * bone + 4 * column + row] = takes[at + column];
      }
      columns[16 * bone + 15] = 1;
    }
  }

  // What the first moment did to each vertex, taken back.
  const count = positions.length / 3;
  const [bodies, sides] = [new Float32Array(3 * count), new Float32Array(3 * count)];
  pose(0);
  for (let vertex = 0; vertex < count; vertex++) {
    blend(takes, follows, 8 * vertex);
    invert(MEAN);
    const at = 3 * vertex;
    for (let row = 0; row < 3; row++) {
      const [x, y, z, shift] = [BACK[4 * row], BACK[4 * row + 1], BACK[4 * row + 2], BACK[4 * row + 3]];
      bodies[at + row] = x * positions[at] + y * positions[at + 1] + z * positions[at + 2] + shift;
      sides[at + row] = x * normals[at] + y * normals[at + 1] + z * normals[at + 2];
    }
  }

  const person = { positions: positions.slice(), normals: normals.slice(), rest: { positions: bodies, normals: sides }, bones: columns, amounts: new Float32Array(0), pose, at };
  function at(second) {
    pose(second);
    const { positions, normals } = person;
    for (let vertex = 0; vertex < count; vertex++) {
      blend(takes, follows, 8 * vertex);
      const to = 3 * vertex;
      const [x, y, z, nx, ny, nz] = [bodies[to], bodies[to + 1], bodies[to + 2], sides[to], sides[to + 1], sides[to + 2]];
      for (let row = 0; row < 3; row++) {
        const [a, b, c] = [MEAN[4 * row], MEAN[4 * row + 1], MEAN[4 * row + 2]];
        positions[to + row] = a * x + b * y + c * z + MEAN[4 * row + 3];
        normals[to + row] = a * nx + b * ny + c * nz;
      }
    }
  }
  return person;
}

const [MEAN, BACK] = [new Float64Array(ROWS), new Float64Array(ROWS)];

/** Writes in `MEAN` what the bones of a vertex do together. `whole` is how much all of them have. */
function blend(takes, follows, at, whole = 255) {
  MEAN.fill(0);
  for (let i = at; i < at + 4; i++) {
    const part = follows[i + 4] / whole;
    if (!part) continue;
    const from = ROWS * follows[i];
    for (let k = 0; k < ROWS; k++) MEAN[k] += part * takes[from + k];
  }
}

/** Writes in `BACK` what takes a matrix back. */
function invert([a, b, c, x, d, e, f, y, g, h, i, z]) {
  const [A, B, C] = [e * i - f * h, f * g - d * i, d * h - e * g];
  const size = a * A + b * B + c * C || 1;
  BACK.set([A, c * h - b * i, b * f - c * e, 0, B, a * i - c * g, c * d - a * f, 0, C, b * g - a * h, a * e - b * d, 0]);
  for (let row = 0; row < 12; row += 4) {
    for (let k = row; k < row + 3; k++) BACK[k] /= size;
    BACK[row + 3] = -(BACK[row] * x + BACK[row + 1] * y + BACK[row + 2] * z);
  }
}

/** A matrix, and after it the turn in `TURN` and the shift in `FIRST`. */
function join(outer, from, out, to) {
  for (let row = 0; row < 12; row += 4) {
    const [x, y, z] = [outer[from + row], outer[from + row + 1], outer[from + row + 2]];
    for (let column = 0; column < 3; column++) out[to + row + column] = x * TURN[3 * column] + y * TURN[3 * column + 1] + z * TURN[3 * column + 2];
    out[to + row + 3] = x * FIRST[0] + y * FIRST[1] + z * FIRST[2] + outer[from + row + 3];
  }
}

// This runs for every node in every frame, so it makes no objects.
const [NOW, TURN, FIRST, NEXT] = [new Float64Array(WIDTH), new Float64Array(9), new Float64Array(3), new Float64Array(3)];

/** The point and the size go straight from one moment to the next, and the node turns around the point, as in a glTF player. */
function write(start, point, before, a, after, b, part, out, to) {
  for (let i = 0; i < WIDTH; i++) NOW[i] = before[a + i] + (after[b + i] - before[a + i]) * part;
  put(point, before, a, FIRST);
  put(point, after, b, NEXT);
  turnBetween(before, a + 3, after, b + 3, part);
  turnOf(NOW, 3);
  for (let row = 0; row < 3; row++) {
    const [x, y, z] = [TURN[row], TURN[3 + row], TURN[6 + row]];
    for (let column = 0; column < 3; column++) out[to + 4 * column + row] = x * start[4 * column] + y * start[4 * column + 1] + z * start[4 * column + 2];
    const place = FIRST[row] + (NEXT[row] - FIRST[row]) * part;
    out[to + 12 + row] = place + x * (start[12] - point[0]) + y * (start[13] - point[1]) + z * (start[14] - point[2]);
  }
  out[to + 15] = 1;
}

/** How far a node goes to a moment from the one before: its point, its turn and its size. */
function stepsOf(places, point, first) {
  const far = (at, count, sign) => {
    let sum = 0;
    for (let i = at; i < at + count; i++) sum += (places[i] + sign * places[i - WIDTH]) ** 2;
    return Math.sqrt(sum);
  };
  const beyond = (step, size) => (step > size * ROUNDING ? step : 0);
  return [
    (moment) => {
      const at = first + WIDTH * moment;
      if (!far(at, WIDTH, -1)) return 0;
      put(point, places, at - WIDTH, FIRST);
      put(point, places, at, NEXT);
      // The shift and the turned point can be large and take each other back.
      return beyond(Math.sqrt((NEXT[0] - FIRST[0]) ** 2 + (NEXT[1] - FIRST[1]) ** 2 + (NEXT[2] - FIRST[2]) ** 2), far(at, 3, 1));
    },
    // Two opposite quaternions are the same turn.
    (moment) => beyond(Math.min(far(first + WIDTH * moment + 3, 4, -1), far(first + WIDTH * moment + 3, 4, 1)), 1),
    (moment) => beyond(far(first + WIDTH * moment + 7, 3, -1), far(first + WIDTH * moment + 7, 3, 1)),
  ];
}

/** Where the moment at `from` has the point. */
function put(point, places, from, out) {
  turnOf(places, from + 3);
  for (let row = 0; row < 3; row++) out[row] = places[from + row] + TURN[row] * point[0] + TURN[3 + row] * point[1] + TURN[6 + row] * point[2];
}

/** Writes in `TURN` the three columns of a quaternion and the size after it. */
function turnOf(numbers, at) {
  const [x, y, z, w] = [numbers[at], numbers[at + 1], numbers[at + 2], numbers[at + 3]];
  const [sx, sy, sz] = [numbers[at + 4], numbers[at + 5], numbers[at + 6]];
  TURN[0] = (1 - 2 * (y * y + z * z)) * sx;
  TURN[1] = 2 * (x * y + z * w) * sx;
  TURN[2] = 2 * (x * z - y * w) * sx;
  TURN[3] = 2 * (x * y - z * w) * sy;
  TURN[4] = (1 - 2 * (x * x + z * z)) * sy;
  TURN[5] = 2 * (y * z + x * w) * sy;
  TURN[6] = 2 * (x * z + y * w) * sz;
  TURN[7] = 2 * (y * z - x * w) * sz;
  TURN[8] = (1 - 2 * (x * x + y * y)) * sz;
}

/** Writes the quaternion in `NOW`. It goes around one axis. */
function turnBetween(before, a, after, b, part) {
  let dot = 0;
  for (let i = 0; i < 4; i++) dot += before[a + i] * after[b + i];
  const angle = Math.acos(Math.min(Math.abs(dot), 1));
  const isTiny = angle < 1e-6;
  const one = isTiny ? 1 - part : Math.sin((1 - part) * angle) / Math.sin(angle);
  const other = (isTiny ? part : Math.sin(part * angle) / Math.sin(angle)) * (dot < 0 ? -1 : 1);
  let square = 0;
  for (let i = 0; i < 4; i++) {
    const side = (NOW[3 + i] = one * before[a + i] + other * after[b + i]);
    square += side * side;
  }
  const length = Math.sqrt(square);
  for (let i = 3; i < 7; i++) NOW[i] /= length;
}
