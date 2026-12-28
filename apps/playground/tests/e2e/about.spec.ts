import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";

const live = (page: Page) => page.locator("section[data-live]");
const object = (page: Page, name: string) => page.getByRole("link", { name: `Open the ${name.toLowerCase()}`, exact: true });

/** How bright a picture is, from 0 to 255. */
const brightness = (page: Page, picture: Buffer): Promise<number> =>
  page.evaluate(async (bytes) => {
    const image = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
    const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    return data.reduce((sum, value, i) => sum + (i % 4 === 3 ? 0 : value), 0) / (data.length * 0.75);
  }, [...picture]);

/** How much more red than blue the brightest twentieth of a picture has, from 0 to 255. */
const warmth = (page: Page, picture: Buffer): Promise<number> =>
  page.evaluate(async (bytes) => {
    const image = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
    const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    const points = Array.from({ length: data.length / 4 }, (_, i) => data.subarray(i * 4, i * 4 + 3)).sort((one, other) => other[0] + other[1] + other[2] - one[0] - one[1] - one[2]);
    const brightest = points.slice(0, points.length / 20);
    return brightest.reduce((sum, [red, , blue]) => sum + red - blue, 0) / brightest.length;
  }, [...picture]);

/** How bright the table is beside an object, from 0 to 255. */
async function light(page: Page, name: string): Promise<number> {
  const box = (await object(page, name).boundingBox())!;
  return brightness(page, await page.screenshot({ clip: { x: box.x + box.width / 2 - 15, y: box.y + box.height + 8, width: 30, height: 10 } }));
}

/**
 * Counts what the page draws, before its own code. Without pixels the picture stays empty, for a test that does not look at it:
 * without a graphics card the pixels take almost all of the time.
 */
const countDraws = (page: Page, hasPixels = true) =>
  page.addInitScript((hasPixels) => {
    const { drawElements, drawArrays } = WebGL2RenderingContext.prototype;
    const it = Object.assign(globalThis, { draws: 0, hasPixels, asked: null as unknown, drawn: () => {} });
    WebGL2RenderingContext.prototype.drawElements = function (...what) {
      it.draws++;
      if (!it.hasPixels) return;
      drawElements.apply(this, what);
      // After everything the page draws for this picture, and before the browser takes it away.
      if (this.canvas === it.asked) queueMicrotask(it.drawn);
    };
    WebGL2RenderingContext.prototype.drawArrays = function (...what) {
      if (it.hasPixels) drawArrays.apply(this, what);
    };
  }, hasPixels);
type Place = { x: number; y: number; width: number; height: number };
/**
 * Lets the page draw one whole picture, and gives the points of these places of the canvas.
 * A screenshot asks for more than one, and without a graphics card each takes a second.
 */
const pointsOf = (page: Page, canvas: string, places: Place[]): Promise<string[]> =>
  page.evaluate(
    async ({ canvas, places }) => {
      const it = globalThis as unknown as { hasPixels: boolean; asked: unknown; drawn(): void };
      const context = new OffscreenCanvas(innerWidth, innerHeight).getContext("2d", { willReadFrequently: true })!;
      const seen = document.querySelector<HTMLCanvasElement>(canvas)!;
      const { x, y, width, height } = seen.getBoundingClientRect();
      const had = it.hasPixels;
      // The page may leave a picture out, so this one is taken when it has drawn, and not after a number of pictures.
      await new Promise<void>((resolve) => {
        it.drawn = () => {
          it.drawn = () => {};
          context.drawImage(seen, x, y, width, height);
          resolve();
        };
        it.asked = seen;
        it.hasPixels = true;
      });
      it.hasPixels = had;
      return places.map((place) => context.getImageData(place.x, place.y, place.width, place.height).data.join());
    },
    { canvas, places },
  );
const draws = (page: Page) => page.evaluate(() => (globalThis as unknown as { draws: number }).draws);

/** Every picture seems to take as long, so a computer without a graphics card is not slow for the page. In milliseconds, and the page calls 50 slow. */
const drawSteadily = (page: Page, each = 1000 / 60) =>
  page.addInitScript((each) => {
    const ask = requestAnimationFrame;
    let [last, pictures] = [0, 0];
    globalThis.requestAnimationFrame = (draw) =>
      ask((time) => {
        if (time !== last) [last, pictures] = [time, pictures + 1];
        draw(pictures * each);
      });
  }, each);

/** The objects that the lamp lit, one after the other. */
const countLit = (page: Page) =>
  page.addInitScript(() => {
    const lit: string[] = [];
    Object.assign(globalThis, { lit });
    new MutationObserver((changes) => {
      for (const { target } of changes) if (target instanceof HTMLElement && target.dataset.lit !== undefined) lit.push(target.dataset.object!);
    }).observe(document, { subtree: true, attributeFilter: ["data-lit"] });
  });
const lit = (page: Page) => page.evaluate(() => (globalThis as unknown as { lit: string[] }).lit);

/** The lamp is on and every machine works. */
const opened = async (page: Page) => {
  await live(page).waitFor();
  await page.waitForTimeout(4000);
};

interface Light {
  time: number;
  bright: number;
}
/**
 * How bright the whole table is while the scene opens, from 0 to 255: the first picture, every one between two times, and one of `each`.
 * Without a graphics card a picture takes most of a second, so the page is small and the others stay empty.
 */
const watchTheLight = async (page: Page, look: { from: number; to: number; each: number }) => {
  await page.setViewportSize({ width: 800, height: 500 });
  await drawSteadily(page, 48);
  await countDraws(page);
  await page.addInitScript(({ from, to, each }) => {
    const get = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, kind: string, options?: object) => unknown;
    Object.assign(HTMLCanvasElement.prototype, {
      getContext(this: HTMLCanvasElement, kind: string, options?: object) {
        return get.call(this, kind, kind === "webgl2" ? { ...options, preserveDrawingBuffer: true } : options);
      },
    });
    const seen: Light[] = [];
    Object.assign(globalThis, { seen });
    const small = new OffscreenCanvas(32, 20).getContext("2d", { willReadFrequently: true })!;
    let [start, pictures] = [0, 0];
    const it = globalThis as unknown as { hasPixels: boolean };
    const look = (time: number) => {
      const canvas = document.querySelector<HTMLCanvasElement>("section[data-live] canvas");
      if (canvas && it.hasPixels) {
        start ||= time;
        small.drawImage(canvas, 0, 0, 32, 20);
        const { data } = small.getImageData(0, 0, 32, 20);
        seen.push({ time: time - start, bright: data.reduce((sum, value, i) => sum + (i % 4 === 3 ? 0 : value), 0) / (data.length * 0.75) });
      }
      const since = start && time - start;
      it.hasPixels = !start || (since > from && since < to) || ++pictures % each === 0;
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }, look);
  await page.goto("/about");
  await live(page).waitFor();
  // Somebody is there. Without that the lamp goes round after some seconds, and those of a slow machine are still in the opening.
  await page.keyboard.press("Shift");
  /** What was seen, once the opening is so far. */
  return async (time: number): Promise<Light[]> => {
    const seen = () => page.evaluate(() => (globalThis as unknown as { seen: Light[] }).seen);
    await expect.poll(async () => (await seen()).at(-1)?.time, { timeout: 40_000 }).toBeGreaterThan(time);
    return seen();
  };
};

