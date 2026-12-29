import { readFile } from "node:fs/promises";
import { drop, emptyIn, hold, LOGO } from "./dropping.ts";
import { ENDLESS, expect, Playground, test } from "./playground.ts";

const LAUNCH = new URL("../../../../assets/launch/", import.meta.url);
const MARK = LOGO.replace("M30 20V40H70V20Z", "");
const STOOL = "stool = cyl(150, 20)\n";

test("a model lands beside the scene, in a place of its own", async ({ playground, page }) => {
  await playground.replaceScript(STOOL);
  await expect(playground.partNames).toHaveText(["stool"]);
  const letGo = await hold(page, { name: "steel flange.glb", body: await readFile(new URL("01_steel_flange.glb", LAUNCH)) });
  await expect(page.getByText("Drop to add")).toBeVisible();
  await letGo();
  await expect(page.getByText("Drop to add")).toBeHidden();
  await expect(playground.partNames).toHaveText(["steel_flange", "stool"]);
  await expect(playground.script).toContainText('steel_flange = load("steel flange.glb")');
  await expect(playground.properties).toContainText("steel_flange");
});

test("two drawings become parts, one after the other, and each is one step to undo", async ({ playground, page }) => {
  await playground.replaceScript(STOOL);
  await expect(playground.partNames).toHaveText(["stool"]);
  await drop(page, { name: "logo.svg", body: LOGO }, { name: "mark.svg", body: MARK });
  await expect(playground.partNames).toHaveText(["logo", "mark", "stool"]);
  await expect(playground.scriptError).toBeHidden();
  await playground.middle().then(({ x, y }) => page.mouse.move(x, y));
  await page.keyboard.press("ControlOrMeta+Z");
  await expect(playground.partNames).toHaveText(["logo", "stool"]);
  await page.keyboard.press("ControlOrMeta+Z");
  await expect(playground.partNames).toHaveText(["stool"]);
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await expect(playground.partNames).toHaveText(["logo", "stool"]);
});

test("a drawing in an empty project has its own size, or one that a person can see", async ({ playground, page }) => {
  const card = LOGO.replace("<svg ", '<svg width="100mm" height="100mm" ');
  for (const [unit, own, given] of [["mm", "80 × 40 × 1 mm", "400 × 200 × 5 mm"], ["m", "0.08 × 0.04 × 0.001 m", "0.4 × 0.2 × 0.005 m"]]) {
    for (const [body, size] of [[card, own], [LOGO, given]]) {
      await emptyIn(playground, unit);
      await drop(page, { name: "logo.svg", body });
      await expect(playground.partNames).toHaveText([/^logo/]);
      await expect(playground.properties).toContainText(size);
    }
  }
});

test("beside a small part, a drawing that says its size keeps it, and one that says none gets smaller", async ({ playground, page }) => {
  await playground.replaceScript('units("mm")\nblock = box(6, 4, 2)\n');
  await expect(playground.partNames).toHaveText(["block"]);
  const drawing = (size: string) => `<svg xmlns="http://www.w3.org/2000/svg" ${size} viewBox="0 0 20 10"><rect width="20" height="10"/></svg>`;
  for (const [name, size, shown] of [["plate", 'width="20mm"', "20 × 10 × 1 mm"], ["plain", "", "2 × 1 × 0.1 mm"]]) {
    await playground.replaceScript('units("mm")\nblock = box(6, 4, 2)\n');
    await expect(playground.partNames).toHaveText(["block"]);
    await drop(page, { name: `${name}.svg`, body: drawing(size) });
    await expect(playground.partNames).toHaveText(["block", name]);
    await expect(playground.properties).toContainText(shown);
  }
});

test("two different files with one name, right after each other, both stay", async ({ playground, page }) => {
  await playground.replaceScript(STOOL);
  await expect(playground.partNames).toHaveText(["stool"]);
  await drop(page, { name: "logo.svg", body: LOGO });
  await drop(page, { name: "logo.svg", body: MARK });
  await expect(playground.partNames).toHaveCount(3);
  await expect(playground.scriptError).toBeHidden();
  await expect(playground.script).toContainText('load("logo.svg")');
  await expect(playground.script).toContainText('load("logo-2.svg")');
});

