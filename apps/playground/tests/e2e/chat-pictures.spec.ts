/**
 * A person shows the model what they want, and gets a picture of what came of it.
 *
 * What can go wrong, and chose these tests: the file is huge, broken, of a kind that the browser does
 * not open or no picture; ten come at once; a photo says where it was taken; the picture becomes a
 * texture, or a texture goes to the model; the text in the field is lost; the picture is lost when a
 * message waits for a key, fails, or is taken back; the picture of the scene hides the way on after an
 * answer that failed halfway, or its own failure keeps the page busy; it goes to a company that the person did not
 * choose; the model loses it when the conversation starts again; the thumbnails push the button away.
 */
import { truncate, writeFile } from "node:fs/promises";
import type { Locator, Page } from "@playwright/test";
import { TRIAL_PORT } from "../../playwright.config.ts";
import { hold, holdAt, squares } from "./dropping.ts";
import type { FakeClaude } from "./fake-claude.ts";
import { expect, Playground, test } from "./playground.ts";

const STOOL = 'units("mm")\nseat = cyl(150, 20, z0=300)\nleg = cyl(20, 300, z0=0)\n';
const write = (script: string) => ({ blocks: [{ tool: "write_script", input: { script } }] });
const look = (view: string) => ({ blocks: [{ tool: "look", input: { view } }] });
const say = (text: string) => ({ blocks: [{ text }] });

const shots = (page: Page) => page.getByRole("list", { name: "Pictures for this message" }).getByRole("listitem");
const ready = (page: Page) => shots(page).getByRole("img");
const problem = (page: Page) => page.locator(".composer").getByRole("alert");
const png = (name = "chair.png", body = squares(120, 80)) => ({ name, mimeType: "image/png", buffer: body });

/** Chooses files with the button. */
async function add(page: Page, ...files: { name: string; mimeType: string; buffer: Buffer }[] | string[]): Promise<void> {
  const asked = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Add a picture" }).click();
  await (await asked).setFiles(files as string[]);
}

interface Source {
  source: { data: string; media_type: string };
}
/** The pictures in one request that left the page, those of the person first. */
const sent = (claude: FakeClaude, request: number) =>
  claude.received[request].body.messages.flatMap(({ content }) => content.filter(({ type }) => type === "image")).map((block) => (block as unknown as Source).source);
const words = (claude: FakeClaude, request: number) => JSON.stringify(claude.received[request].body.messages);

async function answered(playground: Playground, text: string): Promise<void> {
  await expect(playground.conversation.locator(".answer").last()).toHaveText(text);
  await expect(playground.send).toBeVisible();
}

test("a picture goes with the message, waits for the key, stays for the next requests, and the answer ends with the scene", async ({ playground, page, claude }) => {
  claude.willAnswer(write(STOOL), say("A stool."), say("Closer."));
  const field = page.locator(".composer");
  const { height } = (await field.boundingBox())!;
  await add(page, png());
  await expect(ready(page)).toHaveCount(1);
  await playground.ask("Like this one");
  await playground.giveKey();
  await answered(playground, "A stool.");
  expect((await field.boundingBox())!.height).toBe(height);
  await expect(playground.conversation.getByRole("button", { name: "Your picture, open it large" }).first()).toBeVisible();
  const result = playground.conversation.getByRole("img", { name: "The scene after this answer" });
  await expect(result).toBeVisible();

  await playground.ask("Closer to the picture");
  await answered(playground, "Closer.");
  // It changed nothing, so there is nothing new to see.
  await expect(result).toHaveCount(1);
  for (const request of [0, 1, 2]) expect(sent(claude, request)).toHaveLength(1);
  expect(words(claude, 0)).toContain("proportions");
});

