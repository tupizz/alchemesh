/** Two people, each in a browser of their own, in the same scene. */
import { get } from "node:http";
import type { Browser, BrowserContext, Page, WebSocketRoute } from "@playwright/test";
import { WebSocket } from "ws";
import { Awareness, encodeAwarenessUpdate } from "y-protocols/awareness";
import { applyUpdate, createRelativePositionFromTypeIndex, Doc, encodeStateAsUpdate, encodeStateVector } from "yjs";
import { TRIAL_PORT } from "../../playwright.config.ts";
import { fromHash, type Key, toView } from "../../src/room/key.ts";
import { Closed, DAY, Kind, LIMITS, pack, packKept, unpack, unpackKept } from "../../src/room/protocol.ts";
import { scriptOf } from "../../src/room/script.ts";
import { toLink } from "../../src/studio/share.ts";
import { arm, armWithCrate, FORE_AFTER, FORE_BEFORE, Front, isCrate, isFore, WITH_CRATE } from "./arm.ts";
import { drop, filesOnDisk, LOGO } from "./dropping.ts";
import { Picture } from "./picture.ts";
import { ENDLESS, expect, Playground, test } from "./playground.ts";
import { Posed, scene } from "./posed.ts";
import { CHANNEL, scene as crate, Graph, KEYS, Sheet } from "./sheet.ts";

// Each test opens two or three pages, and a machine without a graphics card can need half a minute for one.
test.describe.configure({ timeout: 180_000 });

const TABLE = 'units("mm")\ntop = box(120, 80, 6, at=(0, 0, 60))\nleg = cyl(5, 57)\n';

const SMALL = { width: 900, height: 500 };

/** Someone in a room, with the wire of their connection in the hands of the test. */
class Guest extends Playground {
  /** Every address that the page asked for, and where it said it came from. */
  readonly addresses: string[] = [];
  readonly #context: BrowserContext;
  #wire: { page: WebSocketRoute; server: WebSocketRoute } | null = null;
  #isCut = false;
  refused: { code: number; reason: string } | null = null;
  /** What the store has, as the server said last. */
  #kept = new Uint8Array();
  #silentMs = 0;
  connections = 0;
  roomsMade = 0;

  static async arrive(browser: Browser, link: string, size?: { width: number; height: number }): Promise<Guest> {
    const guest = await Guest.outside(browser, size);
    await guest.page.goto(link);
    return guest;
  }

  static async outside(browser: Browser, size = { width: 1280, height: 800 }): Promise<Guest> {
    // Each one is another person for the server, which limits how many scenes one may share in an hour.
    const extraHTTPHeaders = { "x-real-ip": crypto.randomUUID() };
    const context = await browser.newContext({ viewport: size, permissions: ["clipboard-read", "clipboard-write"], extraHTTPHeaders });
    const guest = new Guest(await context.newPage(), context);
    await guest.#listen();
    return guest;
  }

  private constructor(page: Page, context: BrowserContext) {
    super(page);
    this.#context = context;
  }

  async #listen(): Promise<void> {
    this.page.on("request", (request) => {
      this.addresses.push(request.url(), request.headers().referer ?? "");
      if (request.method() === "POST" && request.url().endsWith("/api/rooms")) this.roomsMade++;
    });
    await this.page.routeWebSocket(/./, (page) => {
      this.addresses.push(page.url());
      this.connections++;
      const ms = this.#silentMs;
      this.#silentMs = 0;
      if (this.refused) return void page.close(this.refused);
      if (this.#isCut || ms) return void setTimeout(() => page.close({ code: 1001 }), ms);
      const server = page.connectToServer();
      this.#wire = { page, server };
      server.onMessage((message) => {
        const { kind, body } = unpack(message as Buffer);
        if (kind === Kind.Kept) this.#kept = unpackKept(body).state.slice();
        page.send(message);
      });
    });
  }

  /** The network goes away. Nobody says goodbye. */
  async cut(): Promise<void> {
    this.#isCut = true;
    await this.#wire?.server.close({ code: 1001 });
    await this.#wire?.page.close({ code: 1001 });
  }

  /** The next connection says nothing for this long, and then gets lost. */
  loseNext(ms: number): void {
    this.#silentMs = ms;
  }

  /** What this person writes from now on never comes to the store. */
  loseChanges(): void {
    const { page, server } = this.#wire!;
    page.onMessage((message) => typeof message !== "string" && unpack(message).kind === Kind.Change || server.send(message));
  }

  /** The server says that the store refuses. */
  sayNotSaved(): void {
    this.#wire!.page.send(Buffer.from(packKept(false, this.#kept)));
  }

  /** The server wants no more connections for now, from this address or from anybody. */
  async turnAway(reason: string): Promise<void> {
    this.refused = { code: Closed.Busy, reason };
    await this.#wire!.server.close(this.refused);
    await this.#wire!.page.close(this.refused);
  }

  /** The browser says that the network is back, so the page does not wait for its next try. */
  async letIn(): Promise<void> {
    this.refused = null;
    await this.page.evaluate(() => void dispatchEvent(new Event("online")));
  }

  mend(): void {
    this.#isCut = false;
  }

  /** The person looks at another tab, or comes back. */
  look(isAway: boolean): Promise<void> {
    return this.page.evaluate((isAway) => {
      Object.defineProperty(document, "hidden", { configurable: true, value: isAway });
      document.dispatchEvent(new Event("visibilitychange"));
    }, isAway);
  }

  /** The connection looks open, and nothing goes through it any more. */
  mute(): void {
    this.#wire!.page.onMessage(() => {});
    this.#wire!.server.onMessage(() => {});
  }

  /** What this person writes stays on the way until the answer is called. What others write still comes. */
  holdBack(): () => void {
    const { page, server } = this.#wire!;
    const late: (string | Buffer)[] = [];
    page.onMessage((message) => void late.push(message));
    return () => {
      page.onMessage((message) => server.send(message));
      for (const message of late) server.send(message);
    };
  }

  get inviteButton() {
    return this.page.getByRole("button", { name: "Invite" });
  }
  get invitation() {
    return this.page.getByRole("dialog", { name: "Invite" });
  }
  get faces() {
    return this.page.getByRole("list", { name: "People" }).getByRole("button");
  }
  /** The names of the others in the script, at their carets. */
  get carets() {
    return this.page.locator(".caret");
  }
  /** The arrows of the others over the parts. */
  get arrows() {
    return this.page.locator(".others div");
  }
  get undo() {
    return this.page.getByRole("button", { name: "Undo" });
  }

  async invite(): Promise<string> {
    await this.inviteButton.click();
    await expect(this.invitation).toBeVisible();
    return this.page.evaluate(() => navigator.clipboard.readText());
  }

  async copy(which: "edit" | "view"): Promise<string> {
    await this.invitation.getByRole("button", { name: `Copy link, can ${which}` }).click();
    const copied = () => this.page.evaluate(() => navigator.clipboard.readText());
    await expect.poll(copied).toContain(`#${which}=`);
    return copied();
  }

  /** The script as it is, not as the editor draws it. */
  get text(): Promise<string> {
    return this.page.locator(".cm-line").evaluateAll((lines) =>
      lines
        .map((line) => {
          const copy = line.cloneNode(true) as Element;
          for (const caret of copy.querySelectorAll(".caret")) caret.remove();
          return copy.textContent;
        })
        .join("\n"),
    );
  }

  async writeAtEndOf(line: string, text: string): Promise<void> {
    await this.page.locator(".cm-line", { hasText: line }).click();
    await this.page.keyboard.press("End");
    await this.page.keyboard.type(text);
  }

  async leave(): Promise<void> {
    await this.#context.close();
  }
}

/** Ana makes a room with the table, and Bo opens her link. */
async function together(browser: Browser): Promise<{ ana: Guest; bo: Guest; link: string }> {
  const ana = await Guest.arrive(browser, "/");
  await ana.parts.first().waitFor();
  await ana.replaceScript(TABLE);
  await expect(ana.partNames).toHaveText(["leg", "top"]);
  const link = await ana.invite();
  await ana.page.keyboard.press("Escape");
  const bo = await Guest.arrive(browser, link);
  await expect(bo.partNames).toHaveText(["leg", "top"]);
  await expect(ana.faces).toHaveCount(1);
  await expect(bo.faces).toHaveCount(1);
  return { ana, bo, link };
}

/** A guest with the link to edit and a program of their own instead of the page. */
class Stranger {
  readonly doc = new Doc();
  /** Why the server ended the connection. */
  closed: number | null = null;
  readonly #socket: WebSocket;

  constructor(baseURL: string, key: Key, person = 0) {
    if (person) this.doc.clientID = person;
    this.#socket = new WebSocket(`${baseURL.replace("http", "ws")}/api/rooms/live`, { origin: baseURL });
    this.#socket.on("open", () => this.#socket.send(JSON.stringify({ ...key, person: this.doc.clientID, secret: crypto.randomUUID() })));
    this.#socket.on("close", (code) => (this.closed = code));
    this.#socket.on("message", (data: Buffer) => {
      const { kind, body } = unpack(new Uint8Array(data));
      if (kind === Kind.Change) applyUpdate(this.doc, body);
    });
  }

  get text(): string {
    return scriptOf(this.doc).toString();
  }

  /** Comes in, and the others see a face. */
  async appear(name: string): Promise<void> {
    await expect.poll(() => this.text).not.toBe("");
    const presence = new Awareness(this.doc);
    presence.setLocalState({ name, color: 1 });
    this.#socket.send(pack(Kind.Presence, encodeAwarenessUpdate(presence, [this.doc.clientID])));
    presence.destroy();
  }

  /** Whoever wrote these words. */
  async writerOf(words: string): Promise<number> {
    await expect.poll(() => this.text).toContain(words);
    return createRelativePositionFromTypeIndex(scriptOf(this.doc), this.text.indexOf(words)).item!.client;
  }

  /** Sends a change under any number. */
  change(person: number, write: (doc: Doc) => void): void {
    const doc = new Doc();
    applyUpdate(doc, encodeStateAsUpdate(this.doc));
    doc.clientID = person;
    const before = encodeStateVector(doc);
    write(doc);
    const change = encodeStateAsUpdate(doc, before);
    applyUpdate(this.doc, change);
    this.#socket.send(pack(Kind.Change, change));
  }

  leave(): void {
    this.#socket.close();
  }
}

const same = (ana: Guest, bo: Guest) => expect(async () => expect(await bo.text).toBe(await ana.text)).toPass();

test("a friend opens the link, both change the scene, and each sees the other", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana, bo, link } = await together(browser);
  expect(new URL(link).pathname).toBe("/");

  await ana.writeAtEndOf("leg = cyl", " | move(40, 20, 0)");
  await expect(bo.script).toContainText("leg = cyl(5, 57) | move(40, 20, 0)");
  await bo.parts.getByRole("button", { name: "leg", exact: true }).click();
  await expect(bo.properties.getByLabel("move x")).toHaveValue("40");

  // Where the other one writes, what they chose, and where they point.
  await expect(bo.carets).toHaveCount(1);
  // The keys of the view do nothing while the script has the focus.
  await ana.parts.getByRole("button", { name: "top", exact: true }).click();
  await bo.fit("7");
  await ana.fit("7");
  const { x, y } = await bo.middle();
  await bo.page.mouse.move(x, y);
  await bo.page.mouse.move(x + 120, y - 90, { steps: 6 });
  await expect(ana.arrows).toHaveCount(1);
  // The same place in the scene, where the pointer stopped.
  await expect(async () => {
    const arrow = (await ana.arrows.boundingBox())!;
    expect(Math.hypot(arrow.x - x - 120, arrow.y - y + 90)).toBeLessThan(3);
  }).toPass({ timeout: 5000 });
  const name = (await ana.faces.getAttribute("aria-label"))?.replace("Follow ", "");
  await expect(ana.arrows).toHaveText(name!);

  await bo.leave();
  await expect(ana.faces).toHaveCount(0);
  await expect(ana.arrows).toHaveCount(0);
  await ana.leave();
});

/** Someone alone with one box, in a page that is small enough to draw twice on a slow machine. */
async function alone(browser: Browser): Promise<Guest> {
  const ana = await Guest.arrive(browser, await toLink("a = box(1, 1, 1)\n", "http://localhost:4174/"), SMALL);
  await ana.parts.first().waitFor();
  return ana;
}

test("nobody gets the link before whoever invites is in the scene, so nothing that both write is lost", async ({ browser, claude }) => {
  claude.willAnswer();
  const ana = await alone(browser);
  const { page } = ana;
  ana.loseNext(3000);
  await ana.inviteButton.click();
  await expect.poll(() => ana.connections).toBe(1);
  await ana.script.press("ControlOrMeta+End");
  await page.keyboard.insertText("b = box(2, 2, 2)\n");
  // The page has the key, and nobody else can.
  while (ana.connections < 2) {
    expect([page.url().includes("edit"), await ana.invitation.isVisible()]).toEqual([false, false]);
    await page.waitForTimeout(100);
  }
  await ana.invitation.waitFor();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(page.url()).toBe(link);
  await page.keyboard.press("Escape");

  const bo = await Guest.arrive(browser, link, SMALL);
  await expect(bo.partNames).toHaveText(["a", "b"]);
  await bo.script.press("ControlOrMeta+End");
  await Promise.all([bo.page.keyboard.insertText("c = box(3, 3, 3)\n"), ana.writeAtEndOf("a = box", " | move(4, 4, 4)")]);
  await same(ana, bo);
  await expect(ana.partNames).toHaveText(["a", "b", "c"]);
  await expect(bo.script).toContainText("move(4, 4, 4)");
  await ana.leave();
  await bo.leave();
});

test("an invitation that cannot connect says so, and the next one works in the same room, also from another tab", async ({ browser, claude }) => {
  claude.willAnswer();
  const ana = await alone(browser);
  await ana.cut();
  await ana.inviteButton.click();
  await ana.script.press("ControlOrMeta+End");
  await ana.page.keyboard.insertText("b = box(2, 2, 2)\n");
  await expect(ana.invitation.getByRole("alert")).toHaveText("The shared scene could not be reached.");
  await expect(ana.partNames).toHaveText(["a", "b"]);

  ana.mend();
  const tried = ana.connections;
  await ana.look(true);
  await ana.invitation.getByRole("button", { name: "Try again" }).click();
  await ana.invitation.getByRole("button", { name: "Copy link, can edit" }).waitFor();
  // The connection of the first time is over for this page, and its room is not.
  expect([ana.connections, ana.roomsMade]).toEqual([tried + 1, 1]);
  await ana.page.reload();
  await expect(ana.partNames).toHaveText(["a", "b"]);
  await ana.leave();
});

test("when the room of a failed invitation is gone, the next one makes another, and nothing else changes", async ({ browser, claude }) => {
  claude.willAnswer();
  const ana = await alone(browser);
  // The first answer is the key of a room that nobody has.
  await ana.page.route("**/api/rooms", (route) => (ana.roomsMade === 1 ? route.fulfill({ json: { access: "edit", code: "A".repeat(22) } }) : route.continue()));
  await ana.cut();
  await ana.inviteButton.click();
  await expect(ana.invitation.getByRole("alert")).toHaveText("The shared scene could not be reached.");
  ana.mend();
  await ana.invitation.getByRole("button", { name: "Try again" }).click();
  await ana.invitation.getByRole("button", { name: "Copy link, can edit" }).waitFor();
  expect(ana.roomsMade).toBe(2);
  await expect(ana.conversation.getByRole("alert")).toHaveCount(0);
  await expect(ana.partNames).toHaveText(["a"]);
  await ana.leave();
});

