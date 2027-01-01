/** The video that a person takes to another program. The file is read back with ffmpeg. */
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { Footage, type Frame } from "./footage.ts";
import { Picture } from "./picture.ts";
import { expect, type Playground, test } from "./playground.ts";

// Without a graphics card each frame takes a while.
test.setTimeout(180_000);

/** A red plate that goes from 1 to 9 in front of a camera that looks at 5 from 20 away. The other parts are out of its way. */
const EYE = 20;
const FOV = 30;
const scene = (seconds: number, colour = "0.9, 0, 0", more = "") => `units("m")
t = animate(0, 1, seconds=${seconds})
plate = box(1, 0.02, 1, at=(0, 0, 2)) | color(${colour}) | move(1 + 8 * t, 0, 0)
post = box(0.4, 0.4, 0.4, at=(5, 0, -1)) | color(0, 0.1, 0.9)
unseen = box(1, 1, 1, at=(5, 0, 5)) | color(0, 0.7, 0)
camera(eye=(5, ${-EYE}, 2), target=(5, 0, 2), fov=${FOV})
${more}`;
const PARTS = ["plate", "post", "unseen"];

const isRed = (r: number, g: number, b: number) => r > 110 && g < r / 2.5 && b < r / 2.5;
const isGreen = (r: number, g: number, b: number) => g > 70 && r < g * 0.7 && b < g * 0.7;
const isBlue = (r: number, g: number, b: number) => b > 90 && r < b / 2 && g < b * 0.75;
/** Orange. The edge of something red can come out of the encoder pink, with as much blue as green. */
const isOutline = (r: number, g: number, b: number) => r > 210 && g > 80 && g < 200 && b < 90 && g - b > 40;

const panel = (page: Page) => page.getByRole("region", { name: "Video" });
const make = (page: Page) => panel(page).getByRole("button", { name: "Make video" });
const progress = (page: Page) => page.getByRole("progressbar", { name: "Video" });
const choose = (page: Page, name: string) => panel(page).getByRole("radio", { name, exact: true }).click();

async function open(playground: Playground, page: Page, script: string, parts = PARTS): Promise<void> {
  await playground.replaceScript(script);
  await expect(playground.partNames).toHaveText(parts);
  await openPanel(page);
}

async function openPanel(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Download", exact: true }).click();
  await page.getByRole("menuitem", { name: "Video" }).click();
  await expect(make(page)).toBeEnabled();
}

async function save(page: Page, during = async () => {}): Promise<Footage> {
  const arrives = page.waitForEvent("download", { timeout: 170_000 });
  await make(page).click();
  await during();
  const download = await arrives;
  expect(download.suggestedFilename()).toBe("alchemesh.mp4");
  return Footage.open(await download.path());
}

/** The middle of the plate, in the scene, from where the lens has to put it. Its front is 0.01 before the middle. */
function placeOf(frame: Frame): number {
  const columns = frame.find(isRed).map(([column]) => column);
  expect(columns.length).toBeGreaterThan(1000);
  const middle = (Math.min(...columns) + Math.max(...columns) + 1) / 2;
  const point = (2 * (EYE - 0.01) * Math.tan((FOV * Math.PI) / 360)) / frame.height;
  return 5 + (middle - frame.width / 2) * point;
}

for (const slowness of [1, 6])
  test(`every frame has its own moment, on a computer ${slowness === 1 ? "as it is" : "six times as slow"}`, async ({ playground, page }) => {
    const sent: string[] = [];
    await playground.replaceScript(scene(1.5));
    await expect(playground.partNames).toHaveText(PARTS);
    await page.getByRole("button", { name: "Hide unseen" }).click();
    await playground.parts.getByRole("button", { name: "plate", exact: true }).click();
    await openPanel(page);
    await (await page.context().newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: slowness });
    page.on("request", (request) => (request.postDataBuffer()?.length ?? 0) > 200 && sent.push(request.url()));
    const video = await save(page);
    expect(video.facts).toMatchObject({
      codec_type: "video",
      codec_name: "h264",
      width: "1280",
      height: "720",
      pix_fmt: "yuv420p",
      color_range: "tv",
      color_space: "bt709",
      color_primaries: "bt709",
      color_transfer: "bt709",
      avg_frame_rate: "24/1",
      nb_read_frames: "36",
    });
    expect(Number(video.facts.duration)).toBeCloseTo(1.5, 3);
    (await video.seconds()).forEach((second, i) => expect(second).toBeCloseTo(i / 24, 3));
    const frames = await video.frames();
    expect(frames.length).toBe(36);
    // The plate moves 0.22 from each frame to the next, and a point of the video is 0.015.
    frames.forEach((frame, i) => expect(Math.abs(placeOf(frame) - (1 + (8 * i) / 36)), `frame ${i}`).toBeLessThan(0.03));
    for (const frame of [frames[0], frames[35]]) {
      expect(frame.find(isBlue).length).toBeGreaterThan(100);
      expect(frame.find(isGreen).length).toBe(0);
      expect(frame.find(isOutline).length).toBe(0);
    }
    expect(sent).toEqual([]);
  });