test("a file over the script goes in the scene, and not in the middle of a line", async ({ playground, page }) => {
  await playground.replaceScript(STOOL);
  await expect(playground.partNames).toHaveText(["stool"]);
  await playground.script.click();
  await drop(page, { name: "mark.svg", body: MARK });
  await expect(playground.partNames).toHaveText(["mark", "stool"]);
  await expect(playground.script).not.toContainText("svg xmlns");
});

const piece = (i: number) => ({ name: `piece ${String(i).padStart(2, "0")}.svg`, body: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M0 0H${10 + i}V50H0Z"/></svg>` });
const pieces = (count: number) => Array.from({ length: count }, (_, i) => piece(i + 1));

test("a glTF comes with the file beside it, and alone it says what it needs", async ({ playground, page }) => {
  await playground.replaceScript(STOOL);
  await expect(playground.partNames).toHaveText(["stool"]);
  const numbers = Buffer.concat([Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]).buffer), Buffer.from(new Uint16Array([0, 2, 1, 0, 1, 3, 1, 2, 3, 0, 3, 2]).buffer)]);
  const gltf = {
    name: "chair.gltf",
    body: JSON.stringify({
      asset: { version: "2.0" }, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
      buffers: [{ uri: "chair.bin", byteLength: 72 }], bufferViews: [{ buffer: 0, byteLength: 48 }, { buffer: 0, byteOffset: 48, byteLength: 24 }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 4, type: "VEC3", min: [0, 0, 0], max: [1, 1, 1] }, { bufferView: 1, componentType: 5123, count: 12, type: "SCALAR" }],
    }),
  };
  await drop(page, gltf);
  await expect(playground.conversation.getByRole("alert")).toHaveText(["chair.gltf: it needs chair.bin. Drop them together."]);
  await expect(playground.script).toHaveText(STOOL.trim());
  await drop(page, gltf, { name: "chair.bin", body: numbers });
  await expect(playground.partNames).toHaveText(["chair", "stool"]);
  await expect(playground.scriptError).toBeHidden();
  await expect(playground.conversation.getByRole("alert")).toHaveCount(1);
});

test("whoever opens a link gives the files that they have, also when the page had to change a name", async ({ playground, page, browser }) => {
  await playground.replaceScript(STOOL);
  await expect(playground.partNames).toHaveText(["stool"]);
  const files = [{ name: "Ana's logo.svg", body: LOGO }, { name: "logo.svg", body: LOGO }, { name: "logo.svg", body: MARK }];
  for (const file of files) await drop(page, file);
  await expect(playground.partNames).toHaveCount(4);
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page).toHaveURL(/#s=/);
  const context = await browser.newContext();
  const theirs = await context.newPage();
  const friend = new Playground(theirs);
  await friend.appear(page.url());
  await expect(friend.scriptError).toBeVisible();
  const before = await friend.script.textContent();
  for (const file of files) await drop(theirs, file);
  await expect(friend.partNames).toHaveCount(4);
  await expect(friend.scriptError).toBeHidden();
  expect(await friend.script.textContent()).toBe(before);
  await context.close();
});

test("a file that arrives while a part is in the hand lands, and the hand keeps the part", async ({ playground, page }) => {
  await playground.replaceScript(STOOL);
  await expect(playground.partNames).toHaveText(["stool"]);
  await playground.parts.getByRole("button", { name: "stool", exact: true }).click();
  // A large file takes its time.
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      await new Promise((done) => setTimeout(done, 1500));
      return read.call(this);
    };
  });
  await drop(page, { name: "logo.svg", body: LOGO });
  const { x, y } = await playground.middle();
  await page.mouse.move(x, y);
  await page.keyboard.press("g");
  await page.mouse.move(x + 60, y + 10, { steps: 5 });
  await expect(playground.partNames).toHaveText(["logo", "stool"]);
  await page.mouse.move(x + 90, y + 10, { steps: 5 });
  await page.keyboard.press("Enter");
  await expect(playground.script).toContainText(/stool = cyl\(150, 20\) \| move\(/);
  await expect(playground.script).toContainText('load("logo.svg")');
  await expect(playground.conversation.getByRole("alert")).toHaveCount(0);
  await expect(playground.scriptError).toBeHidden();
});