test("an invitation is offered again when that can help in a moment, and not at the limit of the day", async ({ browser, claude }) => {
  claude.willAnswer();
  const ana = await alone(browser);
  const tryAgain = ana.invitation.getByRole("button", { name: "Try again" });
  let answer = { status: 503, json: { message: "Shared scenes are out of reach right now. Try again." } };
  // Only the invitation. A slow page asks after this whether there are shared scenes at all.
  await ana.page.route("**/api/rooms", (route) => (route.request().method() === "POST" ? route.fulfill(answer) : route.continue()));
  await ana.inviteButton.click();
  await expect(ana.invitation.getByRole("alert")).toHaveText("Shared scenes are out of reach right now. Try again.");
  answer = { status: 429, json: { message: "Too many new scenes today. Try again tomorrow." } };
  await tryAgain.click();
  await expect(ana.invitation.getByRole("alert")).toHaveText(/^Too many new scenes today\. Try again (tomorrow )?after \d+:\d\d [AP]M\.$/);
  await expect(tryAgain).toBeHidden();
  await ana.leave();
});

test("a script that grew too long after a failed invitation is refused, and no link leads to the old one", async ({ browser, claude }) => {
  claude.willAnswer();
  const ana = await alone(browser);
  await ana.cut();
  await ana.inviteButton.click();
  await expect(ana.invitation.getByRole("alert")).toHaveText("The shared scene could not be reached.");
  ana.mend();
  await ana.script.press("ControlOrMeta+End");
  await ana.page.keyboard.insertText(`# ${"long ".repeat(20_000)}\n`);
  await ana.invitation.getByRole("button", { name: "Try again" }).click();
  await expect(ana.invitation.getByRole("alert")).toHaveText("A shared scene has at most 100 KB of script.");
  await expect(ana.invitation.getByRole("button", { name: "Copy link, can edit" })).toBeHidden();
  await expect(ana.partNames).toHaveText(["a"]);
  await ana.leave();
});

test("a reload while the invitation waits keeps what was written before it and since", async ({ browser, claude }) => {
  claude.willAnswer();
  const ana = await alone(browser);
  await ana.writeAtEndOf("a = box", "\nb = box(2, 2, 2)");
  await ana.cut();
  await ana.inviteButton.click();
  await expect.poll(() => ana.connections).toBeGreaterThan(0);
  await ana.writeAtEndOf("b = box", "\nc = box(3, 3, 3)");
  await ana.page.reload();
  await expect(ana.partNames).toHaveText(["a", "b", "c"]);
  await ana.leave();
});

for (const access of ["edit", "view"] as const) test(`whoever waits too long for a shared scene, with the link to ${access}, can leave it, and still has its link`, async ({ browser, claude }) => {
  claude.willAnswer();
  const bo = await Guest.outside(browser);
  await bo.cut();
  const hash = `#${access}=${"A".repeat(22)}`;
  await bo.page.goto(`/${hash}`);
  await expect(bo.waiting).toContainText("Opening the shared scene");
  // Nothing that looks ready does nothing.
  if (access === "view") await expect(bo.page.getByRole("button", { name: "Edit a copy" })).toBeDisabled();
  const leave = bo.waiting.getByRole("button", { name: "Leave the shared scene" });
  await expect(leave).toBeVisible();
  // The connection that never came did not get lost.
  await expect(bo.page.getByText("Reconnecting")).toBeHidden();
  await leave.click();
  await expect(bo.parts).toHaveCount(5);
  await expect(bo.waiting).toBeHidden();
  const tried = bo.connections;
  await bo.replaceScript(TABLE);
  await expect(bo.partNames).toHaveText(["leg", "top"]);
  await expect(bo.message).toBeVisible();
  expect([new URL(bo.page.url()).hash, bo.connections]).toEqual([hash, tried]);
  // A reload tries the link again, and what they made is a project.
  await bo.page.reload();
  await expect(bo.waiting).toContainText("Opening the shared scene");
  await bo.page.goto("about:blank");
  await bo.page.goto("/");
  await expect(bo.partNames).toHaveText(["leg", "top"]);
  await bo.leave();
});

test("both write at the same moment, and each undo takes back only their own", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana, bo } = await together(browser);
  await Promise.all([ana.writeAtEndOf("top = box", ' | mat("oak", color=(0.6, 0.4, 0.2))'), bo.writeAtEndOf("leg = cyl", " | move(30, 10, 0)")]);
  await expect(ana.script).toContainText("move(30, 10, 0)");
  await expect(bo.script).toContainText('mat("oak", color=(0.6, 0.4, 0.2))');
  await same(ana, bo);

  while (await bo.undo.isEnabled()) await bo.undo.click();
  await expect(ana.script).not.toContainText("move");
  await expect(ana.script).toContainText('mat("oak", color=(0.6, 0.4, 0.2))');
  await same(ana, bo);
  await ana.leave();
  await bo.leave();
});

test("two people move the same set of copies, and both see it where both moves put it", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana, bo } = await together(browser);
  await ana.replaceScript("_leg = cyl(2, 20)\nlegs = inst(_leg, at=[(0, 0, 0), (30, 0, 0)], name=\"legs\")\n");
  for (const [guest, axis] of [[ana, "x"], [bo, "y"]] as const) {
    await guest.parts.getByRole("button", { name: "legs copies ×2" }).click();
    const { x, y } = await guest.middle();
    await guest.page.mouse.move(x, y);
    for (const key of ["g", axis, "9", "Enter"]) await guest.page.keyboard.press(key);
    await expect(bo.script).toContainText(axis === "x" ? "| move(9, 0, 0)" : "| move(9, 9, 0)");
  }
  await same(ana, bo);
  await bo.leave();
  await ana.leave();
});

test("two people each take a copy of one set, and one keeps the copy in the hand while the other changes the set", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana, bo } = await together(browser);
  await ana.replaceScript("_leg = cyl(2, 20)\nlegs = inst(_leg, at=[(30 * i, 0, 0) for i in range(4)], name=\"legs\")\n");
  for (const guest of [ana, bo]) await guest.parts.getByRole("button", { name: "legs copies ×4" }).click();
  for (const key of ["n", "n", "g", "x", "9"]) await ana.page.keyboard.press(key);
  for (const key of ["n", "n", "n", "x"]) await bo.page.keyboard.press(key);
  await expect(bo.script).toContainText("| without(2, was=(60, 0, 0))");
  await expect(ana.script).toContainText("| without(2, was=(60, 0, 0))");
  await ana.page.keyboard.press("Enter");
  await expect(bo.script).toContainText("change(1, move=(9, 0, 0), was=(30, 0, 0))");
  await expect(bo.script).toContainText("without(2, was=(60, 0, 0))");
  await expect(ana.properties.getByRole("heading")).toHaveText("legs_1");
  await same(ana, bo);
  await bo.leave();
  await ana.leave();
});

test("a friend sees which copy of a set somebody has chosen, also with another copy of the same set in the hand", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana, bo } = await together(browser);
  await ana.replaceScript("_leg = cyl(2, 20)\nlegs = inst(_leg, at=[(30 * i, 0, 0) for i in range(4)], name=\"legs\")\n");
  const row = "legs copies ×4";
  await expect(bo.parts.getByRole("button", { name: row })).toBeVisible();
  // From the front the four stand beside each other. No mouse is over a scene, so no arrow of a friend is in it.
  await bo.page.keyboard.press("1");
  await bo.cameraStops();
  let quiet = await Picture.take(bo.page);
  const lines = async () => {
    const columns = [...new Set((await Picture.take(bo.page)).unlike(quiet).map(([column]) => column))].sort((a, b) => a - b);
    return columns.filter((column, i) => i === 0 || column - columns[i - 1] > 40);
  };

  await ana.parts.getByRole("button", { name: row }).click();
  await expect.poll(async () => (await lines()).length, "one line around each copy of the set").toBe(4);
  const each = await lines();
  const near = async () => (await lines()).map((column) => each.findIndex((other) => Math.abs(other - column) < 20));
  for (const number of [0, 1]) {
    await ana.page.keyboard.press("n");
    await expect(ana.properties.getByRole("heading")).toHaveText(`legs_${number}`);
    await expect.poll(near, `a line around copy ${number} alone`).toEqual([number]);
  }
  await ana.page.keyboard.press("Escape");
  await expect.poll(near, "the whole set again").toEqual([0, 1, 2, 3]);
  await ana.page.keyboard.press("Escape");
  await expect.poll(near, "no line when nothing is chosen").toEqual([]);

  // Copy 2 is a part of its own on the page of bo for as long as it is chosen there.
  await bo.parts.getByRole("button", { name: row }).click();
  for (const key of ["n", "n", "n"]) await bo.page.keyboard.press(key);
  await expect(bo.properties.getByRole("heading")).toHaveText("legs_2");
  await bo.cameraStops();
  quiet = await Picture.take(bo.page);
  await ana.parts.getByRole("button", { name: row }).click();
  for (const number of [0, 1]) {
    await ana.page.keyboard.press("n");
    await expect.poll(near, `a line around copy ${number}, beside the one of bo`).toEqual([number]);
  }
  await ana.page.keyboard.press("n");
  await ana.page.keyboard.press("n");
  await expect.poll(near, "the copy after the one that bo has").toEqual([3]);
  await bo.leave();
  await ana.leave();
});

test("what a friend writes stays when a gesture is taken back", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana, bo } = await together(browser);
  await ana.parts.getByRole("button", { name: "leg", exact: true }).click();
  const { x, y } = await ana.middle();
  await ana.page.mouse.move(x, y);
  for (const key of ["g", "x", "2", "5"]) await ana.page.keyboard.press(key);
  await expect(bo.script).toContainText("move(25, 0, 0)");

  await bo.writeAtEndOf("top = box", ' | mat("oak")');
  await expect(ana.script).toContainText('mat("oak")');
  await ana.page.keyboard.press("Escape");
  await expect(bo.script).not.toContainText("move");
  expect((await ana.text).trim()).toBe(TABLE.replace("60))", '60)) | mat("oak")').trim());
  await same(ana, bo);
  await ana.leave();
  await bo.leave();
});

test("a friend gets the pose of a person once, when the hand lets go", async ({ browser }) => {
  const ana = await Guest.outside(browser);
  await ana.page.goto("/");
  const script = scene("m", "");
  const posed = await Posed.open(ana, ana.page, script);
  const bo = await Guest.arrive(browser, await ana.invite());
  await ana.page.keyboard.press("Escape");
  await expect(bo.partNames).toHaveText(["ana", "bar"]);
  await expect.poll(() => bo.text).toBe(script);
  await bo.page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { seen });
    const lines = document.querySelector(".cm-content")!;
    new MutationObserver(() => {
      const [point] = /left_hand=\([^)]*\)/.exec(lines.textContent!) ?? [];
      if (point && seen.at(-1) !== point) seen.push(point);
    }).observe(lines, { childList: true, characterData: true, subtree: true });
  });

  const from = await posed.handle("Left hand");
  const to = posed.beside(from, 0.12, 0.35);
  await posed.point(from);
  await ana.page.mouse.down();
  await posed.point(posed.beside(from, 0.05, 0.2));
  await expect.poll(() => posed.hasHandleAt(from)).toBe(false);
  await posed.point(to);
  await expect.poll(() => posed.hasHandleAt(to)).toBe(true);
  expect(await bo.text).toBe(script);
  await ana.page.mouse.up();
  await expect(bo.script).toContainText("left_hand=(");
  await same(ana, bo);
  expect(await bo.page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toHaveLength(1);
  await ana.leave();
  await bo.leave();
});

test("what a friend writes in the middle of a drag stays when the hand of a person lets go", async ({ browser }) => {
  const ana = await Guest.outside(browser);
  await ana.page.goto("/");
  const script = scene("m", "");
  const posed = await Posed.open(ana, ana.page, script);
  const bo = await Guest.arrive(browser, await ana.invite());
  await ana.page.keyboard.press("Escape");
  await expect.poll(() => bo.text).toBe(script);
  const from = await posed.handle("Left hand");
  const to = posed.beside(from, 0.12, 0.35);
  await posed.point(from);
  await ana.page.mouse.down();
  await posed.point(posed.beside(from, 0.05, 0.2));
  await posed.point(to);
  await expect.poll(() => posed.hasHandleAt(to)).toBe(true);

  await bo.writeAtEndOf("ana = person(skin=(0, 1, 0)", ' | rot(0, 0, 0)');
  await bo.writeAtEndOf("bar = box", ' | move(0, 0, 0.02)');
  await expect(ana.script).toContainText("move(0, 0, 0.02)");
  // The hand did not move, and the person still has theirs there.
  await expect.poll(() => posed.hasHandleAt(to)).toBe(true);
  await ana.page.mouse.up();
  await expect(bo.script).toContainText("left_hand=(");
  await expect(bo.script).toContainText("move(0, 0, 0.02)");
  await expect(bo.script).toContainText("rot(0, 0, 0)");
  await same(ana, bo);
  await expect.poll(() => posed.hasHandleAt(to)).toBe(true);
  await ana.leave();
  await bo.leave();
});

test("a friend writes in the line of a key that is in the hand, and both changes stay", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana, bo } = await together(browser);
  const keys = (list: string, more = "") => `units("mm")\ngo = animate(keys=${list})${more}\ntop = box(120, 80, 6) | move(go, 0, 0)\n`;
  await ana.replaceScript(keys("[(0, 0), (2, 40), (4, 0)]"));
  await expect(bo.script).toContainText("(2, 40)");
  await ana.page.getByRole("button", { name: "Dope Sheet" }).click();
  const sheet = ana.page.getByRole("region", { name: "Dope Sheet" });
  await sheet.getByRole("listitem").getByRole("button", { name: "X Location", exact: true }).focus();
  await ana.page.mouse.move(2, 2);
  await ana.page.keyboard.press("ArrowRight");
  await ana.page.keyboard.press("Home");
  await ana.page.keyboard.press("ArrowRight");
  await ana.page.keyboard.press("g");
  for (let i = 0; i < 3; i++) await ana.page.keyboard.press("ArrowRight");
  await expect(bo.script).toContainText("(2.1, 40)");

  await bo.writeAtEndOf("go = animate", "  # slower");
  await expect(ana.script).toContainText("# slower");
  await ana.page.keyboard.press("Enter");
  await expect(bo.script).toContainText("(2.1, 40), (4, 0)])  # slower");
  await same(ana, bo);
  await ana.page.keyboard.press("ControlOrMeta+z");
  await expect(bo.script).toContainText("(2, 40), (4, 0)])  # slower");
  await same(ana, bo);
  await ana.leave();
  await bo.leave();
});

