/** The projects that this browser keeps. Nothing of them goes to a server. */
import type { Said } from "../agent/prompt.ts";

export interface Project {
  id: string;
  name: string;
  /** False while the page chose the name. The first message to the model, or the person, gives another one. */
  isNamed: boolean;
  script: string;
  /** Which build of the engine made its last scene. A later one may make another shape from the same script. */
  engine: string;
  /** When its script changed last, in milliseconds since 1970. */
  changed: number;
  /** The code to edit the shared scene that it is, so that the list leads back into it. */
  room: string | null;
  /** Grows with each new script. A page that knows another number does not know what the disk has. Zero is not on the disk. */
  version: number;
  /** Which page wrote its script. */
  writer: string;
  /** Only when the person asked this browser to remember it. */
  conversation?: Remembered | null;
}

/** The last messages about a project, the parts that they were about, and who got them. */
export interface Remembered {
  said: readonly Said[];
  about: readonly string[];
  recipient: string;
}

/** What a page has and the disk does not: the project as the page knows it, and only what changed in it. */
export interface Unsaved {
  project: Project;
  change: Partial<Project>;
}

/** What a delete took out, so that "Undo" puts back the same. */
export interface Removed {
  project: Project;
  picture: Blob | undefined;
}

/** `full` has no space for it. `newer` belongs to a later version of this page. */
export type NotKept = "full" | "newer" | "lost";

const NAME = "alchemesh";
const VERSION = 1;
const PROJECTS = "projects";
const PICTURES = "pictures";
/** Opening takes a few milliseconds. Some browsers never answer, and the page has to start. */
const OPEN_MS = 1500;
/** What the disk did not have yet when a page went away. Each page has its own, because two can have the same project. */
const LEFT = "alchemesh.left.";

export class Shelf {
  readonly #data: IDBDatabase;

  private constructor(data: IDBDatabase) {
    this.#data = data;
    // Another tab has a later version of the page. What this one has to keep fails from here on, and it says so.
    data.onversionchange = () => data.close();
  }