test.describe("the opening", () => {
  test("the lamp is on in less than four seconds, and the words are there from the start", async ({ page }) => {
    const seenUntil = await watchTheLight(page, { from: 0, to: 0, each: 8 });
    const editor = page.getByRole("link", { name: "Open the editor" }).first();
    await expect(page.getByRole("heading", { level: 1 })).toBeInViewport();
    await expect(editor).toBeInViewport();
    const seen = await seenUntil(4000);
    const last = seen.findLast(({ time }) => time < 4000)!.bright;
    expect(seen[0].bright).toBeLessThan(last / 3);
    // Nothing is much brighter than how it ends.
    expect(Math.max(...seen.map(({ bright }) => bright))).toBeLessThan(last * 1.15);
    await editor.click();
    await page.waitForURL((url) => url.pathname === "/");
  });

  test("the lamp comes up without a flash", async ({ page }) => {
    const seen = await (await watchTheLight(page, { from: 250, to: 1400, each: 1000 }))(1300);
    const steps = seen.slice(1).flatMap(({ time, bright }, i) => (time - seen[i].time < 60 ? [bright - seen[i].bright] : []));
    expect(steps.length).toBeGreaterThan(20);
    // No picture brings more than a fifth of the light.
    expect(Math.max(...steps)).toBeLessThan(seen.at(-1)!.bright / 5);
  });

  test("somebody who arrives in the middle of the page finds the light on", async ({ page }) => {
    await page.goto("/about#van");
    await live(page).waitFor();
    await expect(page.locator('[data-shows="van"]')).toBeVisible();
    await expect(page.getByRole("heading", { name: "Give it bigger wheels." })).toBeInViewport();
    // The scene fades in over its still picture, and a busy machine is not done with that yet.
    await expect(page.locator("section[data-live] canvas")).toHaveCSS("opacity", "1");
    const picture = await page.screenshot({ clip: { x: 640, y: 200, width: 600, height: 500 } });
    const bright = await page.evaluate(async (bytes) => {
      const image = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
      const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, image.width, image.height).data.reduce((most, value, i) => (i % 4 === 3 ? most : Math.max(most, value)), 0);
    }, [...picture]);
    expect(bright).toBeGreaterThan(200);
  });

  test("the way back goes to where the reader came from", async ({ page }) => {
    await page.goto("/about");
    await opened(page);
    await page.mouse.move(700, 300);
    const box = () => object(page, "Clock").boundingBox();
    const before = (await box())!;
    const main = page.locator("main");
    await page.mouse.wheel(0, 300);
    await expect.poll(() => main.evaluate((main) => main.scrollTop)).toBe(300);
    await main.evaluate((main) => (main.scrollTop = document.querySelector<HTMLElement>("#arm")!.offsetTop));
    await page.locator("section[data-away]").waitFor();
    await main.evaluate((main) => (main.scrollTop = 0));
    await expect.poll(async () => Math.abs((await box())!.x - before.x) + Math.abs((await box())!.width - before.width)).toBeLessThan(1);
  });
});