/** The part of the view that the border marks. */
async function framed(page: Page): Promise<Picture> {
  const clip = (await page.locator(".film").boundingBox())!;
  return Picture.read(await page.screenshot({ clip, style: ".film { visibility: hidden } .canvas ~ * { visibility: hidden }" }));
}

/** The largest difference in the smooth places. Half a point more or less changes the colour of an edge. */
function apart(screen: Picture, frame: Frame): number {
  let [compared, worst] = [0, 0];
  for (let x = 0.03; x < 0.98; x += 0.02) {
    for (let y = 0.03; y < 0.98; y += 0.02) {
      const near = [-3, 0, 3].flatMap((i) => [-3, 0, 3].map((j) => screen.colour(x + i / screen.width, y + j / screen.height, 1)));
      // Red on gray can be as bright as the gray, so each colour counts by itself.
      if ([0, 1, 2].some((k) => Math.max(...near.map((point) => point[k])) - Math.min(...near.map((point) => point[k])) > 6)) continue;
      compared++;
      const [here, there] = [screen.colour(x, y, 5), frame.colour(x, y, 5)];
      worst = Math.max(worst, ...here.map((value, k) => Math.abs(value - there[k])));
    }
  }
  expect(compared).toBeGreaterThan(500);
  return worst;
}

const VIEWS = [
  { name: "from the camera of the script", shape: "16:9", look: "As shown", shading: "Material", camera: "camera_0", size: [1280, 720] },
  { name: "from this view, tall and in clay", shape: "9:16", look: "Clay", shading: "Material", camera: "", size: [720, 1280] },
  { name: "without the lines of the floor", shape: "1:1", look: "As shown", shading: "Solid", camera: "", size: [720, 720] },
];
for (const { name, shape, look, shading, camera, size } of VIEWS)
  test(`the view shows the picture of the video before: ${name}`, async ({ playground, page }) => {
    await playground.replaceScript(scene(0.5));
    await expect(playground.partNames).toHaveText(PARTS);
    await playground.fit();
    await page.getByRole("radio", { name: shading }).click();
    await openPanel(page);
    await choose(page, shape);
    await choose(page, look);
    await panel(page).getByRole("combobox", { name: "Camera" }).selectOption(camera);
    // The sixth frame of twelve
    await page.getByRole("slider", { name: "Time" }).fill("0.25");
    await playground.cameraStops();
    const screen = await framed(page);
    expect(Math.abs(screen.width / screen.height - size[0] / size[1])).toBeLessThan(0.01);
    const video = await save(page);
    expect([Number(video.facts.width), Number(video.facts.height)]).toEqual(size);
    const [frame] = await video.frames([6]);
    expect(apart(screen, frame)).toBeLessThan(8);
    if (look === "Clay") expect(frame.find((r, g, b) => Math.max(r, g, b) - Math.min(r, g, b) > 50).length).toBe(0);
    else expect(frame.find(isRed).length).toBeGreaterThan(300);
    // One gray behind everything: a line of the floor would be another one.
    if (shading === "Solid") for (const x of [0.02, 0.98]) for (let y = 0.02; y < 1; y += 0.01) expect(Math.abs(frame.colour(x, y, 1)[1] - 59)).toBeLessThan(4);
  });

