import { type BrowserContext, type Page, test as base } from "@playwright/test";
import { FakeClaude } from "./fake-claude.ts";

export { expect } from "@playwright/test";

/** The page, in the words of the person who uses it. */
export class Playground {
  readonly page: Page;
  constructor(page: Page) {
    this.page = page;
  }

  async open(): Promise<void> {
    await this.page.goto("/");
    await this.parts.first().waitFor();
  }

  /** Opens the chat on a phone, where the list of the parts is behind another tab. */
  async openChat(): Promise<void> {
    await this.page.goto("/");
    await this.page.getByRole("tab", { name: "Chat" }).click();
    // It answers once the page is awake.
    await this.page.getByRole("button", { name: "Connect Claude or GPT" }).and(this.page.locator(":enabled")).waitFor();
  }

  /** Opens an address and waits for the 3D view, but not for a scene. Without a graphics card the first drawing takes seconds. */
  async appear(address: string): Promise<void> {
    await this.page.goto(address);
    await this.page.getByRole("button", { name: "Top view" }).waitFor();
  }

  get parts() {
    return this.page.getByRole("region", { name: "Parts" }).getByRole("listitem");
  }
  /** The names in the list, without the number of copies. */
  get partNames() {
    return this.parts.locator(".name");
  }
  get script() {
    return this.page.getByRole("region", { name: "Script", exact: true }).getByRole("textbox");
  }
  get scriptError() {
    return this.page.getByRole("region", { name: "Script", exact: true }).getByRole("alert");
  }
  /** What the 3D view says while a scene takes long, or when it has none. */
  get waiting() {
    return this.page.getByRole("region", { name: "3D view" }).getByRole("status", { name: "Scene" });
  }
  get stopCalculating() {
    return this.waiting.getByRole("button", { name: "Stop the calculation" });
  }
  get properties() {
    return this.page.getByRole("region", { name: "Properties" });
  }
  get conversation() {
    return this.page.getByRole("log");
  }
  /** What the page only tells. The log itself is read aloud, so these are no alerts. */
  get notices() {
    return this.conversation.locator(".notice");
  }
  get message() {
    return this.page.getByRole("textbox", { name: "Message" });
  }
  get stop() {
    return this.page.getByRole("button", { name: "Stop", exact: true });
  }
  get send() {
    return this.page.getByRole("button", { name: "Send" });
  }

  async replaceScript(text: string): Promise<void> {
    if (!(await this.script.isVisible())) {
      // Until the page is awake, a closed script may still open by itself, and the key would close it.
      await this.page.locator("[data-command=script][aria-keyshortcuts]").waitFor({ state: "attached" });
      if (!(await this.script.isVisible())) await this.page.keyboard.press("ControlOrMeta+b");
    }
    await this.script.click();
    await this.page.keyboard.press("ControlOrMeta+A");
    await this.page.keyboard.insertText(text);
  }

  /** Replaces the script and selects one of its parts, with the pointer over the middle of the view. */
  async work(script: string, part: string): Promise<void> {
    await this.replaceScript(script);
    const row = this.parts.getByRole("button", { name: part, exact: true });
    await row.click();
    await this.properties.waitFor();
    const { x, y } = await this.middle();
    await this.page.mouse.move(x, y);
    await this.fit();
  }

  /** Asks for the whole scene, and waits until the camera is there. */
  async fit(view?: "7" | "1" | "3"): Promise<void> {
    if (view) await this.page.keyboard.press(view);
    await this.page.keyboard.press("Home");
    await this.cameraStops();
  }