test("a copy in the hand leaves alone what a friend gives the same name, and undo takes back only the copy", async ({ browser, claude }) => {
  const ana = await Guest.outside(browser);
  await ana.page.goto("/");
  await ana.work(TABLE, "leg");
  const bea = await Guest.arrive(browser, await ana.invite());
  await expect(bea.faces).toHaveCount(1);
  await ana.page.keyboard.press("Escape");
  await ana.middle().then(({ x, y }) => ana.page.mouse.move(x, y));
  await ana.page.keyboard.press("Shift+D");
  await expect(bea.script).toContainText("leg_2");
  for (const key of ["x", "-", "4", "0"]) await ana.page.keyboard.press(key);

  await bea.script.click();
  await bea.page.keyboard.press("ControlOrMeta+End");
  await bea.page.keyboard.type("leg_2 = sphere(8, at=(0, 0, 100))\n");
  await expect(ana.script).toContainText("leg_2 = sphere(8, at=(0, 0, 100))");
  await ana.page.keyboard.press("Enter");

  const made = `${TABLE}leg_3 = cyl(5, 57) | move(-40, 0, 0)\nleg_2 = sphere(8, at=(0, 0, 100))\n`;
  for (const person of [ana, bea]) {
    await expect.poll(() => person.text).toBe(made);
    await expect(person.partNames).toHaveText(["leg", "leg_2", "leg_3", "top"]);
  }
  await expect(ana.properties.getByRole("heading")).toHaveText("leg_3");
  await ana.undo.click();
  for (const person of [ana, bea]) await expect.poll(() => person.text).toBe(`${TABLE}leg_2 = sphere(8, at=(0, 0, 100))\n`);
});

test("a copy in the hand goes away with what it is a copy of, and moves nothing of a friend", async ({ browser, claude }) => {
  const ana = await Guest.outside(browser);
  await ana.page.goto("/");
  await ana.work(TABLE, "leg");
  const bea = await Guest.arrive(browser, await ana.invite());
  await expect(bea.faces).toHaveCount(1);
  await ana.page.keyboard.press("Escape");
  await ana.middle().then(({ x, y }) => ana.page.mouse.move(x, y));
  await ana.page.keyboard.press("Shift+D");
  await expect(bea.script).toContainText("leg_2");
  for (const key of ["x", "-", "4", "0"]) await ana.page.keyboard.press(key);

  const other = 'units("mm")\nleg_2 = sphere(8, at=(0, 0, 100))\n';
  await bea.replaceScript(other);
  await expect(ana.script).toContainText("sphere(8");
  await ana.page.keyboard.press("Enter");
  for (const person of [ana, bea]) {
    await expect(person.partNames).toHaveText(["leg_2"]);
    await expect.poll(() => person.text).toBe(other);
  }
});

for (const [what, line, take, seen, written] of [
  ["a copy", "leg = cyl(5, 57)", ["Shift+D", "x", "-", "4"], "move(-4, 0, 0)", "move(-40, 0, 0)"],
  ["a part", "leg = cyl(5, 57) | move(10, 0, 0)", ["g", "x", "4"], "move(14, 0, 0)", "move(50, 0, 0)"],
] as const)
  test(`${what} in the hand leaves nothing in a script that a friend wrote before the last move came to them`, async ({ browser, claude }) => {
    const ana = await Guest.outside(browser);
    await ana.page.goto("/");
    await ana.work(TABLE.replace("leg = cyl(5, 57)", line), "leg");
    const bea = await Guest.arrive(browser, await ana.invite());
    await expect(bea.faces).toHaveCount(1);
    await ana.page.keyboard.press("Escape");
    await ana.middle().then(({ x, y }) => ana.page.mouse.move(x, y));
    for (const key of take) await ana.page.keyboard.press(key);
    await expect(bea.script).toContainText(seen);

    const letGo = ana.holdBack();
    await ana.page.keyboard.press("0");
    await expect(ana.script).toContainText(written);
    const other = 'units("mm")\nball = sphere(8, at=(0, 0, 100))\n';
    await bea.replaceScript(other);
    await expect(ana.script).toContainText("sphere(8");
    letGo();
    await ana.page.keyboard.press("Enter");

    for (const person of [ana, bea]) {
      await expect.poll(() => person.text).toBe(other);
      await expect(person.partNames).toHaveText(["ball"]);
    }
  });

for (const order of [["leg", "leg_2"], ["leg_2", "leg"]]) {
  test(`copies of ${order.join(" and ")} go away when a friend deletes one of the two, and leave nothing behind`, async ({ browser, claude }) => {
    const ana = await Guest.outside(browser);
    await ana.page.goto("/");
    await ana.work(`${TABLE}leg_2 = sphere(8, at=(40, 0, 0))\n`, "top");
    const bea = await Guest.arrive(browser, await ana.invite());
    await expect(bea.faces).toHaveCount(1);
    await ana.page.keyboard.press("Escape");
    const row = (name: string) => ana.parts.getByRole("button", { name, exact: true });
    await row(order[0]).click();
    await row(order[1]).click({ modifiers: ["ControlOrMeta"] });
    await ana.middle().then(({ x, y }) => ana.page.mouse.move(x, y));
    await ana.page.keyboard.press("Shift+D");
    await expect(bea.script).toContainText("leg_4");
    for (const key of ["x", "-", "4", "0"]) await ana.page.keyboard.press(key);

    await bea.parts.getByRole("button", { name: "leg_2", exact: true }).click();
    await bea.properties.getByRole("button", { name: "Delete" }).click();
    await expect(ana.script).not.toContainText("leg_2 = sphere");
    await ana.page.keyboard.press("Enter");
    for (const person of [ana, bea]) {
      await expect.poll(() => person.text).toBe(TABLE);
      await expect(person.partNames).toHaveText(["leg", "top"]);
    }
    // The last step of Ana is still the script that she pasted.
    await ana.undo.click();
    await expect(ana.script).not.toContainText("leg");
  });
}

test("what a friend changes between two parts stays while both are in the hand", async ({ browser, claude }) => {
  const ana = await Guest.outside(browser);
  await ana.page.goto("/");
  await ana.work('units("mm")\ntop = box(120, 80, 6, at=(0, 0, 60))\nvase = sphere(8, at=(0, 0, 80))\nleg = cyl(5, 57)\n', "top");
  const bea = await Guest.arrive(browser, await ana.invite());
  await expect(bea.faces).toHaveCount(1);
  await ana.page.keyboard.press("Escape");
  await ana.parts.getByRole("button", { name: "leg", exact: true }).click({ modifiers: ["ControlOrMeta"] });
  await ana.middle().then(({ x, y }) => ana.page.mouse.move(x, y));
  for (const key of ["g", "x", "2", "5"]) await ana.page.keyboard.press(key);
  await expect(bea.script).toContainText("leg = cyl(5, 57) | move(25, 0, 0)");
  await bea.parts.getByRole("button", { name: "vase", exact: true }).click();
  await bea.properties.getByRole("button", { name: "Delete" }).click();
  await expect(ana.script).not.toContainText("vase");
  await ana.page.keyboard.press("5");
  await ana.page.keyboard.press("Enter");
  for (const person of [ana, bea]) await expect.poll(() => person.text).toBe('units("mm")\ntop = box(120, 80, 6, at=(0, 0, 60)) | move(255, 0, 0)\nleg = cyl(5, 57) | move(255, 0, 0)\n');
});

for (const [what, key, name] of [["part", "g", "red"], ["copy", "Shift+D", "red_2"]]) {
  test(`a ${what} in the hand is drawn where the hand has it, whatever a friend writes`, async ({ browser, claude }) => {
    const paint = (name: string, color: string) => ` | mat("${name}", color=(${color}), roughness=0.9)`;
    const scene = `units("mm")\nred = box(2, 2, 2)${paint("r", "0.8, 0, 0")}\nfar = box(2, 2, 2) | move(30, 0, 0)\n`;
    const ana = await Guest.outside(browser);
    await ana.page.goto("/");
    await ana.work(scene, "red");
    await ana.fit("1");
    const bea = await Guest.arrive(browser, await ana.invite());
    await expect(bea.faces).toHaveCount(1);
    await ana.page.keyboard.press("Escape");
    await ana.middle().then(({ x, y }) => ana.page.mouse.move(x, y + 200));
    const take = async () => {
      await ana.page.keyboard.press(key);
      if (what === "copy") await expect(bea.script).toContainText(name);
      for (const key of ["x", "1", "0"]) await ana.page.keyboard.press(key);
      await ana.cameraStops();
      return Picture.take(ana.page);
    };
    await ana.cameraStops();
    const still = await Picture.take(ana.page);
    const inHand = await take();
    expect(inHand.difference(still)).toBeGreaterThan(50);

    // A line that shows nothing: not one point of the picture may change, with the outline and the handles in it.
    await bea.script.click();
    await bea.page.keyboard.press("ControlOrMeta+End");
    await bea.page.keyboard.type("wide = 5\n");
    await expect(ana.script).toContainText("wide = 5");
    await ana.cameraStops();
    expect((await Picture.take(ana.page)).difference(inHand)).toBeLessThan(8);
    await ana.page.keyboard.press("Escape");
    await ana.cameraStops();
    expect((await Picture.take(ana.page)).difference(still)).toBeLessThan(8);
    expect((await take()).difference(inHand)).toBeLessThan(8);

    // A part with the name that the copy had, in another color.
    await bea.page.keyboard.type(`red_2 = box(2, 2, 2)${paint("g", "0, 0.6, 0")} | move(20, 0, 0)\n`);
    const places = async () => {
      const picture = await Picture.take(ana.page);
      const at = (channel: number) => Array.from({ length: picture.width }, (_, column) => column).filter((column) => {
        const colour = picture.colour(column / picture.width, 0.52, 1);
        return [0, 1, 2].every((other) => other === channel || colour[channel] > colour[other] * 2 + 20);
      });
      return { red: at(0), green: at(1) };
    };
    // The name is there before the line ends, and what the script says until then is another scene.
    await expect.poll(async () => {
      const { red, green } = await places();
      return green.length > 5 && green[0] > red.at(-1)!;
    }, "the part of the friend is on the right of the one in the hand").toBe(true);
    await ana.cameraStops();
    const before = await places();
    await ana.page.keyboard.press("Enter");
    await expect(ana.script).toContainText("move(10, 0, 0)");
    await ana.cameraStops();
    const after = await places();
    expect(before.green.length).toBeGreaterThan(5);
    expect(before.red.length).toBeGreaterThan(5);
    expect(before).toEqual(after);
    await ana.undo.click();
    await expect(ana.script).not.toContainText("move(10, 0, 0)");
    await ana.cameraStops();
    const undone = await places();
    expect(undone.green).toEqual(before.green);
    // Only the first one is red again, at the place where it began.
    expect(undone.red.length).toBeLessThan(50);
    expect(undone.red[0]).toBeLessThan(80);
  });
}

for (const [what, script, parts, first] of [
  ["", arm(), ["floor", "fore", "upper"], 'reach("elbow", (3, 0, 6)'],
  [" with a crate", armWithCrate(), WITH_CRATE, "goal = (3, 0, 6)"],
] as const) test(`a friend writes while a target${what} is in the hand, and both changes stay`, async ({ browser, claude }) => {
  claude.willAnswer();
  const ana = await Guest.arrive(browser, "/");
  await ana.parts.first().waitFor();
  const front = await Front.open(ana, ana.page, script, [...parts]);
  await front.handleIsAt([3, 6]);
  const bo = await Guest.arrive(browser, await ana.invite());
  await ana.page.keyboard.press("Escape");
  await expect(bo.partNames).toHaveText([...parts]);

  await front.point([3, 6]);
  await ana.page.mouse.down();
  await front.point([5, 10]);
  await expect.poll(() => front.is(FORE_AFTER, isFore)).toBe(true);
  await bo.writeAtEndOf("tall = 10", "\nball = sphere(0.3, at=(8, 0, 3))");
  await expect(ana.partNames).toHaveText(["ball", ...parts]);
  await expect.poll(() => front.is(FORE_AFTER, isFore)).toBe(true);
  await ana.page.mouse.up();

  await expect(bo.script).not.toContainText("(3, 0, 6)");
  await same(ana, bo);
  await expect(ana.script).toContainText("ball = sphere(0.3, at=(8, 0, 3))");
  await ana.undo.click();
  await expect(bo.script).toContainText(first);
  await expect(bo.script).toContainText("ball = sphere(0.3, at=(8, 0, 3))");
  await expect.poll(() => front.is(FORE_BEFORE, isFore)).toBe(true);
  if (parts === WITH_CRATE) await expect.poll(() => front.is([5, 6], isCrate)).toBe(true);
});

test("someone who can only look has no handle on a target", async ({ browser, claude }) => {
  claude.willAnswer();
  const ana = await Guest.arrive(browser, "/");
  await ana.parts.first().waitFor();
  await (await Front.open(ana, ana.page, arm())).handleIsAt([3, 6]);
  await ana.invite();
  const cy = await Guest.arrive(browser, await ana.copy("view"));
  const front = await Front.see(cy, cy.page);
  expect(await front.is(FORE_BEFORE, isFore)).toBe(true);
  await cy.page.waitForTimeout(1000);
  expect(await front.handle()).toBeNull();
});

test("a number in the hand stays with its part when a friend adds a line above it", async ({ browser, claude }) => {
  const ana = await Guest.outside(browser);
  await ana.page.goto("/");
  await ana.work(TABLE, "leg");
  const bea = await Guest.arrive(browser, await ana.invite());
  await expect(bea.faces).toHaveCount(1);
  await ana.page.keyboard.press("Escape");
  const { x, y, width: across, height } = (await ana.properties.getByRole("textbox", { name: "radius" }).boundingBox())!;
  const [left, middle] = [x + across / 2, y + height / 2];
  await ana.page.mouse.move(left, middle);
  await ana.page.mouse.down();
  await ana.page.mouse.move(left + 21, middle, { steps: 4 });
  await expect(bea.script).toContainText("leg = cyl(12, 57)");
  await bea.writeAtEndOf("units", "\nball = sphere(4)");
  await expect(ana.script).toContainText("ball = sphere(4)");
  await ana.page.mouse.move(left + 30, middle, { steps: 3 });
  await ana.page.mouse.up();
  const made = (radius: number) => TABLE.replace("\n", "\nball = sphere(4)\n").replace("cyl(5", `cyl(${radius}`);
  for (const person of [ana, bea]) await expect.poll(() => person.text).toBe(made(15));
  await ana.undo.click();
  for (const person of [ana, bea]) await expect.poll(() => person.text).toBe(made(5));
});

test("a number of the scene in the hand stays when a friend adds a line above it", async ({ browser, claude }) => {
  const SCENE = 'units("mm")\nwide = 40\ntop = box(wide, 30, 20)\n';
  const ana = await Guest.outside(browser);
  await ana.page.goto("/");
  await ana.replaceScript(SCENE);
  const bea = await Guest.arrive(browser, await ana.invite());
  await expect(bea.faces).toHaveCount(1);
  await ana.page.keyboard.press("Escape");
  const panel = ana.page.getByRole("region", { name: "Numbers", exact: true });
  await panel.getByRole("button", { name: "Numbers" }).click();
  const { x, y, width: across, height } = (await panel.getByRole("textbox", { name: "wide" }).boundingBox())!;
  const [left, middle] = [x + across / 2, y + height / 2];
  await ana.page.mouse.move(left, middle);
  await ana.page.mouse.down();
  await ana.page.mouse.move(left + 21, middle, { steps: 4 });
  await expect(bea.script).toContainText("wide = 47");
  await bea.writeAtEndOf("units", "\nball = sphere(4)");
  await expect(ana.script).toContainText("ball = sphere(4)");
  await ana.page.mouse.move(left + 30, middle, { steps: 3 });
  await ana.page.mouse.up();
  const made = (wide: number) => SCENE.replace("\n", "\nball = sphere(4)\n").replace("wide = 40", `wide = ${wide}`);
  for (const person of [ana, bea]) await expect.poll(() => person.text).toBe(made(50));
  await ana.undo.click();
  for (const person of [ana, bea]) await expect.poll(() => person.text).toBe(made(40));
});