/** Where the thing in a picture ends on each side, as a share of the picture. The light on the floor is grey and the thing is red. */
const extent = (image: Locator) =>
  image.evaluate(async (element: HTMLImageElement) => {
    await element.decode();
    const canvas = new OffscreenCanvas(element.naturalWidth, element.naturalHeight), paper = canvas.getContext("2d")!;
    paper.drawImage(element, 0, 0);
    const { data, width, height } = paper.getImageData(0, 0, canvas.width, canvas.height);
    const [xs, ys]: number[][] = [[], []];
    for (let i = 0; i < width * height; i++) if (data[4 * i] > 1.6 * data[4 * i + 1] && data[4 * i] > 40) xs.push(i % width), ys.push(Math.floor(i / width));
    const span = (all: number[]) => all.reduce((most, one) => Math.max(most, one), 0) - all.reduce((least, one) => Math.min(least, one), Infinity);
    return { wide: span(xs), high: span(ys) };
  });

for (const [name, viewport] of [["1280", { width: 1280, height: 800 }], ["390", { width: 390, height: 844 }]] as const)
  test.describe(`at ${name}`, () => {
    test.use({ viewport });
    test("the last picture of the person stands beside the scene from its front, and an answer in a conversation without one ends as before", async ({ page, claude }) => {
      const playground = new Playground(page);
      await (name === "390" ? playground.openChat() : playground.open());
      // A plate that is four times as wide as it is high and deep to the back, so only the front shows it like this.
      const plate = (high: number) => `units("mm")\nplate = box(160, 200, ${high}, z0=0) | color(0.9, 0.05, 0.05)\n`;
      claude.willAnswer(write(plate(40)), say("Without a picture."), write(plate(41)), say("With the first."), write(plate(42)), say("With the last."), write(plate(43)), look("front"), say("Still with it."));
      const scene = playground.conversation.getByRole("img", { name: "The scene after this answer" });
      const yours = playground.conversation.locator(".beside").getByRole("img", { name: "Your picture" });
      await playground.ask("A plate");
      await playground.giveKey();
      await answered(playground, "Without a picture.");
      await expect(scene).toHaveCount(1);
      await expect(yours).toHaveCount(0);
      expect(await scene.evaluate((image: HTMLImageElement) => image.naturalWidth / image.naturalHeight)).toBeCloseTo(1.5, 1);

      await add(page, png("first.png", squares(120, 80)));
      await playground.ask("Like this");
      await answered(playground, "With the first.");
      await add(page, png("second.png", squares(60, 60)), png("third.png", squares(50, 100)));
      await playground.ask("Like these");
      await answered(playground, "With the last.");
      // No picture came with this one, and the last one still counts.
      await playground.ask("A little higher");
      await answered(playground, "Still with it.");
      await expect(yours).toHaveCount(3);
      const shapes = await yours.evaluateAll((images) => images.map((image) => ((image as HTMLImageElement).naturalWidth / (image as HTMLImageElement).naturalHeight)));
      expect(shapes.map((shape) => shape.toFixed(1))).toEqual(["1.5", "0.5", "0.5"]);
      // The look at the front is this picture already.
      await expect(scene).toHaveCount(4);
      await expect(playground.conversation.getByRole("img")).toHaveCount(4 + 3 + 3);

      const { wide, high } = await extent(scene.last());
      expect(wide / high).toBeCloseTo(160 / 43, 0);
      const [left, right, log] = [(await yours.last().boundingBox())!, (await scene.last().boundingBox())!, (await playground.conversation.boundingBox())!];
      expect([left.y, left.height, left.width]).toEqual([right.y, right.height, right.width]);
      expect(left.x + left.width).toBeLessThan(right.x);
      expect(right.x + right.width).toBeLessThanOrEqual(log.x + log.width);
      await expect(scene.last()).toBeInViewport({ ratio: 0.9 });

      // Nothing covers what is there to be compared, and the large one has the buttons, also for the keyboard.
      const tools = (at: Locator) => at.getByRole("link", { name: "Download the picture" }).or(at.getByRole("button", { name: "Copy the picture" }));
      await expect(tools(playground.conversation)).toHaveCount(2);
      await expect(tools(playground.conversation.locator(".beside"))).toHaveCount(0);
      for (const picture of ["Your picture", "The scene after this answer"]) {
        await playground.conversation.locator(".beside").last().getByRole("button", { name: `${picture}, open it large` }).press("Enter");
        const large = page.getByRole("dialog", { name: picture });
        await expect(tools(large)).toHaveCount(2);
        for (const tool of await tools(large).all()) {
          await expect(tool).toBeInViewport({ ratio: 1 });
          await tool.focus();
          await expect(tool).toBeFocused();
        }
        await page.keyboard.press("Escape");
        await expect(large).toBeHidden();
      }
    });
  });