test.describe("with a pointer", () => {
  // Its first test can meet a cold server, and without a graphics card each picture of the page can take a second.
  test.describe.configure({ timeout: 120_000 });

  test("the lamp turns to the pointer, and a click opens the object in the editor", async ({ page }) => {
    const broken: string[] = [];
    page.on("console", (message) => message.type() === "error" && broken.push(message.text()));
    await page.goto("/about");
    await live(page).waitFor();
    await object(page, "Clock").hover();
    await expect.poll(() => light(page, "Camper van")).toBeLessThan(40);
    await object(page, "Camper van").hover();
    await expect.poll(() => light(page, "Camper van")).toBeGreaterThan(80);
    expect(broken).toEqual([]);

    await object(page, "Camper van").click();
    await expect(page.locator(".cm-content")).toContainText("wheel_r = 15");
    expect(new URL(page.url()).pathname).toBe("/");
  });

  test("while nobody moves the lamp goes from object to object and says what a click does, until somebody moves", async ({ page }) => {
    await drawSteadily(page);
    await countDraws(page, false);
    await countLit(page);
    await page.goto("/about");
    await live(page).waitFor();
    await expect.poll(async () => (await lit(page)).length, { timeout: 60_000 }).toBeGreaterThan(1);
    expect((await lit(page)).slice(0, 2)).toEqual(["clock", "engine"]);
    await expect(page.locator("[data-object][data-lit] span")).toHaveCSS("opacity", "1");
    await page.mouse.move(700, 300);
    await expect(page.locator("[data-object][data-lit]")).toHaveCount(0);
    // Longer than the lamp stays with one object.
    await page.waitForTimeout(4000);
    await expect(page.locator("[data-object][data-lit]")).toHaveCount(0);
  });

  test("the lamp goes round once", async ({ page }) => {
    await drawSteadily(page, 48);
    await countDraws(page, false);
    await countLit(page);
    // Every wait takes an eighth of its time.
    await page.addInitScript(() => {
      const wait = setTimeout;
      Object.assign(globalThis, { setTimeout: (run: () => void, time = 0) => wait(run, time / 8) });
    });
    await page.goto("/about");
    await live(page).waitFor();
    await expect.poll(async () => (await lit(page)).length, { timeout: 40_000 }).toBe(5);
    await expect(page.locator("[data-object][data-lit]")).toHaveCount(0);
    // Longer than two stays.
    await page.waitForTimeout(1000);
    expect(await lit(page)).toEqual(["clock", "engine", "arm", "van", "walker"]);
  });

  test("the lamp stands still while nobody sees the first screen", async ({ page }) => {
    await drawSteadily(page);
    await countDraws(page, false);
    await countLit(page);
    await page.goto("/about");
    await live(page).waitFor();
    await expect.poll(async () => (await lit(page)).length).toBeGreaterThan(0);
    await page.locator("footer").evaluate((element) => element.scrollIntoView());
    await page.waitForTimeout(500);
    const before = await lit(page);
    // Longer than the lamp stays with one object.
    await page.waitForTimeout(4000);
    expect(await lit(page)).toEqual(before);
  });

  test("on a slow computer the scene comes to rest, and a pointer still moves the light", async ({ page }) => {
    await drawSlowly(page, 15);
    await countLit(page);
    await page.goto("/about");
    await live(page).waitFor();
    const rests = async () => {
      const before = await draws(page);
      await page.waitForTimeout(500);
      return (await draws(page)) === before;
    };
    await expect.poll(rests, { timeout: 30_000 }).toBe(true);
    await expect(page.locator("[data-object][data-lit]")).toHaveCount(0);
    const before = await draws(page);
    await page.mouse.move(900, 720);
    await expect.poll(() => draws(page)).toBeGreaterThan(before);
  });

  test("after a slow moment the machines go on for somebody who moves", async ({ page }) => {
    // At first a picture takes a quarter of a second, and later a 60th.
    await page.addInitScript(() => {
      const ask = requestAnimationFrame;
      let [last, now] = [0, 0];
      Object.assign(globalThis, { each: 250 });
      globalThis.requestAnimationFrame = (draw) =>
        ask((time) => {
          if (time !== last) [last, now] = [time, now + (globalThis as unknown as { each: number }).each];
          draw(now);
        });
    });
    await countDraws(page, false);
    await page.goto("/about");
    await live(page).waitFor();
    const rests = async () => {
      const before = await draws(page);
      await page.waitForTimeout(500);
      return (await draws(page)) === before;
    };
    await expect.poll(rests, { timeout: 30_000 }).toBe(true);
    await page.evaluate(() => Object.assign(globalThis, { each: 1000 / 60 }));
    // Longer than the scene waits.
    await page.waitForTimeout(6000);
    await page.mouse.move(900, 720);
    await page.waitForTimeout(500);
    expect(await rests()).toBe(false);
  });

  test("an object that the lamp lit on its own goes quiet when the pointer leaves it", async ({ page }) => {
    await page.goto("/about");
    await live(page).waitFor();
    // The pointer waits where the lamp comes.
    const box = (await object(page, "Engine").boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await countDraws(page, false);
    await drawSteadily(page);
    await page.reload();
    await live(page).waitFor();
    await expect(page.locator("[data-object][data-lit]")).toHaveAttribute("data-object", "engine");
    await page.mouse.move(x + 4, y);
    await expect(object(page, "Engine").locator("span")).toHaveCSS("opacity", "1");
    await page.mouse.move(700, 60);
    await expect(object(page, "Engine").locator("span")).toHaveCSS("opacity", "0");
  });

  test("the sign to scroll goes away when the reader scrolls, and stays away", async ({ page }) => {
    await page.goto("/about");
    const sign = page.getByRole("link", { name: "Scroll", exact: true });
    await expect(sign).toBeInViewport();
    await page.mouse.move(700, 300);
    await page.mouse.wheel(0, 200);
    await expect(sign).toBeHidden();
    await page.mouse.wheel(0, -400);
    await expect.poll(() => page.locator("main").evaluate((main) => main.scrollTop)).toBe(0);
    await expect(sign).toBeHidden();
  });

  test("a click on the sign goes to the next section", async ({ page }) => {
    await page.goto("/about");
    await page.getByRole("link", { name: "Scroll", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Drag a number." })).toBeInViewport();
  });

  test("the keyboard reaches the editor first and then every object", async ({ page }) => {
    await page.goto("/about");
    await live(page).waitFor();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Open the editor" }).first()).toBeFocused();
    for (const name of ["Clock", "Engine", "Robot arm", "Camper van", "Person"]) {
      await page.keyboard.press("Tab");
      await expect(object(page, name)).toBeFocused();
      if (name === "Clock") await expect.poll(() => light(page, "Camper van")).toBeLessThan(40);
      if (name === "Camper van") await expect.poll(() => light(page, "Camper van")).toBeGreaterThan(80);
    }
  });
});

test("the words of the van leave its lamps and the arm free, also while the camera comes", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/about");
  await live(page).waitFor();
  const van = object(page, "Camper van");
  await van.focus();
  const isFree = async () => {
    const [words, body, arm] = await Promise.all([van.locator("span"), van, object(page, "Robot arm")].map((it) => it.boundingBox()));
    const isOver = (box: typeof words) => words!.x < box!.x + box!.width && words!.x + words!.width > box!.x && words!.y < box!.y + box!.height && words!.y + words!.height > box!.y;
    return !isOver(body) && !isOver(arm);
  };
  for (let i = 0; i < 12; i++) {
    expect(await isFree()).toBe(true);
    await page.waitForTimeout(400);
  }
});

for (const [who, open] of Object.entries({
  "the keyboard": async (page: Page) => {
    await object(page, "Person").focus();
    await page.keyboard.press("Enter");
  },
  // A screen reader asks the link itself, wherever it is by then.
  "a screen reader": (page: Page) => object(page, "Person").evaluate((link: HTMLElement) => link.click()),
}))
  test(`the person who walks opens with ${who}`, async ({ page }) => {
    await drawSteadily(page, 48);
    await countDraws(page, false);
    await page.goto("/about");
    await opened(page);
    const { x } = (await object(page, "Person").boundingBox())!;
    await expect.poll(async () => Math.abs((await object(page, "Person").boundingBox())!.x - x)).toBeGreaterThan(2);
    await open(page);
    await page.waitForURL((url) => url.pathname === "/" && url.hash.startsWith("#s="));
    await expect(page.locator(".cm-content")).toContainText("person(");
  });

/**
 * Gives every title, text, link and button a colour of its own, and looks for it in the picture of the screen: what covers a text may not
 * answer a pointer, and for the browser the text is still visible. The scene is a black sheet here, so nothing waits for its pictures.
 * The colours are STEP apart, because a computer without a graphics card draws them up to one beside.
 */
const STEP = 4;
for (const [width, height] of [[1440, 900], [1024, 768], [1440, 700], [390, 844]] as const)
  test(`nothing covers a text or a button on the way down the page, at ${width} by ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await countDraws(page, false);
    await drawSteadily(page);
    await page.goto("/about");
    await live(page).waitFor();
    await page.addStyleTag({ content: "canvas { background: #000 } li b { display: block; font: inherit } *, ::before, ::after { transition: none !important }" });
    const names = await page.evaluate((STEP) => {
      // The words of a card stand beside its picture, without an element of their own.
      for (const card of document.querySelectorAll("main li > a:has(img)"))
        for (const part of [...card.childNodes]) if (part instanceof Text) part.replaceWith(Object.assign(document.createElement("b"), { textContent: part.data }));
      const all = [...document.querySelectorAll<HTMLElement>("main :is(h1, h2, h3, p, b, pre, figcaption, button, a:not([data-object], :has(img)))")];
      const texts = all.filter((text) => text.checkVisibility() && !all.some((other) => other !== text && other.contains(text)));
      return texts.map((text, i) => {
        text.dataset.mark = String(i);
        for (const part of [text, ...text.querySelectorAll<HTMLElement>("*")]) part.style.cssText += `; color: rgb(255 0 ${i * STEP}) !important; background: ${part === text ? `rgb(255 0 ${i * STEP})` : "none"} !important; border-radius: 0 !important`;
        return `${text.localName} "${text.textContent!.trim().slice(0, 40)}"`;
      });
    }, STEP);
    expect(names.length * STEP, "every text has a colour of its own").toBeLessThan(256);
    const seen = new Set<number>();
    const covered = new Set<string>();
    const end = await page.evaluate(() => document.querySelector("main")!.scrollHeight - innerHeight);
    for (let top = 0; ; top += height / 4) {
      await page.evaluate((top) => {
        document.querySelector("main")!.scrollTop = top;
        return new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      }, top);
      const shot = (await page.screenshot()).toString("base64");
      const found = await page.evaluate(async ({ shot, STEP }) => {
        const image = await createImageBitmap(new Blob([Uint8Array.from(atob(shot), (letter) => letter.charCodeAt(0))]));
        const context = new OffscreenCanvas(image.width, image.height).getContext("2d", { willReadFrequently: true })!;
        context.drawImage(image, 0, 0);
        return [...document.querySelectorAll<HTMLElement>("[data-mark]")].flatMap((text) => {
          const place = text.getBoundingClientRect();
          const [x, y] = [place.x + place.width / 2, place.y + place.height / 2];
          // On a phone the machine stands over the upper half, and the words of the tour go by under it.
          const isUnder = innerWidth < 761 && text.closest("article") && y < innerHeight * 0.6;
          if (!text.checkVisibility({ opacityProperty: true }) || isUnder || y < 8 || y > innerHeight - 8) return [];
          const [red, green, blue] = context.getImageData(x, y, 1, 1).data;
          return [{ mark: Number(text.dataset.mark), isThere: red >= 254 && green <= 1 && Math.abs(blue - Number(text.dataset.mark) * STEP) <= 1, sees: `${red} ${green} ${blue}` }];
        });
      }, { shot, STEP });
      for (const { mark, isThere, sees } of found) {
        seen.add(mark);
        if (!isThere) covered.add(`${names[mark]} is under ${sees}`);
      }
      if (top >= end) break;
    }
    expect([...covered]).toEqual([]);
    expect(names.filter((_, i) => !seen.has(i))).toEqual([]);
    expect(names.length).toBeGreaterThan(30);
  });

test("the machines work and the person walks as long as the first screen is seen", async ({ page }) => {
  await drawSteadily(page, 48);
  await countDraws(page, false);
  await page.goto("/about");
  await live(page).waitFor();
  // Only the machines change the picture when the lamp rests.
  await page.mouse.move(700, 300);
  await page.waitForTimeout(1500);
  const names = ["Clock", "Engine", "Robot arm"];
  const places = await Promise.all(names.map(async (name) => (await object(page, name).boundingBox())!));
  const look = () => pointsOf(page, "section[data-live] canvas", places);
  const before = await look();
  for (const points of before) expect(new Set(points.split(",")).size).toBeGreaterThan(50);
  await expect.poll(async () => (await look()).flatMap((points, i) => (points === before[i] ? names[i] : [])), { message: "what stands still" }).toEqual([]);
  const left = async () => (await object(page, "Person").boundingBox())!.x;
  const start = await left();
  await expect.poll(async () => Math.abs((await left()) - start), { timeout: 15_000 }).toBeGreaterThan(40);

  // Nobody sees the scene behind the parts without a machine.
  await page.getByRole("heading", { name: "Use it from your assistant." }).evaluate((element) => element.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(1000);
  const drawn = await draws(page);
  await page.waitForTimeout(500);
  expect(await draws(page)).toBe(drawn);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the first tap lights an object, and the second one opens it", async ({ page }) => {
    await page.goto("/about");
    await live(page).waitFor();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    // Nobody could read a terminal of this width.
    await expect(page.locator('video[src="/about/terminal.mp4"]')).toBeHidden();
    // The first touch ends the round of the lamp, which would light an object before the finger.
    await page.touchscreen.tap(195, 20);
    await object(page, "Engine").tap();
    await expect(object(page, "Engine").locator("span")).toHaveCSS("opacity", "1");
    expect(new URL(page.url()).pathname).toBe("/about");
    // What it says is a button, large enough for a finger, and inside the screen.
    const label = object(page, "Engine").locator("span");
    const box = (await label.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    await label.tap();
    await page.waitForURL((url) => url.pathname === "/" && url.hash.startsWith("#s="));
  });

  test("what an object says stays inside the screen", async ({ page }) => {
    await drawSteadily(page);
    await countDraws(page, false);
    await page.goto("/about");
    await opened(page);
    await page.touchscreen.tap(195, 20);
    for (const name of ["Clock", "Engine", "Camper van", "Person"]) {
      // The person walks, and `tap` waits for what stands still.
      const box = (await object(page, name).boundingBox())!;
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await expect(object(page, name)).toHaveAttribute("data-lit");
      const { x, width } = (await object(page, name).locator("span").boundingBox())!;
      expect(x).toBeGreaterThanOrEqual(8);
      expect(x + width).toBeLessThanOrEqual(382);
    }
  });
});

/** How many points of the picture have the orange of the shirt in the light, right of the words. */
async function shirt(page: Page): Promise<number> {
  const picture = await page.screenshot({ clip: { x: 640, y: 200, width: 400, height: 260 } });
  return page.evaluate(async (bytes) => {
    const image = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
    const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    let points = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] > 190 && data[i + 1] > 50 && data[i + 1] < 120 && data[i + 2] < 50) points++;
    return points;
  }, [...picture]);
}

test("the person stays on the table when the camera leaves, and not on the glass", async ({ page }) => {
  await page.goto("/about#walker");
  await page.locator('[data-shows="walker"]').waitFor();
  await expect.poll(() => shirt(page)).toBeGreaterThan(500);
  // Down as a reader goes, to the middle between the person and the van, where the person is out of the light.
  const main = page.locator("main");
  const [from, far] = await main.evaluate((main) => [main.scrollTop, document.querySelector<HTMLElement>("#van")!.offsetTop - document.querySelector<HTMLElement>("#walker")!.offsetTop]);
  for (let i = 1; i <= 25; i++) {
    await main.evaluate((main, top) => (main.scrollTop = top), from + (far * i) / 50);
    await page.waitForTimeout(40);
  }
  await page.waitForTimeout(1500);
  expect(await shirt(page)).toBeLessThan(100);
});

test("on a phone every line of the scripts fits", async ({ page }) => {
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/about");
    const wide = await page.locator("[data-station] pre").evaluateAll((scripts) => scripts.filter(({ scrollWidth, clientWidth }) => scrollWidth > clientWidth).map(({ textContent }) => textContent));
    expect(wide).toEqual([]);
  }
});

test("on a phone the words go by under the machine, and never over it", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/about");
  await live(page).waitFor();
  // Without the words the upper part of the screen is the same.
  for (const id of ["engine", "van"]) {
    await page.locator(`#${id}`).evaluate((element: HTMLElement) => (element.closest("main")!.scrollTop = element.offsetTop - 200));
    await page.locator(`[data-shows="${id}"]`).waitFor();
    const clip = { x: 0, y: 0, width: 390, height: 340 };
    const before = await page.screenshot({ clip });
    await page.locator(`#${id} > div`).evaluate((words) => (words.style.visibility = "hidden"));
    expect((await page.screenshot({ clip })).equals(before)).toBe(true);
  }
});