for (const [what, change, made] of [
  ["number", (ana: Guest) => ana.properties.getByRole("textbox", { name: "radius" }).fill("12"), "leg_3 = cyl(12, 57) | move(-40, 0, 0)"],
  ["color", (ana: Guest) => ana.properties.getByLabel("Color").fill("#ff0000"), "leg_3 = cyl(5, 57) | move(-40, 0, 0) | color(1, 0, 0)"],
] as const) {
  test(`a ${what} that is changed while a copy is in the hand goes to the copy, and never to the part of a friend`, async ({ browser, claude }) => {
    const ana = await Guest.outside(browser);
    await ana.page.goto("/");
    await ana.work(TABLE, "leg");
    const bea = await Guest.arrive(browser, await ana.invite());
    await expect(bea.faces).toHaveCount(1);
    await ana.page.keyboard.press("Escape");
    await ana.middle().then(({ x, y }) => ana.page.mouse.move(x, y));
    await ana.page.keyboard.press("Shift+D");
    await expect(bea.script).toContainText("leg_2");
    for (const key of ["x", "-", "4", "0"]) await ana.page.keyboard.press(key);
    await bea.script.click();
    await bea.page.keyboard.press("ControlOrMeta+End");
    await bea.page.keyboard.type("leg_2 = sphere(8, at=(0, 0, 100))\n");
    // The panel follows the copy, which has the next name now.
    await expect(ana.properties.getByRole("heading")).toHaveText("leg_3");
    await change(ana);
    await ana.page.keyboard.press("Enter");
    for (const person of [ana, bea]) await expect.poll(() => person.text).toBe(`${TABLE}${made}\nleg_2 = sphere(8, at=(0, 0, 100))\n`);
    await expect(ana.properties.getByRole("heading")).toHaveText("leg_3");
  });
}

test("a material that one person chooses is in the list of the other, who takes it away again", async ({ browser, claude }) => {
  const ana = await Guest.outside(browser);
  await ana.page.goto("/");
  await ana.work(TABLE, "top");
  const bea = await Guest.arrive(browser, await ana.invite());
  await bea.parts.getByRole("button", { name: "top", exact: true }).click();
  const [mine, hers] = [ana, bea].map(({ properties }) => properties.getByRole("combobox", { name: "Material" }));
  await mine.selectOption("Marble");
  await expect(hers).toHaveValue("Marble");
  await hers.selectOption("Oak");
  await expect(mine).toHaveValue("Oak");
  await mine.selectOption("None");
  await expect(hers).toHaveValue("");
  for (const person of [ana, bea]) await expect.poll(() => person.text).toBe(TABLE.replace("60))", "60)) | color(0.796, 0.592, 0.373)"));
  // Each takes back only what is theirs.
  await ana.undo.click();
  for (const person of [ana, bea]) await expect.poll(() => person.text).toBe(TABLE.replace("60))", '60)) | mat("oak")'));
});

/** From `holdScenes` on the scenes of the engine wait, as from a slow computer, until `letScenesCome`. */
async function withSlowEngine(guest: Guest): Promise<void> {
  await guest.page.addInitScript(() => {
    const { set } = Object.getOwnPropertyDescriptor(Worker.prototype, "onmessage")!;
    let late: (() => void)[] | null = null;
    Object.defineProperty(Worker.prototype, "onmessage", {
      set(this: Worker, hear: (event: MessageEvent) => void) {
        set!.call(this, (event: MessageEvent) => (late ? late.push(() => hear.call(this, event)) : hear.call(this, event)));
      },
    });
    Object.assign(window, {
      holdScenes: () => (late = []),
      letScenesCome: () => {
        const all = late ?? [];
        late = null;
        for (const come of all) come();
      },
    });
  });
}
const holdScenes = ({ page }: Guest) => page.evaluate(() => (window as never as { holdScenes: () => void }).holdScenes());
const letScenesCome = ({ page }: Guest) => page.evaluate(() => (window as never as { letScenesCome: () => void }).letScenesCome());

for (const [what, change] of [
  ["number", (ana: Guest) => ana.properties.getByRole("textbox", { name: "radius" }).fill("12")],
  ["color", (ana: Guest) => ana.properties.getByLabel("Color").fill("#ff0000")],
  ["color in an open picker", async (ana: Guest) => (await passOver(ana, ["#ff0000", "#00c000", "#2040d0"]), await letGoOf(ana))],
] as const) {
  test(`a ${what} that is changed before the scene with the part of a friend comes never goes to that part`, async ({ browser, claude }) => {
    const ana = await Guest.outside(browser);
    await withSlowEngine(ana);
    await ana.page.goto("/");
    await ana.work(TABLE, "leg");
    const bea = await Guest.arrive(browser, await ana.invite());
    await expect(bea.faces).toHaveCount(1);
    await ana.page.keyboard.press("Escape");
    await ana.middle().then(({ x, y }) => ana.page.mouse.move(x, y));
    await ana.page.keyboard.press("Shift+D");
    await expect(bea.script).toContainText("leg_2");
    for (const key of ["x", "-", "4", "0"]) await ana.page.keyboard.press(key);
    await expect(bea.script).toContainText("move(-40, 0, 0)");
    await holdScenes(ana);
    await bea.script.click();
    await bea.page.keyboard.press("ControlOrMeta+End");
    await bea.page.keyboard.type("leg_2 = sphere(8, at=(0, 0, 100))\n");
    await expect(ana.script).toContainText("leg_2 = sphere(8, at=(0, 0, 100))");
    // The panel still shows the copy under the name that the friend has now.
    await expect(ana.properties.getByRole("heading")).toHaveText("leg_2");
    await expect(ana.properties).toContainText("cyl");
    await change(ana);
    await ana.page.keyboard.press("Enter");
    await letScenesCome(ana);
    for (const person of [ana, bea]) await expect.poll(() => person.text).toBe(`${TABLE}leg_2 = sphere(8, at=(0, 0, 100))\n`);
    await expect(ana.partNames).toHaveText(["leg", "leg_2", "top"]);
    await expect(ana.properties.getByRole("heading")).toHaveText("leg");
  });
}

for (const when of ["before the drag", "in the middle of the drag"] as const) {
  test(`a number that is dragged on a copy, which loses its name to a friend ${when}, never goes to another part`, async ({ browser, claude }) => {
    const ana = await Guest.outside(browser);
    await withSlowEngine(ana);
    await ana.page.goto("/");
    await ana.work(TABLE, "leg");
    const bea = await Guest.arrive(browser, await ana.invite());
    await expect(bea.faces).toHaveCount(1);
    await ana.page.keyboard.press("Escape");
    await ana.middle().then(({ x, y }) => ana.page.mouse.move(x, y));
    await ana.page.keyboard.press("Shift+D");
    await expect(bea.script).toContainText("leg_2");
    for (const key of ["x", "-", "4", "0"]) await ana.page.keyboard.press(key);
    await expect(bea.script).toContainText("move(-40, 0, 0)");
    const goOn = when === "before the drag" ? null : await scrub(ana, "radius", 21);
    if (goOn) await expect(ana.properties.getByRole("textbox", { name: "radius" })).toHaveValue("12");
    await holdScenes(ana);
    await bea.script.click();
    await bea.page.keyboard.press("ControlOrMeta+End");
    await bea.page.keyboard.type("leg_2 = sphere(8, at=(0, 0, 100))\n");
    await expect(ana.script).toContainText("leg_2 = sphere(8, at=(0, 0, 100))");
    await expect(ana.properties.getByRole("heading")).toHaveText("leg_2");
    await (goOn ? goOn(30) : scrub(ana, "radius", 21));
    // The hand goes on after the page let go of the copy, and the panel is about another part by then.
    await expect(ana.properties.getByRole("heading")).toHaveText("leg");
    const { x, y } = (await ana.properties.getByRole("textbox", { name: "radius" }).boundingBox())!;
    await ana.page.mouse.move(x + 60, y + 5, { steps: 6 });
    await ana.page.mouse.up();
    await letScenesCome(ana);
    await expect(ana.partNames).toHaveText(["leg", "leg_2", "top"]);
    await bothHave([ana, bea], `${TABLE}leg_2 = sphere(8, at=(0, 0, 100))\n`);
  });
}

for (const [what, key] of [["part", "g"], ["copy", "Shift+D"]] as const) {
  test(`a scene that was asked for with a ${what} in the hand leaves alone what is in the hand when it comes`, async ({ browser, claude }) => {
    const ana = await Guest.outside(browser);
    await withSlowEngine(ana);
    await ana.page.goto("/");
    await ana.work(TABLE, "leg");
    const bea = await Guest.arrive(browser, await ana.invite());
    await expect(bea.faces).toHaveCount(1);
    await ana.page.keyboard.press("Escape");
    await ana.middle().then(({ x, y }) => ana.page.mouse.move(x, y));
    await ana.page.keyboard.press(key);
    if (what === "copy") await expect(bea.script).toContainText("leg_2");
    for (const key of ["x", "1", "0"]) await ana.page.keyboard.press(key);
    await expect(bea.script).toContainText("move(10, 0, 0)");
    await holdScenes(ana);
    await bea.script.click();
    await bea.page.keyboard.press("ControlOrMeta+End");
    await bea.page.keyboard.type("wide = 5\n");
    await expect(ana.script).toContainText("wide = 5");
    await ana.page.keyboard.press("Escape");
    await expect(ana.script).not.toContainText("move(10, 0, 0)");

    // Another part goes into the hand before that scene comes.
    await ana.parts.getByRole("button", { name: "top", exact: true }).click();
    await ana.middle().then(({ x, y }) => ana.page.mouse.move(x, y));
    for (const key of ["g", "x", "2", "0"]) await ana.page.keyboard.press(key);
    const moved = `${TABLE.replace("at=(0, 0, 60))", "at=(0, 0, 60)) | move(20, 0, 0)")}wide = 5\n`;
    for (const person of [ana, bea]) await expect.poll(() => person.text).toBe(moved);
    await letScenesCome(ana);
    await expect(ana.partNames).toHaveText(["leg", "top"]);
    await ana.cameraStops();
    await expect(ana.properties.getByRole("heading")).toHaveText("top");
    await ana.page.keyboard.press("5");
    const further = moved.replace("move(20, 0, 0)", "move(205, 0, 0)");
    for (const person of [ana, bea]) await expect.poll(() => person.text).toBe(further);
    await ana.page.keyboard.press("Enter");
    for (const person of [ana, bea]) await expect.poll(() => person.text).toBe(further);
    await expect(ana.properties.getByRole("heading")).toHaveText("top");
    await ana.undo.click();
    for (const person of [ana, bea]) await expect.poll(() => person.text).toBe(`${TABLE}wide = 5\n`);
  });
}

test("a friend watches Claude build, and can write in the meantime", async ({ browser, claude }) => {
  claude.willAnswer(
    { blocks: [{ tool: "edit_script", input: { old_text: "leg = cyl(5, 57)\n", new_text: "leg = cyl(5, 57)\nfoot = cyl(9, 3)\ncap = cyl(7, 2, z0=57)\n" } }], holdAfter: "cap = cyl(7" },
    { blocks: [{ text: "Feet and caps." }] },
  );
  const { ana, bo } = await together(browser);
  await ana.ask("Feet and caps");
  await ana.giveKey();
  await claude.held;

  // The finished line is a part for both, before Claude is done.
  await expect(bo.partNames).toHaveText(["foot", "leg", "top"]);
  await expect(bo.scriptError).toBeHidden();
  await bo.writeAtEndOf("top = box", " | move(0, 0, 9)");
  await expect(ana.script).toContainText("move(0, 0, 9)");

  claude.resume();
  await expect(ana.conversation).toContainText("Feet and caps.");
  await expect(bo.partNames).toHaveText(["cap", "foot", "leg", "top"]);
  await expect(ana.script).toContainText("move(0, 0, 9)");
  await same(ana, bo);

  await ana.undo.click();
  await expect(bo.partNames).toHaveText(["leg", "top"]);
  await expect(bo.script).toContainText("move(0, 0, 9)");
  await ana.leave();
  await bo.leave();
});

test("what a friend writes stays when the change of the model does not run", async ({ browser, claude }) => {
  claude.willAnswer(
    { blocks: [{ tool: "edit_script", input: { old_text: "leg = cyl(5, 57)\n", new_text: "leg = cylinder_of_doom(5, 57)\nfoot = cyl(9, 3)\n" } }], holdAfter: "foot = cyl(9" },
    { blocks: [{ text: "Better legs." }] },
  );
  const { ana, bo } = await together(browser);
  await ana.ask("Better legs");
  await ana.giveKey();
  await claude.held;
  await bo.writeAtEndOf("top = box", " | move(0, 0, 9)");
  await expect(ana.script).toContainText("move(0, 0, 9)");

  claude.resume();
  await expect(ana.conversation).toContainText("Better legs.");
  await expect(ana.send).toBeVisible();
  await expect(ana.script).toContainText("move(0, 0, 9)");
  await expect(ana.scriptError).toContainText("cylinder_of_doom");
  await same(ana, bo);
  await ana.leave();
  await bo.leave();
});

test("a click on a person looks through their eyes, until the camera moves by hand", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana, bo } = await together(browser);
  await bo.faces.click();
  await expect(bo.faces).toHaveAttribute("aria-pressed", "true");

  const look = (guest: Guest) => guest.page.locator("canvas").screenshot();
  const before = await look(bo);
  const { x, y } = await ana.middle();
  await ana.page.mouse.move(x, y);
  await ana.fit("7");
  await expect(async () => expect(before.equals(await look(bo))).toBe(false)).toPass();

  const there = await bo.middle();
  await bo.page.mouse.move(there.x, there.y);
  await bo.page.mouse.wheel(0, 200);
  await expect(bo.faces).toHaveAttribute("aria-pressed", "false");
  await ana.leave();
  await bo.leave();
});

test("a friend is asked for the file of the scene, also one who can only look, and can add no other", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana, bo } = await together(browser);
  await ana.inviteButton.click();
  const link = await ana.copy("view");
  await ana.page.keyboard.press("Escape");
  await drop(ana.page, { name: "logo.svg", body: LOGO });
  await expect(ana.partNames).toHaveText(["leg", "logo", "top"]);
  await expect(ana.notices).toContainText("The others in this scene do not have logo.svg.");
  const before = await ana.text;

  const cy = await Guest.arrive(browser, link);
  for (const guest of [bo, cy]) {
    await expect(guest.scriptError).toContainText("This page does not have logo.svg. Drop it, or choose it here.");
    expect(await filesOnDisk(guest.page)).toEqual([]);
    if (guest === bo) await drop(guest.page, { name: "logo.svg", body: LOGO });
    else {
      // Without a mouse, or on a phone.
      await drop(guest.page, { name: "logo.svg", body: "nope" });
      await expect(guest.scriptError).toContainText(/logo\.svg: .+\. Drop logo\.svg, or choose it here\./);
      const chooser = guest.page.waitForEvent("filechooser");
      await guest.scriptError.press("Enter");
      await (await chooser).setFiles({ name: "logo.svg", mimeType: "image/svg+xml", buffer: Buffer.from(LOGO) });
    }
    await expect(guest.partNames).toHaveText(["leg", "logo", "top"]);
    await expect(guest.scriptError).toBeHidden();
    await expect(guest.conversation.getByRole("alert").or(guest.notices)).toHaveCount(0);
  }
  await drop(cy.page, { name: "sales.csv", body: "Sales\n1\n2\n" });
  await expect(cy.partNames).toHaveText(["leg", "logo", "top"]);
  expect(await ana.text).toBe(before);
  // Only who dropped it on their own page, and has the project, keeps it.
  await expect.poll(() => filesOnDisk(ana.page)).toEqual(["logo.svg"]);
  expect(await filesOnDisk(cy.page)).toEqual([]);
  // A table goes the same way, and each person gives their own.
  await drop(ana.page, { name: "sales.csv", body: "Sales\n1\n2\n" });
  await expect(ana.notices.last()).toContainText("The others in this scene do not have sales.csv.");
  await expect(bo.scriptError).toContainText("This page does not have sales.csv. Drop it, or choose it here.");
  await drop(bo.page, { name: "sales.csv", body: "Sales\n1\n2\n" });
  await expect(bo.scriptError).toBeHidden();
  await expect(bo.partNames).toHaveText(["leg", "logo", "top"]);
  await Promise.all([ana, bo, cy].map((guest) => guest.leave()));
});