  /** The camera takes a third of a second, and is there in the frame after it. That frame can be late. */
  async cameraStops(): Promise<void> {
    await this.page.waitForTimeout(500);
    await this.page.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))));
  }

  /** How many frames the page asks for. */
  framesInASecond(): Promise<number> {
    return this.page.evaluate(async () => {
      const { requestAnimationFrame } = window;
      let asked = 0;
      window.requestAnimationFrame = (draw) => {
        asked++;
        return requestAnimationFrame(draw);
      };
      await new Promise((later) => setTimeout(later, 1000));
      window.requestAnimationFrame = requestAnimationFrame;
      return asked;
    });
  }

  /** From here on time passes only with `page.clock.runFor`, so a slow machine sees what a fast one does. */
  async stopClock(): Promise<void> {
    await this.page.clock.install();
    await this.page.clock.pauseAt(Date.now() + 10_000);
  }

  async middle(): Promise<{ x: number; y: number; height: number }> {
    const { x, y, width, height } = (await this.page.locator(".viewport canvas").boundingBox())!;
    return { x: x + width / 2, y: y + height / 2, height };
  }

  async ask(text: string): Promise<void> {
    await this.message.fill(text);
    await this.message.press("Enter");
  }

  get connect() {
    return this.page.getByRole("dialog");
  }

  async giveKey(key = "sk-ant-test", { keep = false } = {}): Promise<void> {
    await this.page.getByRole("button", { name: "Anthropic API key" }).click();
    await this.connect.getByLabel("Anthropic API key", { exact: true }).fill(key);
    if (keep) await this.page.getByLabel("Keep in this browser").check();
    await this.page.getByRole("button", { name: "Use key" }).click();
  }
}

/** Goes to OpenRouter in the window that opens, and allows the key. */
export async function allow(page: Page): Promise<void> {
  const opened = page.waitForEvent("popup");
  await page.getByRole("link", { name: "Continue with OpenRouter" }).click();
  const window = await opened;
  const closed = window.waitForEvent("close");
  await window.getByRole("link", { name: "Authorize" }).click();
  await closed;
}

/** Takes minutes on a fast machine, and stays under the work budget of the engine. */
export const ENDLESS = "slow = [box(20, 20, 1) | cut(cyl(0.3 + k*0.001, 3, segs=96), at=[(i % 20 - 9.5, i // 20 - 9.5, 0) for i in range(400)]) | decimate(0.01) for k in range(100)]\n";

/** `SLOW=6` runs the tests as on a machine with a processor six times as slow. */
const SLOW = Number(process.env.SLOW ?? 1);

/** Every page of the context has the slow processor, also the ones that a test opens. */
export async function slowDown(context: BrowserContext): Promise<void> {
  if (SLOW === 1) return;
  const slow = async (page: Page) => (await context.newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: SLOW });
  context.on("page", (page) => void slow(page).catch(() => {}));
  for (const page of context.pages()) await slow(page);
}

/** Most of these tests read and write the script, so their browsers have it open from an earlier visit. */
export async function openScript(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    for (const what of ["script", "numbers"]) localStorage.setItem(`alchemesh.${what}`, "open");
  });
}

export const test = base.extend<{ playground: Playground }, { claude: FakeClaude; startsWithScript: boolean }>({
  startsWithScript: [true, { option: true, scope: "worker" }],
  browser: [
    async ({ browser, startsWithScript }, use) => {
      const newContext = browser.newContext.bind(browser);
      if (startsWithScript)
        browser.newContext = async (options) => {
          const context = await newContext(options);
          await openScript(context);
          return context;
        };
      await use(browser);
      browser.newContext = newContext;
    },
    { scope: "worker" },
  ],
  claude: [
    async ({}, use) => {
      const claude = await FakeClaude.start();
      await use(claude);
      claude.close();
    },
    { scope: "worker" },
  ],
  // The browser believes that the local server is api.anthropic.com and openrouter.ai. The page does not know.
  launchOptions: [
    async ({ claude, launchOptions }, use) => {
      await use({ ...launchOptions, args: [...(launchOptions.args ?? []), `--host-resolver-rules=${["api.anthropic.com", "openrouter.ai"].map((host) => `MAP ${host}:443 127.0.0.1:${claude.port}`).join(",")}`] });
    },
    { scope: "worker" },
  ],
  context: async ({ context }, use) => {
    await slowDown(context);
    await use(context);
  },
  playground: async ({ page, claude }, use) => {
    claude.willAnswer();
    const playground = new Playground(page);
    await playground.open();
    await use(playground);
  },
});
