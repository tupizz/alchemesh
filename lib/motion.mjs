/** Plays what `animate(...)` moves in a script. It is only arithmetic, so it runs beside the engine, in any thread. */

const MOMENTS_PER_SECOND = 30;
/** A point in the mesh, before the moments of each node */
const POINT = 3;
/** A shift, a quaternion and a size */
const WIDTH = 10;

export function openMotion({ seconds, nodes, places }, all) {
  const length = places.length / nodes.length;
  const last = (length - POINT) / WIDTH - 1;
  const rests = new Map(all.map(({ name, matrix }) => [name, matrix]));
  const starts = nodes.map((name) => rests.get(name));
  const points = starts.map((start, node) => {
    const [x, y, z] = places.subarray(node * length, node * length + POINT);
    return [0, 1, 2].map((row) => start[row] * x + start[4 + row] * y + start[8 + row] * z + start[12 + row]);
  });
  const matrices = new Float32Array(16 * nodes.length);

  function at(second) {
    const time = Math.min(Math.max(second, 0), seconds);
    const before = Math.min(Math.floor(time * MOMENTS_PER_SECOND + 1e-9), last);
    const after = Math.min(before + 1, last);
    // The last moment is at the end, which can come sooner than the others.
    const [from, to] = [before, after].map((moment) => Math.min(moment / MOMENTS_PER_SECOND, seconds));
    const part = to > from ? Math.min(Math.max((time - from) / (to - from), 0), 1) : 0;
    for (let node = 0; node < nodes.length; node++) {
      const first = node * length + POINT;
      write(starts[node], points[node], places, first + WIDTH * before, first + WIDTH * after, part, matrices, 16 * node);
    }
  }

  at(0);
  return { seconds, nodes, matrices, at };
}

// This runs for every node in every frame, so it makes no objects.
const [NOW, TURN, FIRST, NEXT] = [new Float64Array(WIDTH), new Float64Array(9), new Float64Array(3), new Float64Array(3)];

/** The point and the size go straight from one moment to the next, and the node turns around the point, as in a glTF player. */
function write(start, point, places, a, b, part, out, to) {
  for (let i = 0; i < WIDTH; i++) NOW[i] = places[a + i] + (places[b + i] - places[a + i]) * part;
  put(point, places, a, FIRST);
  put(point, places, b, NEXT);
  turnBetween(places, a + 3, b + 3, part);
  turnOf(NOW, 3);
  for (let row = 0; row < 3; row++) {
    const [x, y, z] = [TURN[row], TURN[3 + row], TURN[6 + row]];
    for (let column = 0; column < 3; column++) out[to + 4 * column + row] = x * start[4 * column] + y * start[4 * column + 1] + z * start[4 * column + 2];
    const place = FIRST[row] + (NEXT[row] - FIRST[row]) * part;
    out[to + 12 + row] = place + x * (start[12] - point[0]) + y * (start[13] - point[1]) + z * (start[14] - point[2]);
  }
  out[to + 15] = 1;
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
function turnBetween(places, a, b, part) {
  let dot = 0;
  for (let i = 0; i < 4; i++) dot += places[a + i] * places[b + i];
  const angle = Math.acos(Math.min(Math.abs(dot), 1));
  const isTiny = angle < 1e-6;
  const one = isTiny ? 1 - part : Math.sin((1 - part) * angle) / Math.sin(angle);
  const other = (isTiny ? part : Math.sin(part * angle) / Math.sin(angle)) * (dot < 0 ? -1 : 1);
  let square = 0;
  for (let i = 0; i < 4; i++) {
    const side = (NOW[3 + i] = one * places[a + i] + other * places[b + i]);
    square += side * side;
  }
  const length = Math.sqrt(square);
  for (let i = 3; i < 7; i++) NOW[i] /= length;
}