for (const access of ["edit", "view"] as const) test(`whoever opens the link to ${access} in a second tab has the file of the first one`, async ({ browser, claude }) => {
  claude.willAnswer();
  const ana = await alone(browser);
  await drop(ana.page, { name: "logo.svg", body: LOGO });
  await expect(ana.partNames).toHaveText(["a", "logo"]);
  await expect.poll(() => filesOnDisk(ana.page)).toEqual(["logo.svg"]);
  await ana.invite();
  const second = new Playground(await ana.page.context().newPage());
  await second.page.goto(await ana.copy(access));
  await expect(second.partNames).toHaveText(["a", "logo"]);
  await expect(second.scriptError).toBeHidden();
  await expect(second.page.getByRole("button", { name: "Edit a copy" })).toHaveCount(access === "view" ? 1 : 0);
  await ana.leave();
});

test("the name of a friend covers no text of the script and moves none", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana, bo } = await together(browser);
  // As long as a name can be. There is no room for it after the second line.
  await bo.inviteButton.click();
  await bo.invitation.getByLabel("Your name").fill("Bartholomew Featherstone");
  await bo.page.keyboard.press("Escape");
  await expect(ana.faces).toHaveAccessibleName(/Bartholomew Featherstone/);
  await ana.page.mouse.move(5, 5);
  /** The page when it is the same twice, because a slow computer draws what arrives a little later. */
  const seen = async () => {
    let last = Picture.read(await ana.page.screenshot());
    await expect(async () => {
      const before = last;
      last = Picture.read(await ana.page.screenshot());
      expect(last.unlike(before)).toEqual([]);
    }).toPass();
    return last;
  };
  /** Where each line is on the page, and where its letters are. */
  const lines = await ana.page.locator(".cm-line").evaluateAll((lines) =>
    lines.map((line) => {
      const range = document.createRange();
      range.selectNodeContents(line);
      const { left, right, top, bottom } = range.getBoundingClientRect();
      return { text: line.textContent!, left, right, top, bottom };
    }),
  );
  const rows = () => ana.page.locator(".cm-line").evaluateAll((lines) => lines.map((line) => [line.getBoundingClientRect().top, line.getBoundingClientRect().height]));
  const [alone, still] = [await seen(), await rows()];
  for (const [start, key] of [["units", "Home"], ["top = box", "Home"], ["leg = cyl", "Home"], ["leg = cyl", "End"], ["top = box", "End"]]) {
    await bo.page.locator(".cm-line", { hasText: start }).click();
    await bo.page.keyboard.press(key);
    const { left, right } = lines.find(({ text }) => text.startsWith(start))!;
    const place = key === "Home" ? left : right;
    const caret = ana.page.locator(".cm-line", { hasText: start }).locator(".caret");
    // The click came before the key, and put it somewhere else on the same line.
    await expect.poll(async () => Math.abs(((await caret.boundingBox())?.x ?? 0) - place), `${start}, ${key}`).toBeLessThan(3);
    const changed = (await seen()).unlike(alone);
    // The name is there, and only the line that marks the place may touch a letter.
    expect(changed.length).toBeGreaterThan(200);
    const covered = changed.filter(([x, y]) => Math.abs(x - place) > 3 && lines.some(({ left, right, top, bottom }) => x >= left && x < right && y >= top && y < bottom));
    expect(await rows(), `${start}, ${key}`).toEqual(still);
    expect(covered, `${start}, ${key}`).toEqual([]);
  }
  expect(await ana.page.locator(".cm-scroller").evaluate((script) => script.scrollWidth - script.clientWidth)).toBe(0);
  await ana.leave();
  await bo.leave();
});

test("the link to look shows every change and lets nobody write", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana, bo } = await together(browser);
  await ana.inviteButton.click();
  const link = await ana.copy("view");
  await ana.page.keyboard.press("Escape");
  const cy = await Guest.arrive(browser, link);
  await expect(cy.partNames).toHaveText(["leg", "top"]);
  await expect(cy.faces).toHaveCount(2);

  await cy.script.click();
  await cy.page.keyboard.type("nothing");
  await expect(cy.message).toHaveCount(0);
  await cy.parts.getByRole("button", { name: "leg", exact: true }).click();
  await expect(cy.properties.getByRole("spinbutton")).toHaveCount(0);
  await cy.inviteButton.click();
  await expect(cy.invitation.getByRole("button", { name: "Copy link, can edit" })).toHaveCount(0);
  await cy.page.keyboard.press("Escape");
  await ana.writeAtEndOf("leg = cyl", " | move(1, 2, 3)");
  await expect(cy.script).toContainText("move(1, 2, 3)");
  await expect(ana.script).not.toContainText("nothing");

  // A copy is their own, and the others never see what happens to it.
  await cy.page.getByRole("button", { name: "Edit a copy" }).click();
  await expect(cy.faces).toHaveCount(0);
  expect(new URL(cy.page.url()).hash).toBe("");
  await cy.writeAtEndOf("leg = cyl", " | scale(2)");
  await expect(cy.script).toContainText("scale(2)");
  await expect(ana.faces).toHaveCount(1);
  await expect(ana.script).not.toContainText("scale");
  await Promise.all([ana, bo, cy].map((guest) => guest.leave()));
});

test("every button of the bar is within reach on a phone, with friends in the scene and without a connection", async ({ browser, baseURL, claude }) => {
  claude.willAnswer();
  const ana = await Guest.arrive(browser, await toLink(TABLE, "http://localhost:4174/"), { width: 390, height: 844 });
  await expect(ana.page.getByText("2 parts")).toBeVisible();
  const shared = await ana.invite();
  await ana.page.keyboard.press("Escape");
  const friends: Guest[] = [];
  // One after the other: without a graphics card, four pages that start together take the whole machine.
  for (let i = 1; i <= 4; i++) {
    friends.push(await Guest.arrive(browser, shared, SMALL));
    await expect(ana.faces).toHaveCount(i);
  }
  const isInReach = async () => {
    const buttons = ana.page.getByRole("banner").getByRole("button");
    for (const button of await buttons.all()) {
      const box = await button.boundingBox();
      if (box) expect(box.x + box.width).toBeLessThanOrEqual(390);
    }
    // Nothing lies over the mark of the site.
    const [name, first] = [await ana.page.locator("h1 img").boundingBox(), await buttons.first().boundingBox()];
    expect(name!.x + name!.width).toBeLessThanOrEqual(first!.x);
  };
  await isInReach();
  await ana.cut();
  await expect(ana.page.getByText("Reconnecting")).toBeVisible();
  await isInReach();
  // As many as a scene takes: some look, and then the others come to edit.
  ana.mend();
  await expect(ana.page.getByText("Reconnecting")).toHaveCount(0);
  const edit = fromHash(new URL(shared).hash)!;
  const crowd: Stranger[] = [];
  for (const [key, count] of [[await toView(edit), 7], [edit, 7]] as const) {
    const more = Array.from({ length: count }, () => new Stranger(baseURL!, key));
    await Promise.all(more.map((one) => one.appear("Guest")));
    crowd.push(...more);
  }
  await expect(ana.page.getByText("+15")).toBeVisible();
  await isInReach();
  for (const one of crowd) one.leave();
  for (const one of [ana, ...friends]) await one.leave();
});

for (const how of ["drops", "goes silent"] as const) {
  test(`when the connection ${how}, nothing that anyone wrote is lost`, async ({ browser, claude }) => {
    claude.willAnswer();
    const { ana, bo } = await together(browser);
    if (how === "drops") await bo.cut();
    else bo.mute();
    await bo.writeAtEndOf("leg = cyl", " | move(7, 7, 7)");
    await ana.writeAtEndOf("top = box", ' | mat("oak")');
    await expect(bo.script).toContainText("move(7, 7, 7)");
    bo.mend();
    await expect(ana.script).toContainText("move(7, 7, 7)");
    await expect(bo.script).toContainText('mat("oak")');
    await same(ana, bo);
    await expect(ana.faces).toHaveCount(1);
    expect(bo.connections).toBeGreaterThan(1);
    await ana.leave();
    await bo.leave();
  });
}

test("a page that is turned away because of its network says so once, keeps what is written and comes back", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana, bo } = await together(browser);
  await bo.turnAway("");
  const sentence = bo.page.getByText("Too much came from your network. This page keeps your changes and tries again every minute.");
  await expect(sentence).toBeVisible();
  await expect(bo.page.getByText("Reconnecting")).toBeVisible();
  const { connections } = bo;
  await bo.writeAtEndOf("leg = cyl", " | move(40, 20, 0)");
  await ana.writeAtEndOf("top = box", " | move(0, 0, 5)");
  // A page that lost its connection for another reason would have tried again by now.
  await bo.page.waitForTimeout(3000);
  expect(bo.connections).toBe(connections);

  // Its next try is too early.
  await bo.page.evaluate(() => void dispatchEvent(new Event("online")));
  await expect.poll(() => bo.connections).toBe(connections + 1);
  await expect(sentence).toHaveCount(1);

  await bo.letIn();
  await expect(bo.page.getByText("Reconnecting")).toHaveCount(0);
  await expect(sentence).toHaveCount(0);
  for (const one of [ana, bo]) await expect(one.script).toContainText("top = box(120, 80, 6, at=(0, 0, 60)) | move(0, 0, 5)");
  await expect(ana.script).toContainText("leg = cyl(5, 57) | move(40, 20, 0)");
  await same(ana, bo);
});

test("at the limit of the day whoever opens a link and wrote nothing reads when the scene opens", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana, bo } = await together(browser);
  await ana.writeAtEndOf("top = box", " | move(0, 0, 5)");
  await expect(bo.script).toContainText("move(0, 0, 5)");
  await bo.turnAway(DAY);
  await bo.page.reload();
  await expect(bo.page.getByText("Shared scenes have reached their limit for today.")).toHaveText(/ for today\. This page opens the scene (tomorrow )?after \d+:00 [AP]M\.$/);
  await expect(bo.page.getByText(/^(Offline|Reconnecting)$/)).toHaveCount(0);
});

for (const isReloaded of [false, true])
  test(`after the limit of the day a page that ${isReloaded ? "was reloaded meanwhile" : "stayed open"} comes back with what was written alone`, async ({ browser, claude }) => {
    claude.willAnswer();
    const { ana, bo } = await together(browser);
    // The day of this page ends in some seconds.
    const end = Date.now() + (isReloaded ? 20_000 : 12_000);
    const nearTheEnd = (end: number) => {
      const real = Date.now.bind(Date);
      const shift = 86_400_000 - (end % 86_400_000);
      Date.now = () => real() + shift;
      Math.random = () => 0;
    };
    await bo.page.evaluate(nearTheEnd, end);
    await bo.page.addInitScript(nearTheEnd, end);
    await bo.turnAway(DAY);
    const sentence = bo.page.getByText("Shared scenes have reached their limit for today.");
    await expect(sentence).toHaveText(/ This page has your changes, and it connects again (tomorrow )?after \d+:00 [AP]M\.$/);
    await expect(bo.page.getByText("Offline", { exact: true })).toBeVisible();
    await expect(bo.page.getByText("Reconnecting")).toHaveCount(0);
    await bo.writeAtEndOf("leg = cyl", " | move(40, 20, 0)");
    await ana.writeAtEndOf("top = box", " | move(0, 0, 5)");
    if (isReloaded) {
      await bo.page.waitForTimeout(500);
      await bo.page.reload();
      await expect(sentence).toHaveText(/ for today\. Your changes are kept, and this page opens the scene (tomorrow )?after \d+:00 [AP]M\.$/);
      await bo.page.waitForTimeout(6000);
      await expect(bo.page.getByText("Opening the shared scene")).toHaveCount(0);
    }
    const { connections } = bo;
    await bo.page.evaluate(() => void dispatchEvent(new Event("online")));
    await bo.page.waitForTimeout(1500);
    expect(bo.connections).toBe(connections);
    bo.refused = null;
    await expect(sentence).toHaveCount(0, { timeout: 30_000 });
    expect(Date.now()).toBeGreaterThanOrEqual(end);
    await expect(bo.page.getByText(/^(Offline|Reconnecting)$/)).toHaveCount(0);
    await expect(ana.script).toContainText("leg = cyl(5, 57) | move(40, 20, 0)");
    for (const one of [ana, bo]) await expect(one.script).toContainText("top = box(120, 80, 6, at=(0, 0, 60)) | move(0, 0, 5)");
    await same(ana, bo);
  });

for (const when of ["after the page said that it is not saved", "at once"] as const) {
  test(`what the store never got is back in the scene when its writer, who left ${when}, opens the link again`, async ({ browser, claude }) => {
    claude.willAnswer();
    const { ana, bo, link } = await together(browser);
    const sentence = bo.page.getByText("This shared scene cannot be saved right now. This browser keeps a copy, and puts it back in the scene when you open the link again.");
    bo.loseChanges();
    await bo.writeAtEndOf("leg = cyl", " | move(7, 7, 7)");
    if (when !== "at once") {
      await expect(bo.page.getByText("Not saved")).toHaveCount(0);
      bo.sayNotSaved();
      await expect(sentence).toBeVisible();
      await expect(bo.page.getByText("Not saved")).toBeVisible();
    }
    await bo.page.goto("about:blank");
    await expect(ana.faces).toHaveCount(0);
    await ana.writeAtEndOf("top = box", ' | mat("oak")');
    await expect(ana.script).not.toContainText("move(7, 7, 7)");

    await bo.page.goto(link);
    for (const one of [ana, bo]) await expect(one.script).toContainText("leg = cyl(5, 57) | move(7, 7, 7)");
    await expect(bo.script).toContainText('mat("oak")');
    await same(ana, bo);
    await expect(bo.page.getByText("Not saved")).toHaveCount(0);
    await expect(sentence).toHaveCount(0);
  });
}

test("who only looks at a scene that cannot be saved has a copy under Projects", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana } = await together(browser);
  await ana.inviteButton.click();
  const cleo = await Guest.arrive(browser, await ana.copy("view"));
  await expect(cleo.partNames).toHaveText(["leg", "top"]);
  await ana.page.keyboard.press("Escape");
  await ana.writeAtEndOf("leg = cyl", " | move(7, 7, 7)");
  await expect(cleo.script).toContainText("move(7, 7, 7)");
  cleo.sayNotSaved();
  await expect(cleo.page.getByText("This shared scene cannot be saved right now. This browser keeps a copy under Projects.")).toBeVisible();
  await cleo.page.goto("/");
  await expect(cleo.script).toContainText("leg = cyl(5, 57) | move(7, 7, 7)");
});

