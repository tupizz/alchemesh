/** A browser with both addresses of the site, and what the editor kept at the first one. */
import type { BrowserContext, Page } from "@playwright/test";
import { type Addresses, type BrowserName, openAt } from "../fakes/addresses.ts";
import { squares } from "./dropping.ts";
import { expect, Playground, test as base } from "./playground.ts";

export const CODE = "AAAAAAAAAAAAAAAAAAAAAA";
export const KEY = "alchemesh.anthropic-key";

/** Each test has a browser that was never used, with the names of the site. */
export const test = base.extend<{ context: BrowserContext; at: Addresses }, { sites: Addresses; engine: BrowserName }>({
  engine: ["chromium", { option: true, scope: "worker" }],
  sites: [
    async ({ engine }, use) => {
      const sites = await openAt(engine, "http://localhost:4174");
      await use(sites);
      await sites.close();
    },
    { scope: "worker" },
  ],
  at: async ({ sites }, use) => {
    sites.silent.clear();
    await use(sites);
  },
  context: async ({ sites }, use) => {
    const context = await sites.newContext({ width: 1280, height: 800 });
    await use(context);
    await context.close();
  },
  page: async ({ context }, use) => use(await context.newPage()),
});

export const presentation = (page: Page) => page.getByRole("heading", { level: 1, name: /^3D models from short scripts/ });
export const editorIn = async (page: Page) => {
  const playground = new Playground(page);
  await playground.parts.first().waitFor();
  return playground;
};

export interface Made {
  id: string;
  name: string;
  script: string;
  changed: number;
  version?: number;
  room?: string;
  said?: string;
  files?: { name: string; body: string }[];
  /** What the last page had no time to write into it. */
  left?: string;
}

export const WALL: Made = {
  id: "wall",
  name: "Brick wall",
  script: 'wall = box(2, 0.2, 2, z0=0) | mat("paint", texture="brick.png", color=(1, 1, 1))\n',
  changed: 1_700_000_003_000,
  said: "Make it of brick",
  files: [{ name: "brick.png", body: squares().toString("base64") }],
};
export const STOOL: Made = { id: "stool", name: "Stool", script: "stool = cyl(150, 20)\n", changed: 1_700_000_002_000, version: 4, room: CODE };
export const RING: Made = { id: "ring", name: "Ring", script: "ring = torus(5, 1)\n", changed: 1_700_000_001_000, left: "ring = torus(9, 1)\n" };

/** What the editor kept at the first address, before it had one of its own. */
export async function keepAtHome(context: BrowserContext, home: string, ...projects: Made[]): Promise<void> {
  const page = await context.newPage();
  // A page of this address that runs nothing.
  await page.goto(`${home}/icon.svg`);
  await page.evaluate(
    async ([projects, key]) => {
      const bytes = (text: string) => Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));
      const open = (name: string, make: (data: IDBDatabase) => void) =>
        new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open(name, 1);
          request.onupgradeneeded = () => make(request.result);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
      const done = (work: IDBTransaction) => new Promise((resolve, reject) => ((work.oncomplete = resolve), (work.onabort = reject)));
      const data = await open("alchemesh", (data) => (data.createObjectStore("projects", { keyPath: "id" }), data.createObjectStore("pictures")));
      const files = await open("alchemesh.files", (data) => data.createObjectStore("files", { keyPath: ["project", "name"] }));
      const [work, filing] = [data.transaction(["projects", "pictures"], "readwrite"), files.transaction("files", "readwrite")];
      for (const { id, name, script, changed, version = 1, room = null, said, files = [], left } of projects) {
        const conversation = said ? { said: [{ who: "person", text: said }], about: [], recipient: "somebody" } : null;
        const project = { id, name, isNamed: true, script, engine: "before", changed, room, version, writer: `${id}-page`, conversation, demo: null };
        work.objectStore("projects").put(project);
        work.objectStore("pictures").put(new Blob([bytes("iVBORw0KGgo=")], { type: "image/png" }), id);
        for (const { name, body } of files) filing.objectStore("files").put({ project: id, name, bytes: new Blob([bytes(body)]) });
        if (left) localStorage.setItem(`alchemesh.left.${id}-page`, JSON.stringify({ project: { ...project, script: left }, change: { script: left }, copy: `${id}-copy` }));
      }
      await Promise.all([done(work), done(filing)]);
      data.close();
      files.close();
      localStorage.setItem(key, "sk-ant-secret");
    },
    [projects, KEY] as const,
  );
  await page.close();
}

interface Kept {
  id: string;
  name: string;
  script: string;
  room: string | null;
  said: string[];
  files: string[];
  hasPicture: boolean;
}

/** What this address has on the disk. `null` when it never had anything. */
export const keptBy = (page: Page): Promise<Kept[] | null> =>
  page.evaluate(async () => {
    const open = (name: string) =>
      new Promise<IDBDatabase | null>((resolve) => {
        const request = indexedDB.open(name);
        request.onupgradeneeded = () => request.transaction!.abort();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
      });
    const all = <T>(request: IDBRequest<T>) => new Promise<T>((resolve) => (request.onsuccess = () => resolve(request.result)));
    const [data, files] = [await open("alchemesh"), await open("alchemesh.files")];
    if (!data) return null;
    const projects = await all(data.transaction("projects").objectStore("projects").getAll());
    const pictures = await all(data.transaction("pictures").objectStore("pictures").getAllKeys());
    const filed = files ? await all(files.transaction("files").objectStore("files").getAll()) : [];
    data.close();
    files?.close();
    const sizes = await Promise.all(filed.map(async ({ project, name, bytes }) => ({ project, text: `${name} ${(await bytes.arrayBuffer()).byteLength}` })));
    return projects
      .map(({ id, name, script, room, conversation }) => ({
        id,
        name,
        script,
        room,
        said: (conversation?.said ?? []).map(({ text }: { text: string }) => text),
        files: sizes.filter(({ project }) => project === id).map(({ text }) => text),
        hasPicture: pictures.includes(id),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  });
export const namesOf = async (page: Page) => (await keptBy(page))?.map(({ name }) => name) ?? null;

export const listed = async (page: Page) => {
  await page.getByRole("button", { name: /^Projects: / }).click();
  const list = page.getByRole("dialog", { name: "Projects" });
  await list.getByRole("button", { name: "New project" }).waitFor();
  return list;
};
export const bring = (page: Page) => page.getByRole("link", { name: "Bring projects from alchemesh." });
export const line = (page: Page) => page.getByText("Your projects are here");

/** The editor asks for the projects when its own page is there. Without a graphics card that alone took 16 seconds. */
const LOADS_MS = 50_000;

/** What came from the first address, whole. */
export const expectWhole = async (page: Page) =>
  expect.poll(() => keptBy(page), { timeout: LOADS_MS }).toEqual([
    { id: "wall", name: "Brick wall", script: WALL.script, room: null, said: [WALL.said], files: [`brick.png ${squares().length}`], hasPicture: true },
    { id: "ring", name: "Ring", script: RING.left, room: null, said: [], files: [], hasPicture: true },
    { id: "stool", name: "Stool", script: STOOL.script, room: CODE, said: [], files: [], hasPicture: true },
  ]);

/** This page of the first address gives one project, and then says nothing more. Call it before the page opens. */
export const stopAfterOne = (page: Page) =>
  page.addInitScript(() => {
    let asked = 0;
    addEventListener("message", (event) => event.data?.alchemesh === "next" && ++asked > 1 && event.stopImmediatePropagation());
  });