test("with less motion the pointer moves nothing, and a click still moves the light at once", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await countDraws(page);
  await page.goto("/about");
  await live(page).waitFor();
  // Longer than the lamp waits before its round, which does not start here.
  await page.waitForTimeout(4000);
  const before = await draws(page);
  await page.mouse.move(700, 700, { steps: 5 });
  await page.waitForTimeout(300);
  expect(await draws(page)).toBe(before);
  await page.mouse.down();
  const once = await draws(page);
  expect(once).toBeGreaterThan(before);
  await page.waitForTimeout(300);
  expect(await draws(page)).toBe(once);
});

/** Between two pictures the page sees many times the time that passed. With 60 a second, 2.9 times that is as slow as 21, which the page does not yet call slow. */
const drawSlowly = async (page: Page, times = 2.9) => {
  await page.addInitScript((times) => {
    const ask = requestAnimationFrame;
    globalThis.requestAnimationFrame = (draw) => ask((time) => draw(time * times));
  }, times);
  await countDraws(page);
};
test("the lamp gets there as soon when the computer draws slowly", async ({ page }) => {
  await drawSlowly(page);
  // The page can look at its own picture at any time.
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, kind: string, options?: object) => unknown;
    Object.assign(HTMLCanvasElement.prototype, {
      getContext(this: HTMLCanvasElement, kind: string, options?: object) {
        return get.call(this, kind, kind === "webgl2" ? { ...options, preserveDrawingBuffer: true } : options);
      },
    });
  });
  await page.goto("/about");
  await live(page).waitFor();
  // Somebody who moves stops the round of the lamp.
  await page.mouse.move(560, 700);
  await page.waitForTimeout(1500);
  // How bright an empty place on the table is, in each picture. The machines go on, so the pictures never end.
  await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>("section[data-live] canvas")!;
    const context = new OffscreenCanvas(8, 8).getContext("2d", { willReadFrequently: true })!;
    const seen: number[] = [];
    const wide = canvas.width / canvas.clientWidth;
    const ends = new Promise<number[]>((resolve) => {
      const look = () => {
        // The first one comes before the move.
        context.drawImage(canvas, 1140 * wide, 740 * wide, 24 * wide, 24 * wide, 0, 0, 8, 8);
        seen.push(context.getImageData(0, 0, 8, 8).data.reduce((sum, value) => sum + value, 0) / 64);
        if (seen.length < 150) requestAnimationFrame(look);
        else resolve(seen);
      };
      look();
    });
    Object.assign(globalThis, { ends });
  });
  await page.mouse.move(1150, 730);
  const seen = await page.evaluate(() => (globalThis as unknown as { ends: Promise<number[]> }).ends);
  const [first, last] = [seen[0], seen.at(-1)!];
  expect(last - first).toBeGreaterThan(20);
  const part = (share: number) => seen.findIndex((bright) => bright - first > share * (last - first));
  // A lamp that counts pictures needs 20.
  expect(part(0.95) - part(0.02)).toBeLessThanOrEqual(11);
});