test("whoever can edit deletes the scene for everyone, after a second click, and each one keeps a copy", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana, bo, link } = await together(browser);
  const eva = await Guest.arrive(browser, link);
  await expect(eva.partNames).toHaveText(["leg", "top"]);
  await expect(ana.faces).toHaveCount(2);
  await bo.inviteButton.click();
  await bo.invitation.getByRole("button", { name: "Delete" }).click();
  await bo.page.keyboard.press("Escape");
  // One click is not enough, and the menu forgets it.
  await bo.inviteButton.click();
  await bo.invitation.getByRole("button", { name: "Delete" }).click();
  await expect(ana.faces).toHaveCount(2);
  // On its own, not as the second half of a double click.
  await bo.page.waitForTimeout(600);
  await bo.invitation.getByRole("button", { name: "Delete for everyone" }).click();

  for (const person of [ana, bo, eva]) {
    await expect(person.conversation).toContainText("The shared scene was deleted. You now work on a copy of your own.");
    await expect(person.faces).toHaveCount(0);
    await expect(person.invitation).toBeHidden();
    expect(person.page.url()).not.toContain("#");
    await expect(person.partNames).toHaveText(["leg", "top"]);
  }
  await ana.writeAtEndOf("leg = ", " | move(9, 0, 0)");
  await expect(ana.script).toContainText("move(9, 0, 0)");

  const late = await Guest.arrive(browser, link);
  await expect(late.conversation).toContainText("This shared scene does not exist.");
  for (const person of [ana, bo, eva, late]) await person.leave();
});

test("a double click on Delete deletes nothing, and the keyboard can delete", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana, bo } = await together(browser);
  await ana.inviteButton.click();
  await ana.invitation.getByRole("button", { name: "Delete" }).dblclick();
  await expect(ana.invitation.getByRole("button", { name: "Delete for everyone" })).toBeEnabled();
  await ana.page.waitForTimeout(1000);
  await expect(bo.faces).toHaveCount(1);
  await ana.page.keyboard.press("Escape");

  await ana.inviteButton.click();
  await ana.invitation.getByRole("button", { name: "Delete" }).focus();
  await ana.page.keyboard.press("Enter");
  await expect(ana.invitation.getByRole("button", { name: "Delete for everyone" })).toBeFocused();
  await ana.page.keyboard.press("Enter");
  await expect(bo.conversation).toContainText("The shared scene was deleted.");
  for (const person of [ana, bo]) await person.leave();
});

test("someone who can only look has no way to delete the scene", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana, bo } = await together(browser);
  await ana.inviteButton.click();
  const eva = await Guest.arrive(browser, await ana.copy("view"));
  await eva.inviteButton.click();
  await expect(eva.invitation.getByRole("button", { name: "Leave" })).toBeVisible();
  await expect(eva.invitation.getByRole("button", { name: "Delete" })).toHaveCount(0);
  for (const person of [ana, bo, eva]) await person.leave();
});

test("a scene that could not be deleted says so, and is still there", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana, bo } = await together(browser);
  ana.mute();
  await ana.inviteButton.click();
  await ana.invitation.getByRole("button", { name: "Delete" }).click();
  await ana.page.waitForTimeout(600);
  await ana.invitation.getByRole("button", { name: "Delete for everyone" }).click();
  await expect(ana.invitation.getByRole("alert")).toHaveText("The scene was not deleted. Try again.");
  await expect(bo.partNames).toHaveText(["leg", "top"]);
  await expect(bo.inviteButton).toBeVisible();
  for (const person of [ana, bo]) await person.leave();
});

test("a reload comes back to the same scene, also when nobody was left in it", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana, bo } = await together(browser);
  await ana.writeAtEndOf("leg = cyl", " | move(8, 8, 8)");
  await expect(bo.script).toContainText("move(8, 8, 8)");
  await bo.leave();
  await ana.page.reload();
  await expect(ana.script).toContainText("move(8, 8, 8)");
  await expect(ana.partNames).toHaveText(["leg", "top"]);
  await expect(ana.faces).toHaveCount(0);
  await ana.leave();
});

test("the code of the scene is in no address that leaves the browser", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana, bo, link } = await together(browser);
  const code = new URL(link).hash.split("=")[1]!;
  expect(code).toMatch(/^[\w-]{22}$/);
  await bo.page.reload();
  await expect(bo.partNames).toHaveText(["leg", "top"]);
  for (const guest of [ana, bo]) {
    expect(guest.addresses.some((address) => address.endsWith("/api/rooms/live"))).toBe(true);
    expect(guest.addresses.filter((address) => address.includes(code))).toEqual([]);
  }
  await ana.leave();
  await bo.leave();
});

test("no other site can open a connection to the rooms", async ({ baseURL }) => {
  const open = (origin?: string) =>
    new Promise<number | undefined>((resolve, reject) => {
      const headers = { connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": "AAAAAAAAAAAAAAAAAAAAAA==", ...(origin && { origin }) };
      get(`${baseURL}/api/rooms/live`, { headers }, ({ statusCode }) => resolve(statusCode))
        .on("upgrade", (_, socket) => (socket.destroy(), resolve(101)))
        .on("error", reject);
    });
  expect(await open(baseURL)).toBe(101);
  expect(await open("https://example.com")).toBe(403);
  expect(await open()).toBe(403);
});

test("a tab that nobody looks at leaves the scene, and has everything when the person is back", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana, bo } = await together(browser);
  await bo.page.clock.install();
  await bo.look(true);
  await bo.page.clock.fastForward(19_000);
  await expect(ana.faces).toHaveCount(1);
  await bo.page.clock.fastForward(2_000);
  await expect(ana.faces).toHaveCount(0);
  await ana.writeAtEndOf("leg = cyl", " | move(9, 9, 9)");
  await expect(bo.script).not.toContainText("move(9, 9, 9)");
  await bo.look(false);
  await expect(bo.script).toContainText("move(9, 9, 9)");
  await expect(ana.faces).toHaveCount(1);
  await ana.leave();
  await bo.leave();
});

test("whoever invites and looks at another tab at once leaves the scene too", async ({ browser, claude }) => {
  claude.willAnswer();
  const ana = await alone(browser);
  await ana.page.clock.install();
  await ana.look(true);
  await ana.inviteButton.click();
  const bo = await Guest.arrive(browser, await ana.copy("edit"));
  await expect(bo.faces).toHaveCount(1);
  await ana.page.clock.fastForward(21_000);
  await expect(bo.faces).toHaveCount(0);
  await ana.look(false);
  await expect(bo.faces).toHaveCount(1);
  await ana.leave();
  await bo.leave();
});

test("a link to a scene that does not exist says so, and the page works", async ({ browser, claude }) => {
  claude.willAnswer();
  const guest = await Guest.arrive(browser, `/#edit=${"A".repeat(22)}`);
  await expect(guest.conversation.getByRole("alert")).toHaveText("This shared scene does not exist.");
  await expect(guest.parts).toHaveCount(5);
  await guest.replaceScript(TABLE);
  await expect(guest.partNames).toHaveText(["leg", "top"]);
  await guest.leave();
});

test("whoever made a shared scene finds the way back into it, and to their copy when it is gone", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana, bo } = await together(browser);
  await ana.page.goto("about:blank");
  await bo.writeAtEndOf("leg = cyl", " | move(40, 20, 0)");
  // Without the link in the address.
  await ana.page.goto("/");
  await expect(ana.script).toContainText("move(40, 20, 0)");
  await expect(ana.page).toHaveURL(/#edit=/);
  await expect(ana.faces).toHaveCount(1);

  await ana.page.goto("about:blank");
  await bo.inviteButton.click();
  await bo.invitation.getByRole("button", { name: "Delete" }).click();
  await bo.invitation.getByRole("button", { name: "Delete for everyone" }).click();
  await expect(bo.inviteButton).toBeEnabled();
  await ana.page.goto("/");
  await expect(ana.conversation).toContainText("This shared scene does not exist.");
  await expect(ana.partNames).toHaveText(["leg", "top"]);
  await expect(ana.script).toContainText("move(40, 20, 0)");
  await expect(ana.page).toHaveURL(/\/$/);
  for (const guest of [ana, bo]) await guest.leave();
});

test("a friend who only looks keeps nothing, and one who changes something keeps it", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana, bo } = await together(browser);
  const projects = (guest: Guest) =>
    guest.page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const request = indexedDB.open("alchemesh");
          request.onsuccess = () => {
            const count = request.result.transaction("projects").objectStore("projects").count();
            count.onsuccess = () => resolve(count.result);
          };
        }),
    );
  await ana.writeAtEndOf("leg = cyl", " | move(40, 20, 0)");
  await expect(bo.script).toContainText("move(40, 20, 0)");
  expect(await projects(ana)).toBe(1);
  expect(await projects(bo)).toBe(0);
  await bo.writeAtEndOf("top = box", " | move(0, 0, 5)");
  await expect(ana.script).toContainText("move(0, 0, 5)");
  await expect.poll(() => projects(bo)).toBe(1);
  for (const guest of [ana, bo]) await guest.leave();
});

/** The earlier versions of the project that a guest has open. */
async function versionsOf({ page }: Guest) {
  await page.getByRole("button", { name: /^Projects: / }).click();
  const list = page.getByRole("dialog", { name: "Projects" });
  await list.getByRole("tab", { name: "Versions" }).click();
  await list.getByRole("listitem").first().waitFor();
  return list;
}

test("whoever empties the scene of a friend takes nothing for good: the friend goes back, for both", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana, bo } = await together(browser);
  await ana.writeAtEndOf("leg = cyl", " | move(40, 20, 0)");
  await expect(bo.script).toContainText("move(40, 20, 0)");
  // Long enough for a version of it.
  await ana.page.waitForTimeout(3000);
  await bo.replaceScript("");
  await expect(ana.parts).toHaveCount(0);
  const list = await versionsOf(ana);
  await list.getByRole("button", { name: /^Go back to/ }).first().click();
  for (const guest of [ana, bo]) await expect(guest.partNames).toHaveText(["leg", "top"]);
  await same(ana, bo);
  for (const guest of [ana, bo]) await guest.leave();
});

test("going back is one change for both, and leaves what a friend writes at the same moment", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana, bo } = await together(browser);
  await ana.page.waitForTimeout(3000);
  await ana.writeAtEndOf("leg = cyl", " | move(40, 20, 0)");
  await expect(bo.script).toContainText("move(40, 20, 0)");
  // What Bo writes now is still on its way when Ana goes back.
  const arrive = bo.holdBack();
  await bo.writeAtEndOf("top = box", " | move(0, 0, 5)");
  const list = await versionsOf(ana);
  await list.getByRole("button", { name: /^Go back to/ }).first().click();
  await expect(ana.script).not.toContainText("move(40, 20, 0)");
  arrive();
  await expect(ana.script).toContainText("move(0, 0, 5)");
  await expect(bo.script).not.toContainText("move(40, 20, 0)");
  await same(ana, bo);
  await ana.page.getByRole("button", { name: "Undo" }).click();
  for (const guest of [ana, bo]) {
    await expect(guest.script).toContainText("move(40, 20, 0)");
    await expect(guest.script).toContainText("move(0, 0, 5)");
  }
  for (const guest of [ana, bo]) await guest.leave();
});

test("someone who can only look sees no versions", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana } = await together(browser);
  await ana.inviteButton.click();
  const cy = await Guest.arrive(browser, await ana.copy("view"));
  await expect(cy.partNames).toHaveText(["leg", "top"]);
  await cy.page.getByRole("button", { name: /^Projects: / }).click();
  const list = cy.page.getByRole("dialog", { name: "Projects" });
  await expect(list.getByRole("button", { name: "New project" })).toBeVisible();
  await expect(list.getByRole("tab")).toHaveCount(0);
  for (const guest of [ana, cy]) await guest.leave();
});

test("a person chooses a name, and keeps it", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana, bo } = await together(browser);
  await bo.inviteButton.click();
  await bo.invitation.getByLabel("Your name").fill("Bo Li");
  await bo.page.keyboard.press("Enter");
  await expect(ana.faces).toHaveAttribute("aria-label", "Follow Bo Li");
  await expect(ana.faces).toHaveText("BL");
  await bo.page.reload();
  await expect(ana.faces).toHaveAttribute("aria-label", "Follow Bo Li");
  await ana.leave();
  await bo.leave();
});

test("a phone has the invitation and the people", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana, link } = await together(browser);
  const phone = await Guest.arrive(browser, link, { width: 390, height: 844 });
  await expect(phone.faces).toHaveCount(2);
  await phone.inviteButton.click();
  await expect(phone.invitation.getByLabel("Your name")).toBeInViewport();
  expect(await phone.page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  expect(await phone.invitation.evaluate((menu) => [...menu.querySelectorAll("*")].filter((piece) => piece.scrollWidth > piece.clientWidth && piece.clientWidth > 0).length)).toBe(0);
  await ana.leave();
  await phone.leave();
});

test("a site without shared scenes offers no invitation", async ({ browser, claude }) => {
  claude.willAnswer();
  const guest = await Guest.outside(browser);
  const asked = guest.page.waitForResponse(/\/api\/rooms$/);
  await guest.page.goto(`http://localhost:${TRIAL_PORT}/`);
  await (await asked).finished();
  await expect(guest.parts).toHaveCount(5);
  await expect(guest.inviteButton).toHaveCount(0);
  await expect(guest.page.getByRole("button", { name: "Copy link" })).toBeVisible();
  await guest.leave();
});

test("what a friend makes has no limit of time here, because their computer may be faster", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana, bo } = await together(browser);
  await bo.page.clock.install();
  // It is still calculating when the clock jumps. How long it takes after that is up to the machine, which runs another test beside this one.
  await ana.replaceScript("plate = box(20, 20, 1) | cut(cyl(0.3, 3, segs=96), at=[(i % 20 - 9.5, i // 20 - 9.5, 0) for i in range(200)])\n");
  await expect(bo.script).toContainText("plate =");
  await bo.page.clock.fastForward(1500);
  await expect(bo.stopCalculating).toBeVisible();
  await bo.page.clock.fastForward(90_000);
  await expect(bo.partNames).toHaveText(["plate"], { timeout: 90_000 });
  await expect(bo.waiting).toBeHidden();
  await ana.leave();
  await bo.leave();
});

test("a slow line that a friend corrects does not keep the old scene here", async ({ browser, claude }) => {
  claude.willAnswer();
  const { ana, bo } = await together(browser);
  await ana.replaceScript("a = box(1, 1, 1)\n");
  await expect(bo.partNames).toHaveText(["a"]);
  await bo.page.clock.install();
  await ana.replaceScript(`a = box(1, 1, 1)\n${ENDLESS}`);
  await expect(bo.script).toContainText("slow =");
  await bo.page.clock.fastForward(1500);
  await expect(bo.stopCalculating).toBeVisible();

  await ana.replaceScript("a = box(1, 1, 1)\nb = box(2, 2, 2, at=(3, 0, 0))\n");
  await expect(bo.script).not.toContainText("slow =");
  await bo.page.clock.fastForward(1000);
  await bo.page.clock.fastForward(20_000);
  await expect(bo.partNames).toHaveText(["a", "b"]);
  await expect(bo.waiting).toBeHidden();
  await ana.leave();
  await bo.leave();
});

