/** The side of the first address: gives the editor a copy of what this browser keeps here. Nothing here is taken away, and a key is never part of it. */
import { EDITOR } from "../addresses.ts";
import { NAME, type Project, Shelf } from "../projects/shelf.ts";
import type { Answer, Given, Question } from "./words.ts";

/** Which state of each project the editor has. */
const GIVEN = "alchemesh.given";

export class Giver {
  readonly #shelf: Shelf;
  /** Hears when the editor has one more. */
  readonly #changed: () => void;

  private constructor(shelf: Shelf, changed: () => void) {
    this.#shelf = shelf;
    this.#changed = changed;
  }

  /** `null` when nobody ever kept a project here. */
  static async open(changed = () => {}): Promise<Giver | null> {
    if (!(await hasShelf())) return null;
    const shelf = new Shelf();
    // The editor takes each project once, so it has to be whole.
    await Promise.all([shelf.projects.whole, shelf.place.whole]);
    // What the last page of the editor here had no time to write.
    await shelf.takeLeft().catch(() => {});
    return new Giver(shelf, changed);
  }

  async waiting(): Promise<Project[]> {
    const given = read();
    return (await this.#shelf.all()).filter((project) => given[project.id] !== stampOf(project));
  }

  async answer({ kept }: Question): Promise<Answer> {
    if (kept) {
      write({ ...read(), [kept.id]: kept.stamp });
      this.#changed();
    }
    const [project] = await this.waiting();
    return project ? { alchemesh: "project", ...(await this.#pack(project)) } : { alchemesh: "end" };
  }

  async #pack(project: Project): Promise<Given> {
    const [picture, files] = await Promise.all([this.#shelf.picture(project.id).catch(() => undefined), this.#shelf.files(project)]);
    return {
      project,
      stamp: stampOf(project),
      picture: picture ? await picture.arrayBuffer().then((bytes) => ({ type: picture.type, bytes }), () => null) : null,
      files: [...files].map(([name, bytes]) => ({ name, bytes: bytes.buffer as ArrayBuffer })),
    };
  }
}

/** Answers the editor, wherever it is: around this page, or in the tab that opened it or that it opened. */
export function listen(giver: Giver | null, ended = () => {}): () => void {
  const hear = async ({ origin, source, data }: MessageEvent) => {
    if (origin !== EDITOR || data?.alchemesh !== "next") return;
    const answer: Answer = giver ? await giver.answer(data) : { alchemesh: "end" };
    const buffers = answer.alchemesh === "project" ? [...answer.files, ...(answer.picture ? [answer.picture] : [])].map(({ bytes }) => bytes) : [];
    (source as Window).postMessage(answer, EDITOR, buffers);
    if (answer.alchemesh === "end") ended();
  };
  addEventListener("message", hear);
  return () => removeEventListener("message", hear);
}

const stampOf = ({ version, changed }: Project): string => `${version}.${changed}`;

/** Looks without making one: who has no projects here should not get a place for them. */
const hasShelf = (): Promise<boolean> =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(NAME);
    let isNew = false;
    request.onupgradeneeded = () => {
      isNew = true;
      request.transaction!.abort();
    };
    request.onsuccess = () => {
      request.result.close();
      resolve(true);
    };
    request.onerror = () => (isNew ? resolve(false) : reject(request.error));
  });

function read(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(GIVEN) ?? "{}");
  } catch {
    return {};
  }
}

function write(given: Record<string, string>): void {
  try {
    localStorage.setItem(GIVEN, JSON.stringify(given));
  } catch {}
}