/** As in a browser that has it off. */
const withoutWebGL = (page: Page) =>
  page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) => unknown;
    Object.assign(HTMLCanvasElement.prototype, {
      getContext(this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
        return kind.startsWith("webgl") ? null : get.call(this, kind, ...rest);
      },
    });
  });

/** How far apart two pictures are, from 0 to 255 for each point. */
const apart = (page: Page, one: Buffer, other: Buffer): Promise<number> =>
  page.evaluate(
    async (pictures) => {
      const [one, other] = await Promise.all(
        pictures.map(async (bytes) => {
          const image = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
          // Small, so an edge that is half a point away does not count.
          const context = new OffscreenCanvas(64, 40).getContext("2d")!;
          context.drawImage(image, 0, 0, 64, 40);
          return context.getImageData(0, 0, 64, 40).data;
        }),
      );
      return one.reduce((sum, value, i) => sum + Math.abs(value - other[i]), 0) / (one.length * 0.75);
    },
    [[...one], [...other]],
  );

for (const [name, viewport] of Object.entries({ "a wide screen": { width: 1280, height: 800 }, "a phone": { width: 390, height: 844 } }))
  test(`on ${name} the pictures that stand in for the scene show the scene`, async ({ browser, page }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/about");
    await live(page).waitFor();
    // The picture below goes away.
    await page.waitForTimeout(1000);
    const scene = await page.screenshot();

    const still = await browser.newPage({ viewport });
    await withoutWebGL(still);
    const said = still.waitForEvent("console", (message) => message.text().includes("stays a picture"));
    await still.goto("/about");
    await said;
    await still.waitForTimeout(1000);
    expect(await apart(page, scene, await still.screenshot())).toBeLessThan(6);
    await still.close();

    // The one from before the scene is ready is the table in the dark. The objects never come.
    const early = await browser.newPage({ viewport });
    await early.route("**/*.glb", () => {});
    await early.goto("/about");
    await early.waitForTimeout(1000);
    const { width, height } = viewport;
    const clip = { x: width / 2, y: height * 0.45, width: width / 2, height: height * 0.5 };
    expect(await brightness(early, await early.screenshot({ clip }))).toBeLessThan(25);
    await early.close();
  });