test("an OBJ that lies on its back stands up with one key, and that is one step to undo", async ({ playground, page }) => {
  await playground.replaceScript(STOOL);
  await expect(playground.partNames).toHaveText(["stool"]);
  await drop(page, { name: "post.obj", body: "v 0 0 0\nv 20 0 0\nv 0 60 0\nv 0 0 20\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 1 4 3\n" });
  const size = playground.properties.locator("dl div", { hasText: "Size" });
  await expect(size).toContainText("20 × 60 × 20");
  const before = await playground.script.textContent();
  const up = playground.properties.getByRole("checkbox", { name: "Y up" });
  await expect(up).not.toBeChecked();
  await up.press("Space");
  await expect(size).toContainText("20 × 20 × 60");
  await expect(up).toBeChecked();
  await expect(playground.script).toContainText('load("post.obj", yup=true)');
  await playground.middle().then(({ x, y }) => page.mouse.move(x, y));
  await page.keyboard.press("ControlOrMeta+Z");
  await expect(size).toContainText("20 × 60 × 20");
  await expect(up).not.toBeChecked();
  expect(await playground.script.textContent()).toBe(before);
  await expect(playground.partNames).toHaveText(["post", "stool"]);
});

test("an OBJ of Blender comes in standing, and the page says how to lay it down", async ({ playground, page }) => {
  await playground.replaceScript(STOOL);
  await expect(playground.partNames).toHaveText(["stool"]);
  await drop(page, { name: "post.obj", body: "# Blender 5.2.1 LTS\n# www.blender.org\nv 0 0 0\nv 20 0 0\nv 0 60 0\nv 0 0 20\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 1 4 3\n" });
  const size = playground.properties.locator("dl div", { hasText: "Size" });
  await expect(size).toContainText("20 × 20 × 60");
  await expect(playground.script).toContainText('load("post.obj", yup=true)');
  await expect(playground.notices).toHaveText([/^post\.obj came in with Y up.*turn off "Y up"/]);
  await expect(playground.conversation.getByRole("alert")).toHaveCount(0);
  await playground.properties.getByRole("checkbox", { name: "Y up" }).press("Space");
  await expect(size).toContainText("20 × 60 × 20");
  await expect(playground.script).toContainText('load("post.obj", yup=false)');
  // The person chose, so nothing asks again.
  await expect(page.locator(".message.warning")).toHaveCount(0);
});

test("a badge of two colors comes in as it looks, and a saved script keeps the part it had", async ({ playground, page }) => {
  const badge = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#203040"/><circle cx="50" cy="50" r="30" fill="#ff8800"/></svg>';
  await emptyIn(playground, "mm");
  await drop(page, { name: "badge.svg", body: badge });
  await expect(playground.partNames).toHaveText(["badge"]);
  await expect(playground.script).toContainText('load("badge.svg", colors=true)');
  await expect(page.locator(".message.warning")).toHaveCount(0);
  const volume = playground.properties.locator("dl div", { hasText: "Volume" });
  const whole = await volume.textContent();
  // The same file in a script from before this option.
  await playground.replaceScript('units("mm")\nbadge = load("badge.svg") | scale(5)\n');
  await expect(playground.scriptError).toBeHidden();
  await expect(page.locator(".message.warning")).toContainText("colors=true");
  await playground.parts.getByRole("button", { name: "badge", exact: true }).click();
  await expect(volume).not.toHaveText(whole!);
});