test("a photo leaves the page small and without the place where it was taken", async ({ playground, page, claude }) => {
  claude.willAnswer(say("A field."));
  // A JPEG of the browser, with a block of the camera behind its first two bytes.
  const plain = Buffer.from(await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(4000, 3000);
    const paper = canvas.getContext("2d")!;
    for (let i = 0; i < 3000; i++) (paper.fillStyle = `hsl(${(i * 47) % 360} 70% ${30 + (i % 50)}%)`), paper.fillRect((i * 97) % 4000, (i * 61) % 3000, 160, 120);
    return [...new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg", quality: 0.95 })).arrayBuffer())];
  }));
  const place = Buffer.from("Exif\0\0GPSLatitude -23.5505 GPSLongitude -46.6333");
  const head = Buffer.from([0xff, 0xe1, 0, place.length + 2]);
  const photo = Buffer.concat([plain.subarray(0, 2), head, place, plain.subarray(2)]);
  await add(page, { name: "photo.jpg", mimeType: "image/jpeg", buffer: photo });
  await expect(ready(page)).toHaveCount(1);
  await playground.ask("A field like this");
  await playground.giveKey();
  await answered(playground, "A field.");
  const [{ data }] = sent(claude, 0);
  const bytes = Buffer.from(data, "base64");
  expect(bytes.length).toBeLessThanOrEqual(250_000);
  expect(bytes.length).toBeGreaterThan(20_000);
  expect(bytes.toString("latin1")).not.toMatch(/GPS|Exif/);
});

test("a message can be only a picture, and Enter sends it", async ({ playground, page, claude }) => {
  claude.willAnswer(write(STOOL), say("A stool."));
  await expect(playground.send).toBeDisabled();
  await add(page, png());
  await expect(playground.send).toBeEnabled();
  await playground.message.press("Enter");
  await playground.giveKey();
  await answered(playground, "A stool.");
  expect(sent(claude, 0)).toHaveLength(1);
});

/** A device that needs long for a picture: none is ready before the test says so. */
async function slowly(page: Page): Promise<() => Promise<void>> {
  await page.evaluate(() => {
    const { promise, resolve } = Promise.withResolvers<void>();
    const convert = OffscreenCanvas.prototype.convertToBlob;
    OffscreenCanvas.prototype.convertToBlob = async function (options) {
      await promise;
      return convert.call(this, options);
    };
    Object.assign(window, { goOn: resolve });
  });
  return () => page.evaluate(() => (window as unknown as { goOn: () => void }).goOn());
}

test("a message that is sent before its picture is ready waits for it, says so, and goes out by itself", async ({ playground, page, claude }) => {
  claude.willAnswer(say("A stool."));
  const goOn = await slowly(page);
  await add(page, png());
  await expect(shots(page)).toHaveCount(1);
  await playground.ask("Like this one");
  await expect(playground.send).toHaveAttribute("aria-busy", "true");
  await expect(playground.message).toHaveValue("Like this one");
  await expect(playground.connect).toBeHidden();
  await goOn();
  await playground.giveKey();
  await answered(playground, "A stool.");
  await expect(playground.message).toHaveValue("");
  expect(sent(claude, 0)).toHaveLength(1);
});