  /** Fails when this browser keeps nothing, for example because the person turned that off. */
  static open(): Promise<Shelf> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("The browser does not answer.")), OPEN_MS);
      const request = indexedDB.open(NAME, VERSION);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(PROJECTS, { keyPath: "id" });
        request.result.createObjectStore(PICTURES);
      };
      request.onsuccess = () => {
        clearTimeout(timer);
        resolve(new Shelf(request.result));
      };
      request.onerror = () => {
        clearTimeout(timer);
        reject(request.error);
      };
    });
  }

  async read(id: string): Promise<Project | undefined> {
    return complete(await this.#do<Project | undefined>("readonly", (projects) => projects.get(id)));
  }

  /** The last one that changed comes first. */
  async all(): Promise<Project[]> {
    const all = await this.#do<Project[]>("readonly", (projects) => projects.getAll());
    return all.map((project) => complete(project)!).sort((a, b) => b.changed - a.changed);
  }

  picture(id: string): Promise<Blob | undefined> {
    return this.#do("readonly", (_, pictures) => pictures.get(id));
  }

  /** Keeps it at once, for a page that goes away before the disk has it. The next page writes it. */
  leave(unsaved: Unsaved): void {
    try {
      // More than one page can find it, and all of them have to make the same copy.
      localStorage.setItem(LEFT + unsaved.project.writer, JSON.stringify({ ...unsaved, copy: crypto.randomUUID() }));
    } catch {}
  }

  /** The disk has it now. */
  forget(writer: string): void {
    this.#throwAway(LEFT + writer);
  }

  #throwAway(key: string): void {
    try {
      localStorage.removeItem(key);
    } catch {}
  }

  /** Writes what earlier pages left. What the disk refuses again waits for the next page, and holds up nothing else. */
  async takeLeft(): Promise<void> {
    for (const [key, { copy, ...unsaved }] of leftBehind()) {
      const { project } = unsaved;
      try {
        if ((await this.write(unsaved)) === null && (await this.read(project.id))) await this.write({ project: copyOf(project, copy), change: {} });
        this.#throwAway(key);
      } catch {}
    }
  }

  /**
   * Writes only what changed, over what the disk has at that moment. Resolves with the version that the
   * page knows now, or with `null` when it wrote nothing, because another page wrote the script or
   * deleted the project.
   */
  async write({ project, change }: Unsaved): Promise<number | null> {
    let version: number | null = null;
    await this.#edit(project.id, (now) => {
      if (!now) {
        if (project.version) return null;
        version = 1;
        return { ...project, version };
      }
      const isNew = change.script !== undefined && change.script !== now.script;
      // The first pages wrote no name of their own, so between two of them the later one counts.
      const isOwn = now.writer === project.writer && (now.writer !== "" || now.changed <= project.changed);
      const isKnown = isOwn || now.version === project.version || now.script === project.script;
      if (isNew && !isKnown) return null;
      const next = now.version + Number(isNew);
      // A new name goes over the script of another page, and says nothing about it to this one.
      version = isKnown ? next : project.version;
      return { ...now, ...change, version: next, ...(isNew && { writer: project.writer }) };
    });
    return version;
  }

  /** Not when the project has another script by now, or is gone. */
  async paint(id: string, picture: Blob, script: string): Promise<void> {
    await this.#do("readwrite", (projects, pictures) => {
      const request = projects.get(id);
      request.onsuccess = () => request.result?.script === script && pictures.put(picture, id);
      return request;
    });
  }

  /** Another project with the script that the disk has now. Resolves with its id, or with `null` when the first one is gone. */
  async duplicate(id: string): Promise<string | null> {
    const project = await this.read(id);
    if (!project) return null;
    const picture = await this.picture(id);
    const copy = { ...copyOf(project), room: null, changed: Date.now() };
    await this.write({ project: copy, change: {} });
    if (picture) await this.paint(copy.id, picture, copy.script);
    return copy.id;
  }

  async rename(id: string, name: string): Promise<void> {
    await this.#edit(id, (now) => now && { ...now, name, isNamed: true });
  }

  /** Resolves with what the disk had, or with `null` when it was gone already. */
  async remove(id: string): Promise<Removed | null> {
    let removed: Removed | null = null;
    await this.#do("readwrite", (projects, pictures) => {
      const project = projects.get(id);
      const picture = pictures.get(id);
      // The second answer comes after the first.
      picture.onsuccess = () => project.result && (removed = { project: complete(project.result)!, picture: picture.result });
      pictures.delete(id);
      return projects.delete(id);
    });
    for (const [key, { project }] of leftBehind()) if (project.id === id) this.#throwAway(key);
    return removed;
  }

  async putBack({ project, picture }: Removed): Promise<void> {
    await this.#edit(project.id, (now) => now ?? project);
    if (picture) await this.paint(project.id, picture, project.script);
  }

  /** Reads and writes in one transaction, so no other page comes between. `null` writes nothing. */
  async #edit(id: string, work: (now: Project | undefined) => Project | null | undefined): Promise<void> {
    let refused: unknown = null;
    await this.#do("readwrite", (projects) => {
      const request = projects.get(id);
      request.onsuccess = () => {
        try {
          const next = work(complete(request.result));
          if (next) projects.put(next);
          // A page that goes away right after this still gets it written.
          request.transaction!.commit?.();
        } catch (error) {
          refused = error;
          request.transaction!.abort();
        }
      };
      return request;
    }).catch((error) => Promise.reject(refused ?? error));
  }

  /** Resolves when the browser says that it is on the disk. */
  #do<T>(mode: IDBTransactionMode, work: (projects: IDBObjectStore, pictures: IDBObjectStore) => IDBRequest): Promise<T> {
    return new Promise((resolve, reject) => {
      const transaction = this.#data.transaction([PROJECTS, PICTURES], mode);
      const request = work(transaction.objectStore(PROJECTS), transaction.objectStore(PICTURES));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  }
}

/** The first pages wrote no version and no writer. */
const complete = (project: Project | undefined): Project | undefined => project && { ...project, version: project.version ?? 1, writer: project.writer ?? "" };

/** What pages that went away could not write, by its key. One that nobody can read does not hide the others. */
function leftBehind(): [string, Unsaved & { copy: string }][] {
  const entries = (() => {
    try {
      return Object.entries({ ...localStorage });
    } catch {
      return [];
    }
  })();
  return entries.flatMap(([key, text]): [string, Unsaved & { copy: string }][] => {
    if (!key.startsWith(LEFT)) return [];
    try {
      const left = JSON.parse(text);
      if (left.project) return [[key, left]];
      // The first pages left the project itself, and forgot it when they deleted the project.
      return [[key, { project: { ...left, version: 0, writer: "" }, change: left, copy: `${left.id}.left` }]];
    } catch {
      return [];
    }
  });
}

/** Another project that says where it comes from. What was said about the first one stays there. */
export const copyOf = (project: Project, id: string = crypto.randomUUID()): Project => ({ ...project, id, name: `${project.name} copy`, isNamed: true, version: 0, conversation: null });

export function whyNotKept(error: unknown): NotKept {
  const name = (error as { name?: unknown } | null)?.name;
  // A connection that was closed for a later version cannot start anything.
  return name === "QuotaExceededError" ? "full" : name === "VersionError" || name === "InvalidStateError" ? "newer" : "lost";
}