test("a saved script with an OBJ of Blender keeps its result, and the page says what the file does not", async ({ playground, page }) => {
  await playground.replaceScript(`${STOOL}post = load("post.obj") | rotate(90, 0, 0)\n`);
  await expect(playground.scriptError).toContainText("This page does not have post.obj.");
  await drop(page, { name: "post.obj", body: "# Blender 5.2.1 LTS\nv 0 0 0\nv 20 0 0\nv 0 60 0\nv 0 0 20\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 1 4 3\n" });
  await playground.parts.getByRole("button", { name: "post", exact: true }).click();
  await expect(playground.properties.locator("dl div", { hasText: "Size" })).toContainText("20 × 20 × 60");
  await expect(playground.script).toContainText('load("post.obj") | rotate(90, 0, 0)');
  await expect(page.locator(".message.warning")).toContainText("yup=true");
});

test("everything that the engine warns about is told, with the script and without it", async ({ playground, page }) => {
  await playground.replaceScript(`units("mm")\nstool = box(20, 20, 20) | bevel(all, 15)\nsign = load("sign.svg")\nmark = load("mark.svg")\n`);
  await drop(page, { name: "sign.svg", body: LOGO.replace("</svg>", "<text>Hello</text></svg>") }, { name: "mark.svg", body: MARK.replace("</svg>", '<image href="a.png"/></svg>') });
  await expect(playground.partNames).toHaveText(["mark", "sign", "stool"]);
  const said = page.locator(".message.warning").getByRole("listitem");
  await expect(said).toHaveCount(3);
  for (const words of ["clamped", "texts", "images"]) await expect(said.filter({ hasText: words })).toBeInViewport();
  await page.keyboard.press("ControlOrMeta+b");
  const pill = page.getByRole("status", { name: "About the scene" });
  await expect(pill).toContainText("Left out of the SVG: texts");
  await expect(pill).toContainText("Left out of the SVG: images");
  await pill.getByRole("button", { name: "Close" }).click();
  await expect(pill).toBeHidden();
});

test("a file lands beside a hidden part too, and not in it", async ({ playground, page }) => {
  await playground.replaceScript(`${STOOL}chair = box(100, 100, 100, at=(400, 0, 0))\n`);
  await expect(playground.partNames).toHaveText(["chair", "stool"]);
  await playground.parts.getByRole("button", { name: "chair", exact: true }).click();
  await playground.middle().then(({ x, y }) => page.mouse.move(x, y));
  await page.keyboard.press("h");
  await drop(page, { name: "logo.svg", body: LOGO });
  await expect(playground.partNames).toHaveText(["chair", "logo", "stool"]);
  const [, along] = /logo = load.*?move\((-?[\d.]+)/.exec((await playground.script.textContent())!)!;
  expect(Number(along)).toBeGreaterThan(420);
});

test("the 33rd drawing lands beside the first and comes back with Redo", async ({ playground, page }) => {
  await playground.replaceScript(STOOL);
  await expect(playground.partNames).toHaveText(["stool"]);
  const drawings = pieces(33);
  await drop(page, ...drawings);
  const kit = drawings.map(({ name }) => name.replace(" ", "_").replace(".svg", ""));
  await expect(playground.partNames).toHaveText([...kit, "stool"]);
  await expect(playground.conversation.getByRole("alert")).toHaveCount(0);
  await expect(playground.scriptError).toBeHidden();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(playground.partNames).toHaveText([...kit.slice(0, -1), "stool"]);
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(playground.partNames).toHaveText([...kit, "stool"]);
  await expect(playground.scriptError).toBeHidden();
});

test("a file that the engine does not take changes nothing, and the page says why", async ({ playground, page }) => {
  // It reads the file, and has no room for it when the scene asks.
  await page.route("**/*.js", async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    const refusal = 'if(arguments[0]==="heavy.svg"&&(self.asked=(self.asked??0)+1)>1)throw new Error("there is no memory left for this file.");';
    await route.fulfill({ response, body: body.replace(/\binsertAsset\((\w+),(\w+)\)\{/, (start) => start + refusal) });
  });
  await page.reload();
  await playground.replaceScript(STOOL);
  await expect(playground.partNames).toHaveText(["stool"]);
  const before = await playground.script.innerText();
  await drop(page, { name: "heavy.svg", body: LOGO }, { name: "mark.svg", body: MARK });
  await expect(playground.conversation.getByRole("alert")).toHaveText(["heavy.svg: there is no memory left for this file."]);
  await expect(playground.partNames).toHaveText(["mark", "stool"]);
  await expect(playground.scriptError).toBeHidden();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => playground.script.innerText()).toBe(before);
  // The page does not think that it has the file.
  await playground.replaceScript('sign = load("heavy.svg")\n');
  await expect(playground.scriptError).toContainText("This page does not have heavy.svg.");
});