/** How bright each row of the right half of the screen is, from 0 to 255. */
const rows = (page: Page, picture: Buffer): Promise<number[]> =>
  page.evaluate(async (bytes) => {
    const image = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
    const [wide, high] = [Math.floor(image.width / 2), image.height];
    const context = new OffscreenCanvas(wide, high).getContext("2d", { willReadFrequently: true })!;
    context.drawImage(image, -wide, 0);
    return Array.from({ length: high }, (_, y) => context.getImageData(0, y, wide, 1).data.reduce((sum, value, i) => sum + (i % 4 === 3 ? 0 : value), 0) / (wide * 3));
  }, [...picture]);

for (const [name, viewport] of Object.entries({ "a wide screen": { width: 1280, height: 800 }, "a phone": { width: 390, height: 844 } })) {
  const scroll = (page: Page, top: string) =>
    page.evaluate((top) => {
      const main = document.querySelector("main")!;
      main.scrollTop = top === "end" ? main.scrollHeight : main.scrollTop + document.querySelector("#van")!.getBoundingClientRect().bottom - innerHeight * Number(top);
    }, top);

  test(`on ${name} the dark comes over the van without an edge`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/about#van");
    await page.locator('[data-shows="van"]').waitFor();
    // The next part begins here, over the wood before the van.
    const at = name === "a phone" ? 0.36 : 0.85;
    await scroll(page, String(at));
    await page.waitForTimeout(1500);
    const bright = await rows(page, await page.screenshot());
    const edge = Math.round(viewport.height * at);
    expect(bright[edge - 90], "the wood is seen").toBeGreaterThan(20);
    const steps = bright.slice(edge - 30, edge + 30).map((value, i, all) => Math.abs(value - (all[i - 1] ?? value)));
    expect(Math.max(...steps)).toBeLessThan(6);
  });

  test(`on ${name} the page ends at the lit table`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/about");
    await opened(page);
    const clip = { x: viewport.width / 2, y: viewport.height * 0.45, width: viewport.width / 2, height: viewport.height * 0.4 };
    const first = await page.screenshot({ clip });
    await scroll(page, "end");
    await expect(page.getByRole("link", { name: "Open the editor" }).last()).toBeInViewport();
    await page.waitForTimeout(1500);
    const last = await page.screenshot({ clip });
    expect(await apart(page, first, last)).toBeLessThan(12);
    expect(await brightness(page, last)).toBeGreaterThan((await brightness(page, first)) * 0.8);
  });

  test(`on ${name} the machines work at the end of the page`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await drawSteadily(page);
    await countDraws(page, false);
    await page.goto("/about");
    await live(page).waitFor();
    await page.getByRole("heading", { name: "Use it from your assistant." }).evaluate((element) => element.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(500);
    const covered = await draws(page);
    await scroll(page, "end");
    await expect.poll(() => draws(page)).toBeGreaterThan(covered + 500);
  });
}

test("without WebGL the page ends at a picture of the table", async ({ page }) => {
  await withoutWebGL(page);
  const said = page.waitForEvent("console", (message) => message.text().includes("stays a picture"));
  await page.goto("/about");
  await said;
  await page.locator("footer").scrollIntoViewIfNeeded();
  const table = page.locator('img[src="/about/table.webp"]').last();
  await expect(table).toBeInViewport();
  await expect.poll(() => table.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth)).toBeGreaterThan(1000);
});

test("without WebGL a picture stands there, and the way to the editor is open", async ({ page }) => {
  await withoutWebGL(page);
  const said = page.waitForEvent("console", (message) => message.text().includes("stays a picture"));
  await page.goto("/about");
  await said;
  await expect(live(page)).toHaveCount(0);
  await expect.poll(() => page.locator("section img").first().evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(1000);
  // Nobody can say which object a link would open.
  await expect(page.locator("[data-object]:visible")).toHaveCount(0);
  await page.getByRole("link", { name: "Open the editor" }).first().click();
  await page.waitForURL("/");
  // The editor cannot draw either, and says so. Its panels may stand there for a moment before that.
  await expect(page.getByRole("alert")).toHaveText("Something went wrong in Alchemesh.");
});

test("on another computer every link stays there", async ({ page }) => {
  await page.goto("/about");
  const links = await page.locator('main a[href^="/"]').evaluateAll((links) => links.map((link) => link.getAttribute("href")!));
  expect(links.length).toBeGreaterThan(10);
  for (const link of new Set(links)) {
    const got = await page.request.get(link);
    expect([new URL(got.url()).host, got.status()], link).toEqual([new URL(page.url()).host, 200]);
  }
  await page.getByRole("link", { name: "Open the editor" }).first().click();
  await page.waitForURL("/");
});

test("a reader who goes down the whole page loads every object once", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (request) => request.url().endsWith(".glb") && asked.push(new URL(request.url()).pathname));
  await page.goto("/about");
  await live(page).waitFor();
  for (const id of ["engine", "clock", "arm", "walker", "van"]) {
    await page.locator(`#${id}`).evaluate((element) => element.scrollIntoView({ block: "center" }));
    await page.locator(`[data-shows="${id}"]`).waitFor();
  }
  expect(asked.toSorted()).toEqual(["arm", "clock", "engine", "lamp", "van", "walker"].map((id) => `/about/objects/${id}.glb`));
});

test("the scene is light from its first picture where the browser says only by a name that it has no graphics card", async ({ browser }) => {
  const drawnBy = async (name: string) => {
    const page = await browser.newPage();
    await drawSteadily(page);
    await countDraws(page, false);
    await page.addInitScript((name) => {
      const { getParameter } = WebGL2RenderingContext.prototype;
      WebGL2RenderingContext.prototype.getParameter = function (what) {
        // RENDERER, and the one of WEBGL_debug_renderer_info.
        return what === 0x1f01 || what === 0x9246 ? name : getParameter.call(this, what);
      };
      const it = globalThis as unknown as { draws: number };
      const drawn: number[] = [];
      Object.assign(globalThis, { drawn });
      let before = 0;
      const look = () => {
        if (document.querySelector("section[data-live]") && it.draws > before) drawn.push(it.draws - before);
        before = it.draws;
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    }, name);
    await page.goto("/about");
    const drawn = () => page.evaluate(() => (globalThis as unknown as { drawn: number[] }).drawn);
    // The first ones also have what was drawn to get ready.
    await expect.poll(async () => (await drawn()).length).toBeGreaterThan(5);
    const each = (await drawn())[4];
    await page.close();
    return each;
  };
  const whole = await drawnBy("ANGLE (NVIDIA, NVIDIA GeForce RTX 3060, OpenGL 4.6)");
  // The reflection draws the machines once more.
  for (const name of ["llvmpipe, or similar", "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device), SwiftShader driver)", "ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11)"])
    expect(await drawnBy(name), name).toBeLessThan(whole * 0.8);
});

/** A busy page hears late what came into sight and what left it, and then everything at once. This one is busy from `isBusy = true` until `hear()`. */
const hearLate = (page: Page) =>
  page.addInitScript(() => {
    const late: (() => void)[] = [];
    const it = Object.assign(globalThis, { isBusy: false, hear: () => ((it.isBusy = false), late.splice(0).forEach((tell) => tell())) });
    globalThis.IntersectionObserver = class extends IntersectionObserver {
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        const kept: IntersectionObserverEntry[] = [];
        super((seen, self) => {
          if (!it.isBusy) return callback(seen, self);
          if (!kept.length) late.push(() => callback(kept.splice(0), self));
          kept.push(...seen);
        }, options);
      }
    };
  });