test("a ball of glass turns what is behind it around in the video too", async ({ playground, page }) => {
  const script = `units("m")
t = animate(0, 1, seconds=0.5)
left = box(5, 0.1, 5, at=(-2.5, 4, 0)) | color(0.9, 0, 0)
right = box(5, 0.1, 5, at=(2.5, 4, 0)) | color(0, 0.1, 0.9)
ball = sphere(1, segs=96) | mat("glass", color=(1, 1, 1), transmission=1, roughness=0)
dot = box(0.1, 0.1, 0.1, at=(t, 0, 3))
camera(eye=(0, -20, 0), target=(0, 0, 0), fov=30)`;
  await open(playground, page, script, ["ball", "dot", "left", "right"]);
  await panel(page).getByRole("combobox", { name: "Camera" }).selectOption("camera_0");
  const [frame] = await (await save(page)).frames([6]);
  // The ball is a tenth of the width.
  expect([0.4, 0.482, 0.518, 0.6].map((x) => isBlue(...frame.colour(x, 0.5)))).toEqual([false, true, false, true]);
  expect([0.4, 0.482, 0.518, 0.6].map((x) => isRed(...frame.colour(x, 0.5)))).toEqual([true, false, true, false]);
});

test("someone who looks through the camera of the script sees the picture of the video", async ({ playground, page }) => {
  await playground.replaceScript(scene(0.5).replace(`eye=(5, ${-EYE}, 2)`, `eye=(5 + 4 * t, ${-EYE}, 2 + 3 * t)`));
  await expect(playground.partNames).toHaveText(PARTS);
  await page.getByRole("button", { name: "Look through the camera" }).click();
  await expect(page.locator(".film")).toBeVisible();
  await page.getByRole("slider", { name: "Time" }).fill("0.25");
  await playground.cameraStops();
  const screen = await framed(page);
  await openPanel(page);
  const [frame] = await (await save(page)).frames([6]);
  expect(apart(screen, frame)).toBeLessThan(8);
});

/** A red ball for the first shot and a blue one for the second, and a green sign that goes to each shot with the camera. The first cut falls between two moments of the engine, with a frame of 24 and of 60 in a second in the middle, and the second has a moment in it. */
const CUTS = `units("m")
red = sphere(0.5) | color(0.9, 0, 0)
blue = sphere(0.5, at=(6, 0, 0)) | color(0, 0.1, 0.9)
x = animate(keys=[(0, 0), (0.57, 0), (0.58, 6), (1.395, 6), (1.405, 0), (2, 0)])
sign = box(0.3, 0.3, 0.3, at=(1.2, 0, 0.5)) | color(0, 0.7, 0) | move(x, 0, 0)
camera(eye=(x, -4, 0), target=(x, 0, 0), fov=30)
`;

/** A cut comes with the second one of its two keys. */
const isInFirst = (seconds: number) => seconds < 0.58 || seconds >= 1.405;

/** How much of the picture each ball fills, from 0 to 1. */
const balls = (picture: { width: number; height: number; find: Frame["find"] }) => [isRed, isBlue].map((is) => picture.find(is).length / (picture.width * picture.height));

/** After a cut the encoder can leave some points of the shot before on an edge, until its next whole picture. */
const LEFT_BY_ENCODER = 0.001;

/** `left` is how much of the picture the ball of the other shot can fill. */
function expectOneShot(picture: Parameters<typeof balls>[0], isFirst: boolean, when: string, left = 0): void {
  const [red, blue] = balls(picture);
  const [shown, other] = isFirst ? [red, blue] : [blue, red];
  expect(shown, when).toBeGreaterThan(0.08);
  expect(other, when).toBeLessThanOrEqual(left);
  // The sign is always at 0.813 of the width: 1.2 to the right, where 4 away shows 1.905 to each side.
  const columns = picture.find(isGreen).map(([column]) => column);
  expect(columns.length, when).toBeGreaterThan(100);
  expect((Math.min(...columns) + Math.max(...columns)) / 2 / picture.width, when).toBeCloseTo(0.82, 1);
}