test("an existing script gets all 33 drawings back even after the engine stops", async ({ playground, page }) => {
  const drawings = pieces(33);
  const script = drawings.map(({ name }, i) => `p${i + 1} = load("${name}")`).join("\n");
  await playground.replaceScript(script);
  await expect(playground.scriptError).toContainText("This page does not have piece 01.svg.");
  await drop(page, ...drawings);
  const names = drawings.map((_, i) => `p${i + 1}`);
  await expect(playground.partNames).toHaveText(names);
  await expect(playground.conversation.getByRole("alert")).toHaveCount(0);
  await expect(playground.scriptError).toBeHidden();

  await playground.replaceScript(`${script}\n${ENDLESS}`);
  await playground.stopCalculating.click();
  // A new name distinguishes this run from the scene still on screen.
  await playground.replaceScript(script.replace("p1 =", "restored ="));
  await expect(playground.partNames).toHaveText([...names.slice(1), "restored"]);
  await expect(playground.scriptError).toBeHidden();
});

test("a dropped part is there after a reload, with its file", async ({ playground, page }) => {
  await playground.replaceScript(STOOL);
  await expect(playground.partNames).toHaveText(["stool"]);
  await drop(page, { name: "logo.svg", body: LOGO });
  await expect(playground.partNames).toHaveText(["logo", "stool"]);
  await page.reload();
  await expect(playground.partNames).toHaveText(["logo", "stool"]);
  await expect(playground.scriptError).toBeHidden();
});

test("what no script can use says why, and changes nothing", async ({ playground, page }) => {
  await playground.replaceScript(STOOL);
  await expect(playground.partNames).toHaveText(["stool"]);
  await drop(page, { name: "notes.txt", body: "hello" }, { name: "broken.glb", body: "hello" }, { name: "people.csv", body: Buffer.from([0x89, 0x50, 0, 0xff]) }, { name: "none.csv", body: "" }, { name: "open.csv", body: '"Rio,7\n' });
  const alerts = playground.conversation.getByRole("alert");
  await expect(alerts).toHaveCount(5);
  await expect(alerts.nth(0)).toContainText("notes.txt: drop a model");
  await expect(alerts.nth(1)).toContainText("broken.glb: ");
  await expect(alerts.nth(2)).toContainText("people.csv: it is not text in UTF-8");
  await expect(alerts.nth(3)).toContainText("none.csv: it has no rows");
  await expect(alerts.nth(4)).toContainText("open.csv: a quote opens in row 1 and never closes");
  await expect(playground.script).toHaveText(STOOL.trim());
});

test("a table of a spreadsheet in Portuguese gives its numbers to the script", async ({ playground, page }) => {
  await playground.replaceScript(STOOL);
  await expect(playground.partNames).toHaveText(["stool"]);
  await drop(page, { name: "vendas.csv", body: '\uFEFFloja;valor\r\n"Rio; centro";23,5\r\n' });
  await expect(playground.script).toContainText('vendas = load_csv("vendas.csv", header=true, sep=";")');
  await playground.replaceScript('vendas = load_csv("vendas.csv", header=true, sep=";")\nbar = box(1, 1, vendas[0][1])\n');
  // A text is no side of a box, and the script would stop.
  await expect(playground.partNames).toHaveText(["bar"]);
  await expect(playground.scriptError).toBeHidden();
});

const POST = "v 0 0 0\nv 20 0 0\nv 0 60 0\nv 0 0 20\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 1 4 3\n";