for (const [where, keys, comment] of [
  ["above it", ["ControlOrMeta+Home"], "# nice\n"],
  ["at the end of it", ["ControlOrMeta+End", "ArrowLeft"], "  # nice"],
] as const) test(`a comment of a friend does not keep the model waiting for its slow line, ${where}`, async ({ browser, claude }) => {
  claude.willAnswer({ blocks: [{ tool: "write_script", input: { script: ENDLESS } }] }, { blocks: [{ tool: "check", input: { part: "" } }] }, { blocks: [{ text: "Checked." }] });
  const { ana, bo } = await together(browser);
  await ana.replaceScript("a = box(1, 1, 1)\n");
  await expect(bo.partNames).toHaveText(["a"]);
  await ana.page.clock.install();
  await ana.ask("Many spheres");
  await ana.giveKey();
  // Her clock stays behind while the model writes, or the server ends a connection that sends too fast.
  await expect(bo.script).toContainText("for k in range(100)]");
  await expect(ana.stopCalculating).toBeVisible();

  await bo.script.click();
  for (const key of keys) await bo.page.keyboard.press(key);
  await bo.page.keyboard.insertText(comment);
  await expect(ana.script).toContainText("# nice");
  // Once for the script and once for the one with the comment, which starts when its new engine is there.
  await expect(async () => {
    await ana.page.clock.fastForward(20_000);
    await expect(ana.conversation).toContainText("Checked.", { timeout: 2000 });
  }).toPass({ timeout: 30_000 });
  await ana.leave();
  await bo.leave();
});

test("a friend keeps the scene too while the model writes numbers, and gets an empty one when the script ends like that", async ({ browser, claude }) => {
  const start = 'units("mm")\nwide = 900\ndeep = 400\n';
  claude.willAnswer({ blocks: [{ tool: "write_script", input: { script: `${start}tall = 700\n` } }], holdAfter: "tall = 7" }, { blocks: [{ text: "Only the sizes." }] });
  const { ana, bo } = await together(browser);
  await ana.ask("Take everything away and keep the sizes");
  await ana.giveKey();
  await claude.held;
  await expect(bo.script).toContainText("deep = 400");
  for (const person of [ana, bo]) {
    await expect(person.page.locator(".stats")).toContainText("Scene before this change");
    await expect(person.partNames).toHaveText(["leg", "top"]);
  }
  claude.resume();
  await expect(ana.conversation).toContainText("Only the sizes.");
  for (const person of [ana, bo]) {
    await expect(person.parts).toHaveCount(0);
    await expect(person.page.locator(".stats")).toHaveText(/^0 parts/);
  }
  await ana.leave();
  await bo.leave();
});

/** Two people at one table, each with the top chosen and the pointer over the view. */
async function twoAtTheTop(browser: Browser, table = TABLE): Promise<[ana: Guest, bea: Guest]> {
  const ana = await Guest.outside(browser);
  await ana.page.goto("/");
  await ana.work(table, "top");
  const bea = await Guest.arrive(browser, await ana.invite());
  await expect(bea.faces).toHaveCount(1);
  await ana.page.keyboard.press("Escape");
  await bea.parts.getByRole("button", { name: "top", exact: true }).click();
  await expect(bea.properties).toBeVisible();
  const { x, y } = await bea.middle();
  await bea.page.mouse.move(x, y);
  return [ana, bea];
}
const bothHave = async (people: Guest[], text: string) => {
  for (const person of people) await expect.poll(() => person.text).toBe(text);
};
/** The picker of the system is open, and the pointer goes over these colours. */
const passOver = (guest: Guest, colors: string[]) =>
  guest.properties.getByLabel("Color").evaluate(async (input: HTMLInputElement, all) => {
    for (const value of all) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise(requestAnimationFrame);
    }
  }, colors);
const letGoOf = (guest: Guest) => guest.properties.getByLabel("Color").evaluate((input) => void input.dispatchEvent(new Event("change", { bubbles: true })));

const topIs = (guest: Guest, color: string) => expect(guest.parts.filter({ hasText: "top" }).locator(".swatch")).toHaveCSS("background-color", color);
const BLUE = "rgb(32, 64, 208)";

test("a friend sees the colour that somebody drags, and both have the last one", async ({ browser }) => {
  const [ana, bea] = await twoAtTheTop(browser);
  await passOver(ana, ["#c03020", "#802080", "#2040d0"]);
  for (const guest of [ana, bea]) await topIs(guest, BLUE);
  // What the friend writes brings a new scene, and the drag goes on in that one.
  await bea.writeAtEndOf("units", "\nball = sphere(4)");
  await expect(ana.partNames).toHaveText(["ball", "leg", "top"]);
  await topIs(ana, BLUE);
  await passOver(ana, ["#802080", "#20c040"]);
  for (const guest of [ana, bea]) await topIs(guest, "rgb(32, 192, 64)");
  await letGoOf(ana);
  const made = TABLE.replace("\n", "\nball = sphere(4)\n");
  const painted = made.replace("60))", "60)) | color(0.125, 0.753, 0.251)");
  for (const guest of [ana, bea]) await expect.poll(() => guest.text).toBe(painted);
  await ana.undo.click();
  for (const guest of [ana, bea]) await expect.poll(() => guest.text).toBe(made);
});

/** What the page says to somebody whose hand cannot take what another one has. */
const isTold = async (guest: Guest, holder: string) => expect(guest.page.locator(".viewport").getByRole("status")).toHaveText(`${holder} is changing this`);
const nameOf = async (seenBy: Guest) => (await seenBy.faces.getAttribute("aria-label"))!.replace("Follow ", "");

for (const [what, before] of [
  ["has a colour", " | color(0.8, 0.8, 0.8)"],
  ["has none", ""],
] as const) {
  test(`two people drag the colour of one part at once, which ${what}: the first one has it until they let go, and each undo takes back their own`, async ({ browser }) => {
    const top = (color: string) => TABLE.replace("60))", `60))${color}`);
    const [ana, bea] = await twoAtTheTop(browser, top(before));
    const name = await nameOf(bea);
    await passOver(ana, ["#c03020", "#802080"]);
    await bothHave([ana, bea], top(" | color(0.502, 0.125, 0.502)"));
    await Promise.all([passOver(bea, ["#00ff00", "#00c000", "#f0f010"]), passOver(ana, ["#c03020", "#10c0f0", "#802080"])]);
    await isTold(bea, name);
    await letGoOf(bea);
    await isTold(bea, name);
    await passOver(ana, ["#2040d0"]);
    await letGoOf(ana);
    const blue = top(" | color(0.125, 0.251, 0.816)");
    await bothHave([ana, bea], blue);
    await expect(async () => {
      await passOver(bea, ["#20c040"]);
      expect(await bea.text).toBe(top(" | color(0.125, 0.753, 0.251)"));
    }).toPass();
    await letGoOf(bea);
    await bothHave([ana, bea], top(" | color(0.125, 0.753, 0.251)"));
    await bea.undo.click();
    await bothHave([ana, bea], blue);
    await ana.undo.click();
    await bothHave([ana, bea], top(before));
  });
}

test("two people click a colour for one part at the same moment: both pages have the same one", async ({ browser }) => {
  const [ana, bea] = await twoAtTheTop(browser);
  const click = async (guest: Guest, color: string) => (await passOver(guest, [color]), await letGoOf(guest));
  for (const [one, two] of [["#c03020", "#20c040"], ["#2040d0", "#f0f010"], ["#802080", "#10c0f0"]]) await Promise.all([click(ana, one), click(bea, two)]);
  await expect.poll(async () => (await ana.text) === (await bea.text)).toBe(true);
  expect(await ana.text).toMatch(/^units\("mm"\)\ntop = box\(120, 80, 6, at=\(0, 0, 60\)\) \| color\([\d.]+, [\d.]+, [\d.]+\)\nleg = cyl\(5, 57\)\n$/);
});

test("somebody loses the connection with a colour in the hand, and the other one can take it", async ({ browser }) => {
  const [ana, bea] = await twoAtTheTop(browser);
  await passOver(ana, ["#c03020", "#802080"]);
  await expect(bea.script).toContainText("color(0.502, 0.125, 0.502");
  await passOver(bea, ["#20c040"]);
  await expect(bea.script).toContainText("color(0.502, 0.125, 0.502");
  await ana.cut();
  await expect(bea.faces).toHaveCount(0);
  await passOver(bea, ["#20c040"]);
  await letGoOf(bea);
  await expect(bea.script).toContainText("color(0.125, 0.753, 0.251)");

  // Ana goes on alone, and comes back with it.
  await passOver(ana, ["#2040d0"]);
  await letGoOf(ana);
  ana.mend();
  await expect(bea.faces).toHaveCount(1);
  await expect.poll(async () => (await ana.text) === (await bea.text)).toBe(true);
  expect(await bea.text).toMatch(/60\)\) \| color\([\d.]+, [\d.]+, [\d.]+\)\nleg/);
  await passOver(bea, ["#f0f010"]);
  await letGoOf(bea);
  await bothHave([ana, bea], TABLE.replace("60))", "60)) | color(0.941, 0.941, 0.063)"));
});

test("somebody closes a picker that was refused after the other one took the colour back: the part stays without one", async ({ browser }) => {
  const [ana, bea] = await twoAtTheTop(browser);
  const name = await nameOf(bea);
  await passOver(ana, ["#c03020"]);
  await expect(bea.script).toContainText("color(");
  await passOver(bea, ["#20c040"]);
  await isTold(bea, name);
  await letGoOf(ana);
  await ana.undo.click();
  await bothHave([ana, bea], TABLE);
  await letGoOf(bea);
  // What Bea writes next comes after anything that the picker wrote.
  await bea.writeAtEndOf("units", "\nball = sphere(4)");
  await bothHave([ana, bea], TABLE.replace("\n", "\nball = sphere(4)\n"));
});

test("somebody leaves with a number in the hand, and the other one can take it", async ({ browser }) => {
  const [ana, bea] = await twoAtTheTop(browser);
  for (const person of [ana, bea]) await person.parts.getByRole("button", { name: "leg", exact: true }).click();
  await scrub(ana, "radius", 21);
  await expect(bea.script).toContainText("cyl(12, 57)");
  await ana.leave();
  await expect(bea.faces).toHaveCount(0);
  await scrub(bea, "radius", 42);
  await bea.page.mouse.up();
  await expect.poll(() => bea.text).toMatch(/cyl\((?!12,)\d+, 57\)/);
});

/** Holds the number and takes it this many pixels to the side. */
async function scrub(guest: Guest, label: string, across: number): Promise<(across: number) => Promise<void>> {
  const { x, y, width, height } = (await guest.properties.getByRole("textbox", { name: label }).boundingBox())!;
  const [left, middle] = [x + width / 2, y + height / 2];
  await guest.page.mouse.move(left, middle);
  await guest.page.mouse.down();
  const to = (across: number) => guest.page.mouse.move(left + across, middle, { steps: 6 });
  await to(across);
  return to;
}
const LEG = (radius: string, height = "57") => TABLE.replace("cyl(5, 57)", `cyl(${radius}, ${height})`);

test("two people drag one number at once: the first one has it until they let go, and each undo takes back their own", async ({ browser }) => {
  const [ana, bea] = await twoAtTheTop(browser);
  const name = await nameOf(bea);
  for (const person of [ana, bea]) await person.parts.getByRole("button", { name: "leg", exact: true }).click();
  const goOn = await scrub(ana, "radius", 21);
  await expect(bea.script).toContainText("cyl(12, 57)");
  await scrub(bea, "radius", 42);
  await isTold(bea, name);
  await expect(bea.properties.getByRole("textbox", { name: "radius" })).toHaveValue("12");
  await bea.page.mouse.up();
  await goOn(30);
  await ana.page.mouse.up();
  await bothHave([ana, bea], LEG("15"));
  await expect(async () => {
    await scrub(bea, "radius", 21);
    await bea.page.mouse.up();
    expect(await bea.text).not.toBe(LEG("15"));
  }).toPass();
  const last = await bea.text;
  await bothHave([ana, bea], last);
  await bea.undo.click();
  await bothHave([ana, bea], LEG("15"));
  await ana.undo.click();
  await bothHave([ana, bea], TABLE);
});