for (const rate of [24, 30])
  test(`a cut of the camera leaves no frame between two shots at ${rate} frames per second`, async ({ playground, page }) => {
    await open(playground, page, CUTS, ["blue", "red", "sign"]);
    await choose(page, `${rate} fps`);
    const frames = await (await save(page)).frames();
    expect(frames.length).toBe(2 * rate);
    frames.forEach((frame, i) => expectOneShot(frame, isInFirst(i / rate), `frame ${i}`, LEFT_BY_ENCODER));
  });

test("someone who looks through the camera sees no picture between two shots", async ({ playground, page }) => {
  await playground.replaceScript(CUTS);
  await expect(playground.partNames).toHaveText(["blue", "red", "sign"]);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await page.getByRole("button", { name: "Look through the camera" }).click();
  await expect(page.locator(".film")).toBeVisible();
  // The frames of a screen with 60 in a second, around both cuts
  for (const frame of [33, 34, 35, 36, 37, 82, 83, 84, 85, 86]) {
    await page.getByRole("slider", { name: "Time" }).fill(String(frame / 60));
    await playground.cameraStops();
    expectOneShot(await framed(page), isInFirst(frame / 60), `frame ${frame}`);
  }
});

test("a camera that holds, at dusk, shows only one plate and its colour in the view, the video and the file", async ({ playground, page }) => {
  // The camera sees a side that the box without a colour of its own made.
  const part = (name: string, colour: string, x: number) => `${name} = box(1, 1, 1) | color(${colour}) | intersect(box(3, 0.6, 3)) | move(${x}, 0, 0)\nlight("point", at=(${x + 1}, -3, 1), color=(1, 0.95, 0.9), intensity=25)\n`;
  const shots = `units("m")
${part("red", "0.9, 0, 0", 0)}${part("blue", "0, 0.1, 0.9", 6)}x = animate(keys=[(0, 0), (0.57, 6), (1.41, 0), (2, 0)], ease="hold")
camera(eye=(x, -4, 0), target=(x, 0, 0), fov=30)
`;
  // The side is 1 m², where the camera sees 7 m².
  const expectShot = (picture: Parameters<typeof balls>[0] & { colour: Frame["colour"] }, seconds: number, left = 0) => {
    const [red, blue] = balls(picture);
    const [shown, other] = seconds < 0.57 || seconds >= 1.41 ? [red, blue] : [blue, red];
    expect(shown, `${seconds} s`).toBeGreaterThan(0.13);
    expect(other, `${seconds} s`).toBeLessThanOrEqual(left);
    // By day the background is more than 150.
    expect(Math.max(...picture.colour(0.03, 0.05)), `${seconds} s`).toBeLessThan(80);
  };
  await playground.replaceScript(shots);
  await expect(playground.partNames).toHaveText(["blue", "red"]);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await page.getByRole("button", { name: "Look through the camera" }).click();
  for (const seconds of [0.5699, 0.5701, 1.4099, 1.4101]) {
    await page.getByRole("slider", { name: "Time" }).fill(String(seconds));
    await playground.cameraStops();
    expectShot(await framed(page), seconds);
  }

  await openPanel(page);
  await choose(page, "24 fps");
  const frames = await (await save(page)).frames();
  expect(frames.length).toBe(48);
  frames.forEach((frame, i) => expectShot(frame, i / 24, LEFT_BY_ENCODER));

  await page.getByRole("button", { name: "Download", exact: true }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: ".glb" }).click()]);
  const glb = await readFile(await download.path());
  const file = JSON.parse(glb.toString("utf8", 20, 20 + glb.readUInt32LE(12)));
  expect(file.extensions.KHR_lights_punctual.lights.map(({ type }: { type: string }) => type)).toEqual(["point", "point"]);
  const [{ samplers }] = file.animations;
  expect(samplers.map(({ interpolation }: { interpolation: string }) => interpolation)).toEqual(["STEP"]);
  const { bufferView, count } = file.accessors[samplers[0].input];
  const start = 28 + glb.readUInt32LE(12) + (file.bufferViews[bufferView].byteOffset ?? 0);
  expect(Array.from({ length: count }, (_, i) => glb.readFloatLE(start + 4 * i))).toEqual([0, 0.57, 1.41, 2].map(Math.fround));
  for (const mesh of file.meshes) {
    const colours = mesh.primitives.map(({ material }: { material: number }) => file.materials[material].pbrMetallicRoughness.baseColorFactor);
    expect(colours).toEqual([[expect.any(Number), expect.any(Number), expect.any(Number), 1]]);
    expect(Math.max(...colours[0].slice(0, 3)) - Math.min(...colours[0].slice(0, 3))).toBeGreaterThan(0.5);
  }
});