test("a message that waits stays when its picture cannot be used, or when the person writes on", async ({ playground, page, claude }) => {
  claude.willAnswer(say("Hello."), say("A stool."));
  await playground.ask("Hi");
  await playground.giveKey();
  await answered(playground, "Hello.");
  const goOn = await slowly(page);
  await add(page, png("good.png"), png("broken.png", squares(400, 300).subarray(0, 200)));
  await playground.ask("Like these");
  await expect(playground.send).toHaveAttribute("aria-busy", "true");
  await goOn();
  await expect(problem(page)).toContainText("broken.png cannot be opened");
  await expect(playground.send).not.toHaveAttribute("aria-busy", "true");
  await expect(playground.message).toHaveValue("Like these");
  await expect(ready(page)).toHaveCount(1);

  const goOnAgain = await slowly(page);
  await add(page, png("second.png"));
  await playground.message.press("Enter");
  await expect(playground.send).toHaveAttribute("aria-busy", "true");
  await playground.message.pressSequentially(", but red");
  await expect(playground.send).not.toHaveAttribute("aria-busy", "true");
  await goOnAgain();
  await expect(ready(page)).toHaveCount(2);
  await expect(playground.message).toHaveValue("Like these, but red");
  expect(claude.received).toHaveLength(1);
});

test("files that cannot be used say why, and the good ones beside them stay", async ({ playground: _, page }, info) => {
  await add(page, png("good.png"), png("broken.png", squares(400, 300).subarray(0, 200)), { name: "phone.heic", mimeType: "image/heic", buffer: Buffer.from("no") }, { name: "notes.pdf", mimeType: "application/pdf", buffer: Buffer.from("no") });
  await expect(problem(page)).toContainText("broken.png cannot be opened");
  await expect(problem(page)).toContainText("This browser cannot open HEIC");
  await expect(problem(page)).toContainText("notes.pdf is no picture");
  await expect(ready(page)).toHaveCount(1);
  const huge = info.outputPath("huge.png");
  await writeFile(huge, "");
  await truncate(huge, 60_000_001);
  await add(page, huge);
  await expect(problem(page)).toContainText("huge.png is too large");
  await expect(ready(page)).toHaveCount(1);
});

