/** What goes into a video: the camera of the script, the moments, the size and the colours. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Quaternion, Vector3 } from "three";
import { loadAlchemesh } from "../../../../lib/index.mjs";
import { at, hasCamera } from "../../src/engine/cameras.ts";
import { Session } from "../../src/engine/session.ts";
import { toYuv } from "../../src/video/colours.ts";
import { framesIn, sizeOf } from "../../src/video/setup.ts";

const engine = await loadAlchemesh();
const camerasOf = (script: string) => {
  const session = new Session(engine as never);
  const result = session.run(script);
  assert.ok(result.ok, JSON.stringify(result));
  return session.cameras();
};
const near = (actual: number[], expected: number[], within: number) => actual.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) <= within, `${actual} is not ${expected}`));

for (const [unit, size] of [["mm", 100], ["m", 4], ["in", 12]] as const)
  test(`a camera in ${unit} stands where the script puts it, and looks at its target with Z up`, () => {
    const [camera] = camerasOf(`units("${unit}")\na = box(${size}, ${size}, ${size})\ncamera(eye=(0, ${-3 * size}, ${4 * size}), target=(0, 0, 0), fov=40)\n`);
    const { eye, turn } = at(camera, 0);
    near(eye, [0, -3 * size, 4 * size], size * 1e-4);
    // From (0, -3, 4) to the origin, whose distance is 5.
    near(new Vector3(0, 0, -1).applyQuaternion(new Quaternion(...turn)).toArray(), [0, 0.6, -0.8], 1e-5);
    near(new Vector3(0, 1, 0).applyQuaternion(new Quaternion(...turn)).toArray(), [0, 0.8, 0.6], 1e-5);
    near([camera.fov], [40], 1e-4);
  });

test("a camera after a text with # is in the scene, and one that is only named in a text or a comment is not", () => {
  const ball = 'units("m")\nball = sphere(0.5) | mat("#1 red", color=(0.9, 0, 0))';
  assert.equal(camerasOf(`${ball}; camera(eye=(0, -9, 1), target=(0, 0, 0))`).length, 1);
  for (const [script, expected] of [
    [`${ball}; camera(eye=(0, -9, 1), target=(0, 0, 0))`, true],
    [`${ball}  # camera(eye=(0, -9, 1))`, false],
    [ball.replace("#1 red", "camera(1)"), false],
  ] as const) assert.equal(hasCamera(script), expected, script);
});

test("a camera that moves is halfway at half the time, and stays at the end", () => {
  const [camera] = camerasOf('units("mm")\na = box(10, 10, 10)\ncamera(eye=(animate(0, 30, seconds=3), -100, 30), target=(0, 0, 0))\n');
  near(at(camera, 0).eye, [0, -100, 30], 1e-3);
  near(at(camera, 1.5).eye, [15, -100, 30], 1e-3);
  near(at(camera, 3).eye, [30, -100, 30], 1e-3);
  near(at(camera, 9).eye, [30, -100, 30], 1e-3);
});

test("every camera of the script is there with its name, and a scene can have none", () => {
  const cameras = camerasOf('a = box(1, 1, 1)\ncamera(eye=(0, -9, 3))\ncamera(eye=(0, 0, 9), up=(0, 1, 0), name="above")\n');
  assert.deepEqual(cameras.map(({ name }) => name), ["camera_0", "above"]);
  assert.deepEqual(camerasOf("a = box(1, 1, 1)\n"), []);
});

test("the length of the video is the one of the scene, to the nearest frame", () => {
  for (const [seconds, rate, frames] of [[2, 24, 48], [2, 30, 60], [0.3, 30, 9], [2.51, 24, 60], [0.01, 24, 1], [120, 30, 3600]] as const) assert.equal(framesIn(seconds, rate), frames, `${seconds} s at ${rate}`);
});

test("720p and 1080p count the shorter side, as video tools do", () => {
  const sizes = [["16:9", 720], ["9:16", 720], ["1:1", 720], ["16:9", 1080], ["9:16", 1080], ["1:1", 1080]] as const;
  assert.deepEqual(sizes.map(([shape, lines]) => sizeOf(shape, lines)), [[1280, 720], [720, 1280], [720, 720], [1920, 1080], [1080, 1920], [1080, 1080]]);
});

test("colours become the ones of BT.709 for video, with the highest row first", () => {
  // Two rows of white over two rows of one colour, as the graphics card gives them: the lowest row first.
  // The values are the ones of the standard for 8 bits: 219 steps of light from 16, and 224 of colour around 128.
  for (const [colour, expected] of [[[255, 0, 0], [63, 102, 240]], [[0, 255, 0], [173, 42, 26]], [[0, 0, 255], [32, 240, 118]], [[0, 0, 0], [16, 128, 128]]]) {
    const pixels = new Uint8Array(2 * 4 * 4).fill(255);
    for (let i = 0; i < 4; i++) pixels.set(colour, i * 4);
    const yuv = toYuv(pixels, 2, 4);
    assert.equal(yuv.length, 12);
    near([...yuv.subarray(0, 4)], [235, 235, 235, 235], 0);
    near([...yuv.subarray(4, 8)], Array(4).fill(expected[0]), 1);
    near([yuv[8], yuv[10]], [128, 128], 0);
    near([yuv[9], yuv[11]], expected.slice(1), 1);
  }
});