test("1080p at 30 frames per second is that", async ({ playground, page }) => {
  await open(playground, page, scene(0.3));
  await choose(page, "1080p");
  await choose(page, "30 fps");
  await expect(panel(page)).toContainText("1920 × 1080");
  const { facts } = await save(page);
  expect(facts).toMatchObject({ width: "1920", height: "1080", avg_frame_rate: "30/1", nb_read_frames: "9" });
});

test("the page goes on while the video is made, and a change is not in it", async ({ playground, page }) => {
  await open(playground, page, scene(4));
  const video = await save(page, async () => {
    await expect(progress(page)).toBeVisible();
    await playground.replaceScript('units("m")\nother = box(1, 1, 1) | color(0, 0.7, 0)\n');
    await expect(playground.partNames).toHaveText(["other"]);
    await expect(progress(page)).toBeVisible();
  });
  expect(video.facts.nb_read_frames).toBe("96");
  const [first, last] = await video.frames([0, 95]);
  expect(placeOf(first)).toBeCloseTo(1, 1);
  expect(placeOf(last)).toBeCloseTo(1 + (8 * 95) / 96, 1);
  await expect(panel(page)).toBeHidden();
  await expect(playground.partNames).toHaveText(["other"]);
});

test("a cancelled video leaves no file, and the next one is whole", async ({ playground, page }) => {
  await open(playground, page, scene(60));
  let saved = 0;
  page.on("download", () => saved++);
  await make(page).click();
  await expect.poll(async () => Number(await progress(page).getAttribute("value"))).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(progress(page)).toBeHidden();
  await playground.replaceScript(scene(0.5));
  await expect(page.getByRole("group", { name: "Motion" })).toContainText("0.5 s");
  expect(saved).toBe(0);
  await openPanel(page);
  expect((await save(page)).facts.nb_read_frames).toBe("12");
  expect(saved).toBe(1);
});

