import { expect } from "./playground.ts";
import { keepAtHome, line, presentation, RING, STOOL, test, WALL } from "./two-addresses.ts";

test.use({ engine: "firefox" });

test("probe", async ({ at, page, context }) => {
  await keepAtHome(context, at.home, WALL, STOOL, RING);
  await page.addInitScript(() => {
    const log: string[] = [];
    Object.assign(globalThis, { log });
    const now = () => Math.round(performance.now());
    for (const kind of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "auxclick", "pointercancel", "blur", "focus", "visibilitychange", "dragstart"])
      addEventListener(kind, (event) => log.push(`${now()} ${kind} made ${Math.round(event.timeStamp)} on ${(event.target as Element).tagName ?? "window"} trusted ${event.isTrusted} active ${navigator.userActivation?.isActive}`), true);
    addEventListener("click", (event) => log.push(`${now()} click ends, stopped ${event.defaultPrevented}`));
    addEventListener("message", ({ origin }) => log.push(`${now()} message ${origin}`));
    let last = performance.now();
    setInterval(() => {
      if (performance.now() - last > 200) log.push(`${now()} held ${Math.round(performance.now() - last)}`);
      last = performance.now();
    }, 20);
    new MutationObserver(() => {
      const it = document.querySelector('aside a');
      if (it && !(globalThis as any).there) (globalThis as any).there = log.push(`${now()} link there`);
    }).observe(document, { subtree: true, childList: true });
  });
  const asked: string[] = [];
  context.on("request", (request) => request.isNavigationRequest() && asked.push(`${Date.now()} ${request.url()}`));
  await page.goto(at.home);
  await expect(presentation(page)).toBeVisible();
  await expect(line(page)).toBeVisible();
  const link = page.getByRole("link", { name: "Open them in the editor" });
  const dump = () => page.evaluate(() => (globalThis as any).log.join("\n"));
  const start = Date.now();
  let clicked = "never";
  const click = link.click({ timeout: 25_000 }).then(() => (clicked = `after ${Date.now() - start}`), (error) => (clicked = String(error).slice(0, 900)));
  const opened = await context.waitForEvent("page", { timeout: 25_000 }).catch(() => null);
  if (!opened) {
    await click;
    console.log("LOST click", clicked, "\npages", context.pages().map((page) => page.url()).join(" "), "\nasked", asked.join(" "), `start ${start}`, "\n" + (await dump()));
    const again = Promise.all([context.waitForEvent("page", { timeout: 25_000 }).then(() => "opens", () => "lost again"), link.click({ timeout: 25_000 }).catch(String)]);
    console.log("AGAIN", (await again).join(" "), "\n" + (await dump()));
  } else console.log("OPENED", Date.now() - start, "click", clicked);
  expect(opened).not.toBeNull();
});