test("a broken glTF is refused by its name, and what comes with it and after it lands", async ({ playground, page }) => {
  await playground.replaceScript(STOOL);
  await expect(playground.partNames).toHaveText(["stool"]);
  const alerts = playground.conversation.getByRole("alert");
  await drop(page, { name: "bad.gltf", body: '{"buffers":[null]}' });
  await expect(alerts).toHaveText([/^bad\.gltf: /]);
  await drop(page, { name: "post.obj", body: POST });
  await expect(playground.partNames).toHaveText(["post", "stool"]);
  await drop(page, { name: "worse.gltf", body: '{"buffers":[{"uri":5}]}' }, { name: "mark.svg", body: MARK });
  await expect(playground.partNames).toHaveText(["mark", "post", "stool"]);
  await expect(alerts).toHaveText([/^bad\.gltf: /, /^worse\.gltf: /]);
  await expect(playground.scriptError).toBeHidden();
});

test("wrong bytes with the right name leave the place free for the right file", async ({ playground, page }) => {
  await playground.replaceScript(`${STOOL}post = load("post.obj")\n`);
  await expect(playground.scriptError).toContainText("This page does not have post.obj.");
  await drop(page, { name: "post.obj", body: "nope" });
  await expect(playground.conversation.getByRole("alert")).toHaveText([/^post\.obj: .*no valid faces/]);
  await expect(playground.scriptError).toContainText("This page does not have post.obj.");
  await drop(page, { name: "post.obj", body: POST });
  await expect(playground.partNames).toHaveText(["post", "stool"]);
  await expect(playground.scriptError).toBeHidden();
  await expect(playground.script).toHaveText(`${STOOL}post = load("post.obj")\n`.replaceAll("\n", ""));
});