test("a picture and a text on the clipboard both arrive, and a picture alone too", async ({ playground, page }) => {
  await playground.message.fill("Make ");
  const paste = (text: string | null) =>
    playground.message.evaluate((field, [text, body]) => {
      const data = new DataTransfer();
      if (text) data.setData("text/plain", text);
      data.items.add(new File([Uint8Array.from(atob(body!), (letter) => letter.charCodeAt(0))], "image.png", { type: "image/png" }));
      return field.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, [text, squares().toString("base64")] as const);
  // The browser writes the text by itself when the page does not take the paste for itself.
  expect(await paste("this")).toBe(true);
  await expect(ready(page)).toHaveCount(1);
  expect(await paste(null)).toBe(false);
  await expect(ready(page)).toHaveCount(2);
  await expect(playground.message).toHaveValue("Make ");
});

test("over the field a picture is a reference and the text stays, and over the scene it is still a texture", async ({ playground, page }) => {
  await playground.message.fill("A chair for my desk");
  const { x, y, width, height } = (await page.locator(".composer").boundingBox())!;
  const letGo = await holdAt(page, { x: x + width / 2, y: y + height / 2 }, { name: "chair.png", body: squares() });
  await expect(page.getByText("Add as a reference")).toBeVisible();
  await expect(playground.message).toHaveValue("A chair for my desk");
  await letGo();
  await expect(page.getByText("Add as a reference")).toBeHidden();
  await expect(ready(page)).toHaveCount(1);
  await expect(playground.message).toHaveValue("A chair for my desk");
  await expect(playground.script).not.toContainText("chair.png");

  const over = await hold(page, { name: "wood.png", body: squares() });
  await expect(page.getByText("Add as a reference")).toBeHidden();
  await over();
  await expect(playground.script).toContainText("wood.png");
  await expect(ready(page)).toHaveCount(1);
});

test("the conversation starts again and the model still has the picture, and the file of the conversation has it too", async ({ playground, page, claude }) => {
  claude.willAnswer(write(STOOL), look("iso"), say("A stool."), { status: 413, type: "request_too_large", message: "Too large." }, say("Closer."));
  await add(page, png());
  await playground.ask("Like this one");
  await playground.giveKey();
  await answered(playground, "A stool.");
  await playground.ask("Closer to the picture");
  await answered(playground, "Closer.");
  const [first] = sent(claude, 0);
  expect(claude.received[4].body.messages).toHaveLength(1);
  // The one of the person, and the last look.
  expect(sent(claude, 4).map(({ data }) => data === first.data)).toEqual([true, false]);
  await page.getByRole("button", { name: "Conversation", exact: true }).click();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download the conversation" }).click()]);
  const { turns } = JSON.parse(await (await import("node:fs/promises")).readFile(await file.path(), "utf8"));
  expect(turns[0].pictures[0].data).toBe(first.data);
});

test("a refused message keeps its picture for the next try, and one that nobody sent goes back into the field", async ({ playground, page, claude }) => {
  claude.willAnswer({ status: 529, type: "overloaded_error", message: "Overloaded" }, say("A stool."));
  await add(page, png());
  await playground.ask("Like this one");
  // The person closes the window that asks for a key.
  await playground.connect.getByRole("button", { name: "Close" }).click();
  await expect(playground.message).toHaveValue("Like this one");
  await expect(ready(page)).toHaveCount(1);
  await playground.message.press("Enter");
  await playground.giveKey();
  await page.getByRole("button", { name: "Try again" }).click();
  await answered(playground, "A stool.");
  expect(sent(claude, 1)).toEqual(sent(claude, 0));
  expect(sent(claude, 1)).toHaveLength(1);
});

test("an answer that changed the scene and then failed can be tried again, under the picture of the scene", async ({ playground, page, claude }) => {
  claude.willAnswer(write(STOOL), { status: 529, type: "overloaded_error", message: "Overloaded" }, say("Done after all."));
  await playground.ask("A stool");
  await playground.giveKey();
  await expect(playground.conversation.getByRole("alert")).toContainText("Claude is overloaded");
  await expect(playground.conversation.getByRole("img", { name: "The scene after this answer" })).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await answered(playground, "Done after all.");
});

test("a picture of the scene that cannot be made takes nothing from the answer", async ({ playground, page, claude }) => {
  claude.willAnswer(write(STOOL), say("A stool."), say("Oak."), write(`${STOOL}bar = box(5, 5, 5)\n`), say("With a bar."));
  await page.evaluate(() => {
    const convert = OffscreenCanvas.prototype.convertToBlob;
    // As a browser without memory for the canvas does.
    OffscreenCanvas.prototype.convertToBlob = () => Promise.reject(new DOMException("No memory", "EncodingError"));
    Object.assign(window, { hasMemory: () => (OffscreenCanvas.prototype.convertToBlob = convert) });
  });
  await playground.ask("A stool");
  await playground.giveKey();
  await answered(playground, "A stool.");
  await expect(playground.conversation.getByRole("img")).toHaveCount(0);
  await expect(playground.conversation.getByRole("alert")).toHaveCount(0);
  await playground.ask("Which wood?");
  await answered(playground, "Oak.");

  // The graphics card goes away in the middle of the next one, which is then black.
  await page.evaluate(() => {
    (window as unknown as { hasMemory: () => void }).hasMemory();
    const read = WebGL2RenderingContext.prototype.readPixels;
    WebGL2RenderingContext.prototype.readPixels = function (...pixels: unknown[]) {
      // Until an answer ends, the page takes no other picture by itself.
      if (document.querySelector('button[aria-label="Stop"]')) {
        this.getExtension("WEBGL_lose_context")?.loseContext();
        document.documentElement.dataset.card = "lost";
      }
      return Reflect.apply(read, this, pixels);
    };
  });
  await playground.ask("Add a bar");
  await answered(playground, "With a bar.");
  await expect(page.locator("html")).toHaveAttribute("data-card", "lost");
  await expect(playground.conversation.getByRole("img")).toHaveCount(0);
  await expect(playground.conversation.getByRole("alert")).toHaveCount(0);
});

test("a stop in the middle keeps the picture for the next message, and after a reload the page says that it is gone", async ({ playground, page, claude }) => {
  claude.willAnswer({ ...write(`${STOOL}bar = box(5, 5, 5)\n`), holdAfter: "leg = cyl" }, say("Oak."));
  await add(page, png());
  await playground.ask("Like this one");
  await playground.giveKey("sk-ant-test", { keep: true });
  await claude.held;
  await playground.stop.click();
  await expect(playground.notices).toContainText("You stopped the answer");
  claude.hangUp();
  await playground.ask("Which wood?");
  await answered(playground, "Oak.");
  expect(sent(claude, 1)).toHaveLength(1);

  await page.getByRole("button", { name: "Conversation", exact: true }).click();
  await page.getByRole("checkbox", { name: "Remember in this browser" }).check();
  await page.getByRole("button", { name: "Close" }).click();
  await page.reload();
  await expect(playground.conversation).toContainText("1 picture, not kept");
  claude.willAnswer(say("Yes."));
  await playground.ask("Go on");
  await answered(playground, "Yes.");
  expect(sent(claude, 0)).toHaveLength(0);
  expect(words(claude, 0)).toContain("no longer have one of the pictures");
});

test("another account gets the picture with the earlier messages, as the box says, and nothing of them without the tick", async ({ playground, page, claude }) => {
  claude.willAnswer(say("A stool."), say("Yes."), say("Sure."));
  await add(page, png());
  await playground.ask("Like this one");
  await playground.giveKey();
  await answered(playground, "A stool.");
  const change = async (takesAlong: boolean) => {
    await page.getByRole("button", { name: "Connection", exact: true }).click();
    await playground.connect.getByRole("button", { name: "Anthropic API key" }).click();
    const box = playground.connect.getByRole("checkbox", { name: "Also send the earlier messages and your picture to Anthropic" });
    await expect(box).toBeChecked();
    if (!takesAlong) await box.uncheck();
    await playground.connect.getByLabel("Anthropic API key", { exact: true }).fill(`sk-ant-${takesAlong}`);
    await page.getByRole("button", { name: "Use key" }).click();
  };
  await change(true);
  await playground.ask("Go on");
  await answered(playground, "Yes.");
  expect(sent(claude, 1)).toHaveLength(1);
  await change(false);
  await playground.ask("Go on again");
  await answered(playground, "Sure.");
  expect(sent(claude, 2)).toHaveLength(0);
});

test("the conversation ends at the picture of the scene, also when it is longer than its place", async ({ playground, page, claude }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  claude.willAnswer({ blocks: [{ thinking: "A seat and a leg." }, ...write(STOOL).blocks] }, look("iso"), say("A stool with one leg, as wide as the one in your pictures and as high as a chair."));
  await add(page, png("1.png"), png("2.png"), png("3.png"));
  await playground.ask("Like these");
  await playground.giveKey();
  await answered(playground, "A stool with one leg, as wide as the one in your pictures and as high as a chair.");
  await expect(playground.conversation.getByRole("img", { name: "The scene after this answer" })).toBeInViewport({ ratio: 0.9 });
});

test("the last look at the finished scene is not shown twice, and a picture opens large, is saved and is copied", async ({ playground, page, claude, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  claude.willAnswer(write(STOOL), look("iso"), say("A stool."));
  await playground.ask("A stool");
  await playground.giveKey();
  await answered(playground, "A stool.");
  await expect(playground.conversation.getByRole("img")).toHaveCount(1);
  await playground.conversation.getByRole("button", { name: "The scene after this answer, open it large" }).click();
  const large = page.getByRole("dialog", { name: "The scene after this answer" });
  await large.getByRole("button", { name: "Copy the picture" }).click();
  await expect(large.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(async () => (await navigator.clipboard.read())[0].types)).toEqual(["image/png"]);
  const [file] = await Promise.all([page.waitForEvent("download"), large.getByRole("link", { name: "Download the picture" }).click()]);
  expect(file.suggestedFilename()).toMatch(/^alchemesh-picture\.(webp|jpe?g|png)$/);
  await page.keyboard.press("Escape");
  await expect(large).toBeHidden();
});

for (const [name, options] of [["1280", { viewport: { width: 1280, height: 800 } }], ["390", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]] as const)
  test.describe(`at ${name}`, () => {
    test.use(options);
    test("ten pictures at once leave eight in one row, the page says so, and the buttons stay in sight", async ({ page, claude }) => {
      const playground = new Playground(page);
      await (name === "390" ? playground.openChat() : playground.open());
      claude.willAnswer(say("Hello."));
      await playground.ask("Hi");
      await playground.giveKey();
      await answered(playground, "Hello.");
      await add(page, png("1.png"));
      await expect(ready(page)).toHaveCount(1);
      const { height } = (await page.locator(".composer").boundingBox())!;
      await add(page, ...Array.from({ length: 9 }, (_, i) => png(`${i + 2}.png`)));
      await expect(ready(page)).toHaveCount(8);
      await expect(problem(page)).toContainText("A message takes 8 pictures. 2 are not here.");
      const [send, field] = [(await playground.send.boundingBox())!, (await page.locator(".composer").boundingBox())!];
      expect(send.x + send.width).toBeLessThanOrEqual(options.viewport.width);
      expect(send.y + send.height).toBeLessThanOrEqual(options.viewport.height);
      expect(field.x + field.width).toBeLessThanOrEqual(options.viewport.width);
      // One line of words, and no second row of pictures.
      expect(field.height - height).toBeLessThan(50);

      const last = page.getByRole("button", { name: "Take out picture 8" });
      const size = (await last.boundingBox())!;
      const least = name === "390" ? 40 : 24;
      expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(least);
      if (name === "390") await last.tap();
      else await last.press("Enter");
      await expect(ready(page)).toHaveCount(7);
      await expect(playground.message).toBeFocused();
    });
  });

test.describe("with the free messages", () => {
  let people = 0;
  test.use({ baseURL: `http://localhost:${TRIAL_PORT}`, extraHTTPHeaders: async ({}, use, info) => use({ "x-real-ip": `198.52.${info.workerIndex % 256}.${++people % 256}` }) });
  test("the free messages end after the scene changed: the page offers a connection, and the message goes out with the key", async ({ playground, page, claude }) => {
    let asked = 0;
    await page.route("**/api/trial/v1/messages*", (route) =>
      ++asked === 1 ? route.continue() : route.fulfill({ status: 429, headers: { "x-should-retry": "false" }, json: { type: "error", error: { type: "trial_day_used_up", message: "The free messages for everyone are used up for today." } } }),
    );
    claude.willAnswer(say("Yours now."));
    await playground.ask("A stool");
    await expect(playground.conversation.getByRole("alert")).toContainText("The free messages for everyone are used up for today");
    await expect(playground.conversation.getByRole("img", { name: "The scene after this answer" })).toBeVisible();
    await expect(playground.conversation.getByRole("link", { name: "Continue with OpenRouter" })).toBeVisible();
    await playground.giveKey();
    await answered(playground, "Yours now.");
    expect(words(claude, 0)).toContain("A stool");
  });

  test("three pictures go out inside the limits, and a fourth stays out", async ({ playground, page }) => {
    const noisy = Buffer.from(await page.evaluate(async () => {
      const canvas = new OffscreenCanvas(2400, 1800);
      const paper = canvas.getContext("2d")!;
      for (let i = 0; i < 9000; i++) (paper.fillStyle = `hsl(${(i * 47) % 360} 80% ${20 + (i % 60)}%)`), paper.fillRect((i * 97) % 2400, (i * 61) % 1800, 40, 30);
      return [...new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())];
    }));
    await add(page, ...["1", "2", "3", "4"].map((name) => png(`${name}.png`, noisy)));
    await expect(ready(page)).toHaveCount(3);
    await expect(problem(page)).toContainText("A message takes 3 pictures. 1 is not here.");
    const asked = page.waitForRequest((request) => request.method() === "POST" && (request.postData() ?? "").includes('"image"'));
    await playground.ask("A stool");
    const body = (await asked).postData()!;
    await expect(playground.conversation).toContainText("A stool from anthropic/claude-haiku-5.5.");
    const pictures = (JSON.parse(body) as { messages: { content: Partial<Source>[] }[] }).messages.flatMap(({ content }) => content.flatMap(({ source }) => source?.data ?? []));
    expect(pictures).toHaveLength(3);
    expect(pictures.join("").length).toBeLessThanOrEqual(60_012);
  });
});
