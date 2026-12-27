/** Plays what `animate(...)` moves in a script. It is only arithmetic, so it runs beside the engine, in any thread. */

const MOMENTS_PER_SECOND = 30;
/** A shift, a quaternion and a size */
const WIDTH = 10;

export function openMotion({ seconds, nodes, places }, all) {
  const last = places.length / WIDTH / nodes.length - 1;
  const rests = new Map(all.map(({ name, matrix }) => [name, matrix]));
  const starts = nodes.map((name) => rests.get(name));
  const matrices = new Float32Array(16 * nodes.length);
  const now = new Float64Array(WIDTH);

  function at(second) {
    const time = Math.min(Math.max(second, 0), seconds);
    const before = Math.min(Math.floor(time * MOMENTS_PER_SECOND + 1e-9), last);
    const after = Math.min(before + 1, last);
    // The last moment is at the end, which can come sooner than the others.
    const [from, to] = [before, after].map((moment) => Math.min(moment / MOMENTS_PER_SECOND, seconds));
    const part = to > from ? Math.min(Math.max((time - from) / (to - from), 0), 1) : 0;
    starts.forEach((start, node) => {
      const [a, b] = [before, after].map((moment) => WIDTH * (node * (last + 1) + moment));
      mix(places, a, b, part, now);
      write(now, start, matrices, 16 * node);
    });
  }

  at(0);
  return { seconds, nodes, matrices, at };
}

/** The same as a glTF player: straight for the shift and the size, and around one axis for the turn. */
function mix(places, a, b, part, out) {
  for (let i = 0; i < WIDTH; i++) out[i] = places[a + i] + (places[b + i] - places[a + i]) * part;
  let dot = 0;
  for (let i = 3; i < 7; i++) dot += places[a + i] * places[b + i];
  const angle = Math.acos(Math.min(Math.abs(dot), 1));
  const isTiny = angle < 1e-6;
  const one = isTiny ? 1 - part : Math.sin((1 - part) * angle) / Math.sin(angle);
  const other = (isTiny ? part : Math.sin(part * angle) / Math.sin(angle)) * (dot < 0 ? -1 : 1);
  for (let i = 3; i < 7; i++) out[i] = one * places[a + i] + other * places[b + i];
  const length = Math.hypot(out[3], out[4], out[5], out[6]);
  for (let i = 3; i < 7; i++) out[i] /= length;
}

/** Writes the matrix that goes from the mesh to the start, and then to the place of now. */
function write([dx, dy, dz, x, y, z, w, sx, sy, sz], start, out, to) {
  const turn = [
    [(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y - z * w) * sy, 2 * (x * z + y * w) * sz, dx],
    [2 * (x * y + z * w) * sx, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z - x * w) * sz, dy],
    [2 * (x * z - y * w) * sx, 2 * (y * z + x * w) * sy, (1 - 2 * (x * x + y * y)) * sz, dz],
    [0, 0, 0, 1],
  ];
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += turn[row][k] * start[4 * column + k];
      out[to + 4 * column + row] = sum;
    }
  }
}