test("a link has only the script: whoever sends it reads so, and whoever opens it is asked for the file", async ({ playground, page, browser }) => {
  await playground.replaceScript("");
  await drop(page, { name: "logo.svg", body: LOGO });
  await expect(playground.partNames).toHaveText(["logo"]);
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(playground.notices).toContainText("Who opens the link does not get logo.svg.");
  await expect(page).toHaveURL(/#s=/);
  // Once is enough.
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(playground.notices).toHaveCount(1);
  await expect(playground.conversation.getByRole("alert")).toHaveCount(0);

  const context = await browser.newContext();
  const theirs = await context.newPage();
  const friend = new Playground(theirs);
  await friend.appear(page.url());
  await expect(friend.scriptError).toContainText("This page does not have logo.svg. Drop it, or choose it here.");
  const before = await friend.script.textContent();
  await drop(theirs, { name: "logo.svg", body: LOGO });
  await expect(friend.partNames).toHaveText(["logo"]);
  await expect(friend.scriptError).toBeHidden();
  expect(await friend.script.textContent()).toBe(before);
  await context.close();
});

test("files that are still being read when the person opens another project go nowhere", async ({ playground, page, context }) => {
  await context.addInitScript(() => {
    const read = File.prototype.arrayBuffer;
    const hold = new Promise<void>((resolve) => Object.assign(window, { letRead: resolve }));
    File.prototype.arrayBuffer = async function () {
      Object.assign(window, { isReading: true });
      await hold;
      return read.call(this);
    };
  });
  await page.clock.install();
  await page.reload();
  await playground.parts.first().waitFor();
  await playground.replaceScript(STOOL);
  await page.clock.runFor(1000);
  await expect(playground.partNames).toHaveText(["stool"]);
  const saved = () =>
    page.evaluate(
      () =>
        new Promise<{ name: string; script: string }[]>((resolve) => {
          const opening = indexedDB.open("alchemesh");
          opening.onsuccess = () => {
            const all = opening.result.transaction("projects").objectStore("projects").getAll();
            all.onsuccess = () => (opening.result.close(), resolve(all.result.map(({ name, script }) => ({ name, script }))));
          };
        }),
    );
  await expect.poll(async () => (await saved()).map(({ script }) => script)).toEqual([STOOL]);

  await drop(page, { name: "logo.svg", body: LOGO }, { name: "mark.svg", body: MARK }, { name: "last.svg", body: LOGO });
  await page.waitForFunction(() => "isReading" in window);
  await page.getByRole("button", { name: "Search actions" }).click();
  await page.keyboard.type("New project");
  await page.keyboard.press("Enter");
  await page.clock.runFor(1000);
  await expect(playground.parts).toHaveCount(0);
  await page.evaluate(() => (window as never as { letRead: () => void }).letRead());
  // An engine that is gone would be given up after 20 seconds, and the next file would get a new one.
  for (let i = 0; i < 5; i++) {
    await page.clock.runFor(21_000);
    await page.waitForTimeout(700);
  }
  await expect(playground.script).toHaveText("");
  expect((await saved()).map(({ script }) => script)).toEqual([STOOL]);
  await expect(page.getByRole("button", { name: /^Undo/ })).toHaveAttribute("aria-disabled", "true");

  // This project has a file with the same name, and not the one of before.
  await playground.replaceScript('sign = load("logo.svg")\n');
  await page.clock.runFor(3000);
  await expect(playground.scriptError).toContainText("This page does not have logo.svg.");
  await expect.poll(async () => (await saved()).length).toBe(2);
  await page.reload();
  // The page gives the disk 1.5 seconds of its clock. A clock that jumps before the disk answers takes them away.
  await expect(playground.script).toHaveText('sign = load("logo.svg")');
  await page.clock.runFor(3000);
  await expect(playground.script).toHaveText('sign = load("logo.svg")');
  expect((await saved()).map(({ script }) => script).toSorted()).toEqual(['sign = load("logo.svg")\n', STOOL]);
});

const MONTHS = "month,value\nJan,23\nFeb,19\nMar,27\n";
const CHART = `rows = load_csv("months.csv", header=true)
bar_1 = box(1, 1, rows[0][1], z0=0)
bar_2 = box(1, 1, rows[1][1], z0=0) | move(2, 0, 0)
bar_3 = box(1, 1, rows[2][1], z0=0) | move(4, 0, 0)
`;
const BARS = ["bar_1", "bar_2", "bar_3"];

test("a script that reads a table asks for it, and has it after a reload", async ({ playground, page }) => {
  await playground.replaceScript(CHART);
  await expect(playground.scriptError).toContainText("This page does not have months.csv. Drop it, or choose it here.");
  await drop(page, { name: "months.csv", body: Buffer.from([0x89, 0x50, 0, 0xff]) });
  await expect(playground.conversation.getByRole("alert")).toContainText("months.csv: it is not text in UTF-8");
  await drop(page, { name: "months.csv", body: MONTHS });
  await expect(playground.partNames).toHaveText(BARS);
  await expect(playground.script).toHaveText(CHART.replaceAll("\n", ""));
  await expect(playground.notices).toHaveCount(0);
  await page.reload();
  await expect(playground.partNames).toHaveText(BARS);
  await expect(playground.scriptError).toBeHidden();
});

test("a table that nobody asked for becomes a line, and the page says so, because the scene shows nothing", async ({ playground, page }) => {
  await playground.replaceScript(STOOL);
  await expect(playground.partNames).toHaveText(["stool"]);
  // The drawing is still selected when a table comes after it.
  await drop(page, { name: "logo.svg", body: LOGO }, { name: "months.csv", body: MONTHS });
  await expect(playground.script).toContainText('months = load_csv("months.csv", header=true)');
  await expect(playground.notices).toHaveText("months.csv is in the script as months, with 3 rows.");
  await expect(playground.partNames).toHaveText(["logo", "stool"]);
  await expect(playground.properties).toContainText("logo");
  await playground.middle().then(({ x, y }) => page.mouse.move(x, y));
  await page.keyboard.press("ControlOrMeta+Z");
  await expect(playground.script).not.toContainText("load_csv");
  await expect(playground.script).toContainText("logo.svg");
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await expect(playground.script).toContainText("load_csv");
  await expect(playground.scriptError).toBeHidden();
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(playground.notices.last()).toContainText("Who opens the link does not get logo.svg, months.csv.");
});