for (const [where, across, width] of [["on its way", -9, /^37$/], ["at its least", -100, /^30\.\d$/]] as const)
  test(`somebody types a width that a tube cannot have while a friend has it ${where}: they read who has it, and the limit only after that`, async ({ browser }) => {
    const [ana, bea] = await twoAtTheTop(browser, 'units("mm")\ntop = cyl(20, 30) | cut(cyl(15, 40))\nleg = cyl(5, 57, at=(60, 0, 0))\n');
    const name = await nameOf(bea);
    const field = (guest: Guest) => guest.properties.getByRole("textbox", { name: "Width" });
    const alert = bea.properties.getByRole("alert");
    // Every refusal that the panel had, also for a moment.
    await bea.page.evaluate(() => {
      const said: string[] = Object.assign(window, { said: [] }).said;
      new MutationObserver(() => {
        const words = document.querySelector(".refused")?.textContent;
        if (words) said.push(words);
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    for (const guest of [ana, bea]) await expect(field(guest)).toBeEnabled();
    await scrub(ana, "Width", across);
    await expect(field(ana)).toHaveValue(width);
    const last = await field(ana).inputValue();
    await expect(field(bea)).toHaveValue(last);
    const held = await ana.text;
    await bothHave([ana, bea], held);
    for (const wrong of ["20", "0"]) {
      await field(bea).fill(wrong);
      await bea.page.keyboard.press("Enter");
      await isTold(bea, name);
      await expect(field(bea)).toHaveValue(last);
      await expect(bea.page.getByText("is changing this")).toHaveCount(0);
    }
    expect(await bea.page.evaluate(() => (window as unknown as { said: string[] }).said)).toEqual([]);
    await scrub(bea, "Width", 30);
    await isTold(bea, name);
    await expect(field(bea)).toHaveValue(last);
    await bea.page.mouse.up();
    await bothHave([ana, bea], held);

    await ana.page.mouse.up();
    await expect(async () => {
      await field(bea).fill("20");
      await bea.page.keyboard.press("Enter");
      await expect(alert).toHaveText(/^20\smm is too smallUse 30\.\d$|^The width cannot be 20\smm\. The least is 30\.\d\smm\.$/, { timeout: 2000 });
    }).toPass();
    await bothHave([ana, bea], held);
  });

test("two people drag two numbers of one part at once, and both stay", async ({ browser }) => {
  const [ana, bea] = await twoAtTheTop(browser);
  for (const person of [ana, bea]) await person.parts.getByRole("button", { name: "leg", exact: true }).click();
  await scrub(ana, "radius", 21);
  await scrub(bea, "cyl height", 30);
  await expect(bea.script).toContainText("cyl(12, ");
  const height = async () => /cyl\(12, (.*)\)/.exec(await ana.text)?.[1] ?? "57";
  await expect.poll(height).not.toBe("57");
  await ana.page.mouse.up();
  await bea.page.mouse.up();
  await same(ana, bea);
  const taller = await height();
  expect(Number(taller)).toBeGreaterThan(57);
  await bothHave([ana, bea], LEG("12", taller));
  await ana.undo.click();
  await bothHave([ana, bea], LEG("5", taller));
  await bea.undo.click();
  await bothHave([ana, bea], TABLE);
});

for (const [what, before] of [
  ["was moved before", " | move(1, 2, 3)"],
  ["stands where it was made", ""],
] as const) {
  test(`two people move one part at once, which ${what}: the first one has it until they let go, and each undo takes back their own`, async ({ browser }) => {
    const top = (move: string) => TABLE.replace("60))", `60))${move}`);
    const [ana, bea] = await twoAtTheTop(browser, top(before));
    const name = await nameOf(bea);
    for (const key of ["g", "x", "2", "5"]) await ana.page.keyboard.press(key);
    const hers = top(before ? " | move(26, 2, 3)" : " | move(25, 0, 0)");
    await bothHave([ana, bea], hers);
    for (const key of ["g", "y", "4"]) await bea.page.keyboard.press(key);
    await isTold(bea, name);
    await ana.page.keyboard.press("Enter");
    await bothHave([ana, bea], hers);
    const both = top(before ? " | move(26, 42, 3)" : " | move(25, 40, 0)");
    await expect(async () => {
      for (const key of ["g", "y", "4", "0", "Enter"]) await bea.page.keyboard.press(key);
      expect(await bea.text).toBe(both);
    }).toPass();
    await bothHave([ana, bea], both);
    await bea.undo.click();
    await bothHave([ana, bea], hers);
    await ana.undo.click();
    await bothHave([ana, bea], top(before));
  });
}

/** Two people at the red crate, each with the keys of it open. */
async function twoAtTheKeys(browser: Browser, keys = KEYS): Promise<[ana: Guest, bea: Guest, sheets: [Sheet, Sheet]]> {
  const ana = await Guest.outside(browser);
  await ana.page.goto("/");
  await ana.replaceScript(crate(keys));
  await expect(ana.partNames).toHaveText(["crate", "floor"]);
  const bea = await Guest.arrive(browser, await ana.invite());
  await expect(bea.partNames).toHaveText(["crate", "floor"]);
  await expect(bea.faces).toHaveCount(1);
  await ana.page.keyboard.press("Escape");
  return [ana, bea, [await Sheet.open(ana, ana.page), await Sheet.open(bea, bea.page)]];
}

test("two people drag one key at once: the first one has it until they let go, and each undo takes back their own", async ({ browser }) => {
  const [ana, bea, [anas, beas]] = await twoAtTheKeys(browser);
  const name = await nameOf(bea);
  await anas.drag(CHANNEL, 60, 75);
  await bothHave([ana, bea], crate("[(0, 1), (2.5, 9), (4, 9)]"));
  await beas.drag(CHANNEL, 75, 30);
  await isTold(bea, name);
  await bea.page.mouse.up();
  await anas.point(CHANNEL, 90);
  await ana.page.mouse.up();
  await bothHave([ana, bea], crate("[(0, 1), (3, 9), (4, 9)]"));
  await expect(async () => {
    await beas.drag(CHANNEL, 90, 45);
    await bea.page.mouse.up();
    expect(await bea.text).toBe(crate("[(0, 1), (1.5, 9), (4, 9)]"));
  }).toPass();
  await bothHave([ana, bea], crate("[(0, 1), (1.5, 9), (4, 9)]"));
  await bea.undo.click();
  await bothHave([ana, bea], crate("[(0, 1), (3, 9), (4, 9)]"));
  await ana.undo.click();
  await bothHave([ana, bea], crate());
});

test("two people drag one point of a curve at once: the first one has its value, and the other one is told", async ({ browser }) => {
  const [ana, bea, sheets] = await twoAtTheKeys(browser);
  const name = await nameOf(bea);
  const [anas, beas] = [await Graph.of(sheets[0], ana.page), await Graph.of(sheets[1], bea.page)];
  await anas.take(60, 9);
  await anas.point(60, 5);
  await expect(bea.script).toContainText(/\(2, (4\.9|5|5\.1)\d*\)/);
  const hold = await bea.text;
  await beas.take(60, 5);
  await beas.point(60, 2);
  await isTold(bea, name);
  await bea.page.mouse.up();
  await bothHave([ana, bea], hold);
  await ana.page.mouse.up();
  await bothHave([ana, bea], hold);
  await ana.undo.click();
  await bothHave([ana, bea], crate());
});

test("one drags the value of a key and the other one its time: a key is one value, and the first one has it", async ({ browser }) => {
  const [ana, bea, [anas, sheet]] = await twoAtTheKeys(browser);
  const name = await nameOf(ana);
  const beas = await Graph.of(sheet, bea.page);
  await beas.take(60, 9);
  await beas.point(60, 5);
  await expect(ana.script).toContainText(/\(2, (4\.9|5|5\.1)\d*\)/);
  const held = await ana.text;
  await anas.drag(CHANNEL, 60, 75);
  await isTold(ana, name);
  await ana.page.mouse.up();
  await bothHave([ana, bea], held);
  await bea.page.mouse.up();
  await expect(async () => {
    await anas.drag(CHANNEL, 60, 75);
    await ana.page.mouse.up();
    expect(await ana.text).toBe(held.replace("(2, ", "(2.5, "));
  }).toPass();
  await bothHave([ana, bea], held.replace("(2, ", "(2.5, "));
  await ana.undo.click();
  await bothHave([ana, bea], held);
  await bea.undo.click();
  await bothHave([ana, bea], crate());
});

for (const [what, end, left] of [
  ["lets go of it later", "up", "[(0, 1), (2, 5), (3, 9), (4, 9)]"],
  ["gives up", "Escape", "[(0, 1), (2, 5), (2.5, 9), (4, 9)]"],
] as const) {
  test(`one puts a key where the key in the hand of the other one was, who then ${what}: both keys are there`, async ({ browser }) => {
    const [ana, bea, [anas, beas]] = await twoAtTheKeys(browser, "[(0, 1), (1, 5), (2, 9), (4, 9)]");
    await beas.drag(CHANNEL, 60, 75);
    await expect(ana.script).toContainText("(1, 5), (2.5, 9)");
    await anas.drag(CHANNEL, 30, 60);
    await ana.page.mouse.up();
    await bothHave([ana, bea], crate("[(0, 1), (2, 5), (2.5, 9), (4, 9)]"));
    if (end === "up") {
      await beas.point(CHANNEL, 90);
      await bea.page.mouse.up();
    } else await bea.page.keyboard.press(end);
    await bothHave([ana, bea], crate(left));
    for (const { page } of [ana, bea]) await expect(page.locator(".message.error")).toHaveCount(0);
  });
}

test("a key in the hand of somebody stays in the sheet of the other one, who asks to delete it", async ({ browser }) => {
  const [ana, bea, [anas, beas]] = await twoAtTheKeys(browser);
  const name = await nameOf(bea);
  await anas.drag(CHANNEL, 60, 75);
  await expect(bea.script).toContainText("(2.5, 9)");
  await beas.click(CHANNEL, 75);
  await bea.page.keyboard.press("Delete");
  await isTold(bea, name);
  await ana.page.mouse.up();
  await bothHave([ana, bea], crate("[(0, 1), (2.5, 9), (4, 9)]"));
  // The key is still there to take, and still the chosen one.
  await bea.page.keyboard.press("Delete");
  await bothHave([ana, bea], crate("[(0, 1), (4, 9)]"));
});

test("whoever loses their place while they are away stays in the scene, and comes in when somebody goes", async ({ browser, baseURL }) => {
  const { ana, bo, link } = await together(browser);
  await ana.cut();
  await ana.writeAtEndOf("leg", " # by ana");
  await expect(bo.faces).toHaveCount(0, { timeout: 10_000 });
  const guests = Array.from({ length: LIMITS.people - 1 }, () => new Stranger(baseURL!, fromHash(new URL(link).hash)!));
  await Promise.all(guests.map((guest) => guest.appear("Guest")));
  ana.mend();
  const tries = ana.connections;
  // One of them can still be from before the cable was back.
  await expect.poll(() => ana.connections, { timeout: 25_000 }).toBeGreaterThan(tries + 1);
  await expect(ana.page.getByText("Reconnecting")).toBeVisible();
  await expect(ana.script).toContainText("# by ana");
  guests[0].leave();
  await expect.poll(() => bo.text, { timeout: 15_000 }).toContain("# by ana");
  await expect(ana.page.getByText("Reconnecting")).toHaveCount(0);
  await expect(ana.page.getByText("shared scene is full")).toHaveCount(0);
  for (const guest of guests) guest.leave();
});

const CANNOT_REACH = "Your changes cannot reach the shared scene. You now work on a copy of your own.";
/** The server keeps the place of somebody whose connection dropped for five seconds. */
const FORGOTTEN_MS = 6_000;

test("a guest who writes nonsense beside the script does not stop what a person writes", async ({ browser, baseURL }) => {
  const { ana, bo, link } = await together(browser);
  const stranger = new Stranger(baseURL!, fromHash(new URL(link).hash)!);
  await ana.writeAtEndOf("leg", " # hello");
  const number = await stranger.writerOf("# hello");
  stranger.change(stranger.doc.clientID, (doc) => doc.getMap("turns").set(String(number), 5));
  await expect.poll(() => stranger.closed).toBe(Closed.Garbled);
  await ana.writeAtEndOf("leg", " and work");
  await expect.poll(() => bo.text).toContain("# hello and work");
  await ana.page.reload();
  await expect(ana.script).toContainText("# hello and work");
  stranger.leave();
});

test("somebody who comes back after a guest used their number is still in the scene, and what they write arrives", async ({ browser, baseURL }) => {
  const { ana, bo, link } = await together(browser);
  const stranger = new Stranger(baseURL!, fromHash(new URL(link).hash)!);
  await ana.writeAtEndOf("leg", " # hello");
  const number = await stranger.writerOf("# hello");
  await ana.cut();
  await ana.page.waitForTimeout(FORGOTTEN_MS);
  stranger.change(number, (doc) => scriptOf(doc).insert(0, "# stranger\n"));
  await expect.poll(() => bo.text).toContain("# stranger");
  ana.mend();
  await expect.poll(() => ana.text).toContain("# stranger");
  await expect(bo.faces).toHaveCount(1);
  await ana.writeAtEndOf("leg", " and work");
  await expect.poll(() => bo.text).toContain("# hello and work");
  await expect(ana.faces).toHaveCount(1);
  stranger.leave();
});

test("somebody who was away comes back as themselves, with what they wrote, whoever came in the meantime", async ({ browser, baseURL }) => {
  const { ana, bo, link } = await together(browser);
  const key = fromHash(new URL(link).hash)!;
  const first = new Stranger(baseURL!, key);
  await ana.writeAtEndOf("leg", " # hello");
  const number = await first.writerOf("# hello");
  await ana.cut();
  await ana.writeAtEndOf("leg", " and work");
  await expect(bo.faces).toHaveCount(0, { timeout: 10_000 });
  const mask = new Stranger(baseURL!, key, number);
  await expect.poll(() => mask.text).toContain("# hello");
  ana.mend();
  await expect.poll(() => bo.text, { timeout: 15_000 }).toContain("# hello and work");
  await expect(bo.faces).toHaveCount(1);
  await expect(ana.page.getByText(CANNOT_REACH)).toHaveCount(0);
  first.leave();
  mask.leave();
});

test("what somebody writes without a connection arrives, also when a guest used their number in the meantime", async ({ browser, baseURL }) => {
  const { ana, bo, link } = await together(browser);
  const stranger = new Stranger(baseURL!, fromHash(new URL(link).hash)!);
  await ana.writeAtEndOf("leg", " # hello");
  const number = await stranger.writerOf("# hello");
  await ana.cut();
  await ana.writeAtEndOf("leg", " and work");
  await ana.page.waitForTimeout(FORGOTTEN_MS);
  stranger.change(number, (doc) => scriptOf(doc).insert(0, "# stranger\n"));
  await expect.poll(() => bo.text).toContain("# stranger");
  await bo.writeAtEndOf("top", " # by bo");
  ana.mend();
  await expect.poll(() => bo.text).toContain("# hello and work");
  await expect.poll(() => ana.text).toContain("# by bo");
  await same(ana, bo);
  await ana.writeAtEndOf("top", " and ana");
  await expect.poll(() => bo.text).toContain("# by bo and ana");
  await expect(bo.faces).toHaveCount(1);
  await expect(ana.page.getByText(CANNOT_REACH)).toHaveCount(0);
  stranger.leave();
});

test("what the store never got is back when its writer opens the link again, also when a guest used their number in the meantime", async ({ browser, baseURL }) => {
  const { ana, bo, link } = await together(browser);
  const stranger = new Stranger(baseURL!, fromHash(new URL(link).hash)!);
  await bo.writeAtEndOf("leg", " # hello");
  const number = await stranger.writerOf("# hello");
  bo.loseChanges();
  await bo.writeAtEndOf("leg", " and work");
  await bo.page.goto("about:blank");
  await expect(ana.faces).toHaveCount(0);
  stranger.change(number, (doc) => scriptOf(doc).insert(0, "# stranger\n"));
  await expect.poll(() => ana.text).toContain("# stranger");
  await ana.writeAtEndOf("top", " # by ana");
  await bo.page.goto(link);
  for (const one of [ana, bo]) {
    await expect.poll(() => one.text).toContain("# hello and work");
    await expect.poll(() => one.text).toContain("# by ana");
  }
  await same(ana, bo);
  await bo.writeAtEndOf("top", " and bo");
  await expect.poll(() => ana.text).toContain("# by ana and bo");
  await expect(bo.page.getByText(CANNOT_REACH)).toHaveCount(0);
  stranger.leave();
});

/** The room is the first that hears of a letter. A defect that nobody knows yet strikes there. */
const breakWriting = (guest: Guest, times: number) =>
  guest.page.evaluate((times) => {
    const { findLast } = Array.prototype;
    addEventListener("beforeinput", () => {
      if (!times--) return void (times = 0);
      Array.prototype.findLast = () => {
        Array.prototype.findLast = findLast;
        throw new Error("a defect");
      };
    }, true);
  }, times);

test("a page that fails to write once tries again, and the words arrive", async ({ browser }) => {
  const { ana, bo } = await together(browser);
  await ana.writeAtEndOf("leg", "");
  // The first letter gets lost on the way.
  await breakWriting(ana, 1);
  await ana.page.keyboard.type("# work");
  await expect.poll(() => bo.text).toContain("# work");
  await bo.writeAtEndOf("top", " # by bo");
  await expect.poll(() => ana.text).toContain("# by bo");
  await expect(ana.page.getByText(CANNOT_REACH)).toHaveCount(0);
});

test("a page that fails to write again and again says so, and keeps the words", async ({ browser }) => {
  const { ana, bo } = await together(browser);
  await ana.writeAtEndOf("leg", "");
  await breakWriting(ana, 2);
  await ana.page.keyboard.type("# work");
  await expect(ana.page.getByText(CANNOT_REACH)).toBeVisible();
  expect(await ana.text).toContain("# work");
  await expect(bo.faces).toHaveCount(0);
  await ana.page.reload();
  await expect(ana.script).toContainText("# work");
});

test("two people change one number while one of them is cut off: both have the same one, and both stay", async ({ browser }) => {
  const { ana, bo } = await together(browser);
  await ana.cut();
  await ana.replaceScript(TABLE.replace("57", "40"));
  await bo.replaceScript(TABLE.replace("57", "30"));
  ana.mend();
  await same(ana, bo);
  expect(await bo.text).toMatch(/cyl\(5, (40|30)\)/);
  await expect(ana.faces).toHaveCount(1);
  await expect(ana.page.getByText(CANNOT_REACH)).toHaveCount(0);
});