for (const [name, id] of Object.entries({ "the first screen": null, "a machine": "arm" }))
  test(`${name} goes on after the page was too busy to hear that it was away for a moment`, async ({ page }) => {
    await hearLate(page);
    await drawSteadily(page);
    await countDraws(page, false);
    await page.goto("/about");
    await live(page).waitFor();
    const place = page.locator(id ? `#${id}` : "h1");
    await place.evaluate((element) => element.scrollIntoView({ block: "center" }));
    if (id) await page.locator(`[data-shows="${id}"]`).waitFor();
    // The light and the turn come to rest.
    await page.waitForTimeout(3000);
    await place.evaluate(async (element) => {
      const it = globalThis as unknown as { isBusy: boolean; hear(): void };
      const main = element.closest("main")!;
      const back = main.scrollTop;
      const pictures = async () => {
        for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
      };
      it.isBusy = true;
      main.scrollTop = document.querySelector<HTMLElement>("#demos")!.getBoundingClientRect().top + back + innerHeight;
      await pictures();
      main.scrollTop = back;
      await pictures();
      it.hear();
    });
    await page.waitForTimeout(1000);
    const before = await draws(page);
    await expect.poll(() => draws(page), { timeout: 5000 }).toBeGreaterThan(before);
  });

test("the editor loads nothing of this page", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (request) => asked.push(new URL(request.url()).pathname));
  await page.goto("/");
  await page.getByRole("region", { name: "Parts" }).getByRole("listitem").first().waitFor();
  await page.waitForLoadState("networkidle");
  expect(asked.filter((path) => path.includes("about"))).toEqual([]);
});

test.describe("an object in the hands of the reader", () => {
  const station = (page: Page, title: RegExp) => page.locator("article", { has: page.getByRole("heading", { name: title }) });
  const stage = (page: Page) => page.locator("[data-shows]");
  const see = async (page: Page, id: string) => {
    await page.locator(`#${id}`).evaluate((element) => element.scrollIntoView({ block: "center" }));
    await page.locator(`[data-shows="${id}"]`).waitFor();
  };
  const open = async (page: Page, id: string) => {
    await page.goto("/about");
    await live(page).waitFor();
    await see(page, id);
  };
  /** The machine, without the words. */
  const machine = (page: Page) => page.screenshot({ clip: { x: 640, y: 60, width: 620, height: 680 } });

  test("the orange of the arm stays orange in the strong light", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "arm");
    const points = await page.evaluate(async (bytes) => {
      const image = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
      const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, image.width, image.height);
      let [orange, pink] = [0, 0];
      for (let i = 0; i < data.length; i += 4) {
        const [red, green, blue] = data.subarray(i, i + 3);
        // Much more red than green, so neither the ivory of the arm nor the wood.
        if (red < 200 || red - green < 80) continue;
        if (blue > green * 0.75) pink++;
        else orange++;
      }
      return { orange, pink };
    }, [...(await machine(page))]);
    expect(points.orange).toBeGreaterThan(1000);
    expect(points.pink).toBeLessThan(points.orange / 20);
  });

  test("the page says that it works on a number while the engine takes long, and the machine stays", async ({ page }) => {
    await drawSteadily(page);
    await countDraws(page, false);
    let give = () => {};
    const waits = new Promise<void>((resolve) => (give = resolve));
    await page.route("**/*.wasm*", async (route) => {
      await waits;
      await route.continue();
    });
    await open(page, "engine");
    const cylinders = page.getByRole("slider", { name: "cylinders" });
    await cylinders.press("End");
    const working = page.locator("#engine").getByRole("status").filter({ hasText: "Updating…" });
    await expect(working).toBeVisible();
    const [points] = await pointsOf(page, "[data-shows] canvas", [(await stage(page).locator("canvas").boundingBox())!]);
    // Only the engine is red.
    const colors = points.split(",").map(Number);
    expect(colors.filter((red, i) => i % 4 === 0 && red > 90 && colors[i + 1] < red / 3).length).toBeGreaterThan(2000);
    give();
    await expect(stage(page)).toHaveAttribute("data-made", /^cylinders = 7$/m);
    await expect(working).toHaveCount(0);
  });

  test("a number that is dragged changes the machine, and the editor opens what the reader made", async ({ page }) => {
    // Without the motion, only the number changes the picture.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "engine");
    const cylinders = page.getByRole("slider", { name: "cylinders" });
    await expect(cylinders).toHaveAttribute("aria-valuenow", "5");
    const before = await machine(page);
    const box = (await cylinders.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 200, box.y + box.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect(cylinders).toHaveAttribute("aria-valuenow", "7");
    // What the engine made last is what the script says now.
    await expect(stage(page)).toHaveAttribute("data-made", /^cylinders = 7$/m);
    expect((await machine(page)).equals(before)).toBe(false);

    await station(page, /Drag a number/).getByRole("link", { name: "Open in the editor" }).click();
    await expect(page.locator(".cm-content")).toContainText("cylinders = 7");
  });

  test("a machine goes on after a number changed", async ({ page }) => {
    await drawSteadily(page);
    await countDraws(page, false);
    await open(page, "arm");
    const canvas = stage(page).locator("canvas");
    await page.getByRole("slider", { name: "cup_x" }).press("End");
    await expect(stage(page)).toHaveAttribute("data-made", /^cup_x = 400$/m);
    // The light and the turn come to rest, and the engine makes the motion.
    await page.waitForTimeout(4000);
    const look = async () => (await pointsOf(page, "[data-shows] canvas", [(await canvas.boundingBox())!]))[0];
    const before = await look();
    expect(new Set(before.split(",")).size).toBeGreaterThan(50);
    await expect.poll(async () => (await look()) === before, { timeout: 15_000 }).toBe(false);
  });

  test("a hand turns the machine", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "van");
    const before = await machine(page);
    await page.mouse.move(900, 420);
    await page.mouse.down();
    await page.mouse.move(1100, 420, { steps: 4 });
    await page.mouse.up();
    expect((await machine(page)).equals(before)).toBe(false);
  });


  test("the keys change a number, and stop at its ends", async ({ page }) => {
    await open(page, "clock");
    const angle = page.getByRole("slider", { name: "to_wheel" });
    await angle.press("ArrowRight");
    await expect(angle).toHaveAttribute("aria-valuenow", "61");
    await angle.press("Home");
    await angle.press("ArrowLeft");
    await expect(angle).toHaveAttribute("aria-valuenow", "40");
    await expect(stage(page)).toHaveAttribute("data-made", /^to_wheel = 40$/m);
  });

  test("the person changes with the numbers, and the engine comes only when a number is near", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const asked: string[] = [];
    page.on("request", (request) => request.url().includes(".wasm") && asked.push(new URL(request.url()).pathname));
    await page.goto("/about");
    await live(page).waitFor();
    await page.waitForLoadState("networkidle");
    expect(asked).toEqual([]);
    await see(page, "walker");
    const before = await machine(page);
    await page.getByRole("slider", { name: "height" }).press("End");
    await expect(stage(page)).toHaveAttribute("data-made", /^height = 200$/m);
    expect((await machine(page)).equals(before)).toBe(false);
  });




  test("a machine keeps the numbers of the reader when the camera comes back", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "engine");
    await page.getByRole("slider", { name: "cylinders" }).press("End");
    await expect(stage(page)).toHaveAttribute("data-made", /^cylinders = 7$/m);
    const mine = await machine(page);
    await see(page, "clock");
    await see(page, "engine");
    await expect(page.getByRole("slider", { name: "cylinders" })).toHaveAttribute("aria-valuenow", "7");
    expect((await machine(page)).equals(mine)).toBe(true);
  });


  test("the page says so when a file could not be made", async ({ page }) => {
    await page.route("**/*.wasm", (route) => route.abort());
    await open(page, "van");
    await page.getByRole("button", { name: "Download GLB" }).click();
    await expect(station(page, /bigger wheels/).getByRole("alert")).toHaveText("The file was not made. Try again.");
    await page.unroute("**/*.wasm");
    const arrives = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download GLB" }).click();
    expect((await arrives).suggestedFilename()).toBe("van.glb");
    await expect(station(page, /bigger wheels/).getByRole("alert")).toHaveCount(0);
  });

  test("a file can be saved from the page", async ({ page }) => {
    await open(page, "van");
    for (const [format, start] of [["GLB", "glTF"], ["STEP", "ISO-10303-21"]]) {
      const arrives = page.waitForEvent("download");
      await page.getByRole("button", { name: `Download ${format}` }).click();
      const file = await arrives;
      expect(file.suggestedFilename()).toBe(`van.${format.toLowerCase()}`);
      expect((await readFile(await file.path())).toString("latin1", 0, 40)).toContain(start);
    }
  });
  test("without WebGL every object is a picture, and no button offers what cannot be done", async ({ page }) => {
    await withoutWebGL(page);
    await page.goto("/about");
    await station(page, /bigger wheels/).evaluate((element) => element.scrollIntoView({ block: "center" }));
    const picture = page.locator('img[src="/about/van.webp"]');
    await expect(picture).toBeVisible();
    await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(300);
    await expect(page.getByRole("button", { name: /Download/ })).toHaveCount(0);
    await expect(station(page, /bigger wheels/).getByRole("link", { name: "Open in the editor" })).toBeVisible();
  });
});