test("a camera that comes into the script, or goes away, is what the panel offers", async ({ playground, page }) => {
  const camera = panel(page).getByRole("combobox", { name: "Camera" });
  await open(playground, page, scene(2));
  await expect(camera).toHaveValue("camera_0");
  await playground.replaceScript(scene(2, undefined, 'camera(eye=(5, 0, 30), target=(5, 0, 0), up=(0, 1, 0), name="above")\n'));
  await camera.selectOption("above");
  await playground.replaceScript(scene(2).replace(/camera\(.*\n/, ""));
  await expect(camera).toBeHidden();
  await expect(make(page)).toBeEnabled();
});

test.describe("a browser without H.264", () => {
  for (const [name, lose] of [
    ["has nothing to write a video with", () => void Reflect.deleteProperty(window, "VideoEncoder")],
    ["writes only other kinds", () => void (VideoEncoder.isConfigSupported = async (config) => ({ supported: false, config }))],
  ] as const)
    test(`${name}, and says so before anything starts`, async ({ playground, page }) => {
      await page.evaluate(lose);
      await playground.replaceScript(scene(1));
      await expect(playground.partNames).toHaveText(PARTS);
      await page.getByRole("button", { name: "Download", exact: true }).click();
      await page.getByRole("menuitem", { name: "Video" }).click();
      const alert = panel(page).getByRole("alert");
      await expect(alert).toHaveText("Video needs Chrome, Edge or Safari.");
      expect(await alert.evaluate((line) => line.clientHeight <= Math.ceil(parseFloat(getComputedStyle(line).lineHeight)))).toBe(true);
      await expect(make(page)).toBeDisabled();
    });
});

for (const [name, fail] of [
  ["an encoder that stops", () => void (VideoEncoder.prototype.encode = () => { throw new DOMException("no", "EncodingError"); })],
  ["a graphics card that gives up", () => {
    const card = WebGL2RenderingContext.prototype;
    const read = card.readPixels;
    let left = 3;
    card.readPixels = function (...asked: unknown[]) {
      if (!left--) this.getExtension("WEBGL_lose_context")?.loseContext();
      return (read as (...asked: unknown[]) => void).apply(this, asked);
    };
  }],
] as const)
  test(`${name} saves nothing, and the panel says so`, async ({ playground, page }) => {
    await open(playground, page, scene(1));
    let saved = 0;
    page.on("download", () => saved++);
    await page.evaluate(fail);
    await make(page).click();
    await expect(panel(page).getByRole("alert")).toContainText("could not be made");
    expect(saved).toBe(0);
  });

test.describe("a browser that takes its time to say what it can write", () => {
  /** It answers each question only when the test gives the answer. */
  async function hold(page: Page): Promise<(height: number, supported: boolean) => Promise<void>> {
    await page.evaluate(() => {
      const asked: { config: VideoEncoderConfig; answer: (support: VideoEncoderSupport) => void }[] = [];
      Object.assign(window, { asked });
      VideoEncoder.isConfigSupported = (config) => new Promise((answer) => asked.push({ config, answer }));
    });
    const asked = (height: number) => page.evaluate((height) => (window as never as { asked: { config: { height: number } }[] }).asked.filter(({ config }) => config.height === height).length, height);
    return async (height, supported) => {
      await expect.poll(() => asked(height)).toBeGreaterThan(0);
      await page.evaluate(
        async ([height, supported]) => {
          for (const { config, answer } of (window as never as { asked: { config: VideoEncoderConfig; answer: (support: VideoEncoderSupport) => void }[] }).asked) if (config.height === height) answer({ supported, config });
          await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)));
        },
        [height, supported] as const,
      );
    };
  }

  async function openEarly(playground: Playground, page: Page): Promise<(height: number, supported: boolean) => Promise<void>> {
    await playground.replaceScript(scene(1));
    await expect(playground.partNames).toHaveText(PARTS);
    const answer = await hold(page);
    await page.getByRole("button", { name: "Download", exact: true }).click();
    await page.getByRole("menuitem", { name: "Video" }).click();
    await expect(panel(page).getByRole("combobox", { name: "Camera" })).toBeVisible();
    await expect(make(page)).toBeDisabled();
    return answer;
  }

  for (const [name, change] of [
    ["look", (page: Page) => choose(page, "Clay")],
    ["camera", (page: Page) => panel(page).getByRole("combobox", { name: "Camera" }).selectOption("This view")],
  ] as const)
    test(`can make the video when the person chose another ${name} before the answer`, async ({ playground, page }) => {
      const answer = await openEarly(playground, page);
      await change(page);
      await answer(720, true);
      await expect(make(page)).toBeEnabled({ timeout: 5000 });
    });

  test("is asked again for another size, and a late answer about the size of before does not count", async ({ playground, page }) => {
    const answer = await openEarly(playground, page);
    await choose(page, "1080p");
    await answer(1080, false);
    const words = panel(page).getByRole("alert");
    await expect(words).toHaveText(/cannot make H\.264 video/);
    await answer(720, true);
    await expect(words).toBeVisible();
    await expect(make(page)).toBeDisabled();
  });
});

test("a scene that stands still says why it has no video", async ({ playground, page }) => {
  await playground.replaceScript("a = box(1, 1, 1)\n");
  await expect(playground.partNames).toHaveText(["a"]);
  await page.getByRole("button", { name: "Download", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Video" })).toHaveAccessibleDescription("Nothing moves in this scene");
  await page.getByRole("menuitem", { name: "Video" }).click({ force: true });
  await expect(panel(page)).toBeHidden();
});

test("on a phone everything of the panel is within reach, and the picture is over it", async ({ playground, page }) => {
  await page.setViewportSize({ width: 390, height: 760 });
  await page.getByRole("tab", { name: "Script", exact: true }).click();
  await playground.replaceScript(scene(1));
  await expect(page.getByRole("slider", { name: "Time" })).toBeVisible();
  await openPanel(page);
  await expect(make(page)).toBeInViewport({ ratio: 1 });
  const [picture, controls] = [(await page.locator(".film").boundingBox())!, (await panel(page).boundingBox())!];
  expect(picture.y + picture.height).toBeLessThan(controls.y);
  expect(picture.x).toBeGreaterThanOrEqual(0);
});