test.describe("the films", () => {
  const film = (page: Page) => page.locator("figure", { has: page.locator('video[src="/about/editor.mp4"]') });
  const time = (page: Page) => film(page).locator("video").evaluate((video: HTMLVideoElement) => video.currentTime);

  test("a film comes when it is in sight, and stays stopped for somebody who stopped it", async ({ page }) => {
    const asked: string[] = [];
    page.on("request", (request) => asked.push(new URL(request.url()).pathname));
    await page.goto("/about");
    await live(page).waitFor();
    expect(asked.filter((path) => path.endsWith(".mp4"))).toEqual([]);

    await film(page).evaluate((element) => element.scrollIntoView({ block: "center" }));
    await expect.poll(() => time(page)).toBeGreaterThan(0.2);
    await film(page).getByRole("button", { name: "Pause" }).click();
    await expect(film(page).getByRole("button", { name: "Play" })).toBeVisible();
    const stopped = await time(page);
    await page.evaluate(() => scrollTo(0, 0));
    await film(page).evaluate((element) => element.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(500);
    expect(await time(page)).toBe(stopped);
  });

  test("on a phone the words under the film say that the demo is scripted", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/about");
    await expect(film(page).getByText("Scripted demo, not written by Claude")).toBeVisible();
  });

  test("with less motion a film waits for its button", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/about");
    await film(page).evaluate((element) => element.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(500);
    expect(await time(page)).toBe(0);
    await film(page).getByRole("button", { name: "Play" }).click();
    await expect.poll(() => time(page)).toBeGreaterThan(0.2);
  });
});

test("the cards of the about page stand in the light of the workshop, and apart from the film below", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/about");
  const cards = page.getByRole("region", { name: "Watch a scripted demo." }).getByRole("link");
  await expect(cards).toHaveText([/people/, /crosses the street/, /planetary gear/]);
  for (const card of await cards.all()) {
    const picture = card.locator("img");
    await picture.scrollIntoViewIfNeeded();
    await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth)).toBeGreaterThan(0);
    // The gray room of the editor has more than 170, and the dark of the page has 11.
    const shot = await picture.screenshot();
    const bright = await brightness(page, shot);
    expect(bright).toBeGreaterThan(25);
    expect(bright).toBeLessThan(120);
    expect(await warmth(page, shot)).toBeGreaterThan(30);
  }
  const words = (await cards.first().boundingBox())!;
  const film = (await page.locator('video[src="/about/editor.mp4"]').boundingBox())!;
  expect(film.y - words.y - words.height).toBeGreaterThan(40);
});

test("a card of the about page plays its demo in the editor", async ({ page }) => {
  await page.goto("/about");
  const cards = page.getByRole("region", { name: "Watch a scripted demo." }).getByRole("link");
  await expect(cards).toHaveCount(3);
  for (const card of await cards.all()) {
    await card.scrollIntoViewIfNeeded();
    await expect.poll(() => card.locator("img").evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth)).toBeGreaterThan(0);
  }
  const ask = (await cards.first().textContent())!;
  await cards.first().click();
  await expect(page.getByText("Scripted demo, not written by Claude")).toBeVisible();
  await expect(page.getByRole("log").locator(".person").first()).toHaveText(ask);
});
