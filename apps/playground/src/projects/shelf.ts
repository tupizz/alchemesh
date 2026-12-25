/** The projects that this browser keeps. Nothing of them goes to a server. */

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
}

/** `full` has no space for it. `newer` belongs to a later version of this page. */
export type NotKept = "full" | "newer" | "lost";

const NAME = "alchemesh";
const VERSION = 1;
const PROJECTS = "projects";
const PICTURES = "pictures";
/** Opening takes a few milliseconds. Some browsers never answer, and the page has to start. */
const OPEN_MS = 1500;
/** What the disk did not have yet when a page went away, by project. */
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

  read(id: string): Promise<Project | undefined> {
    return this.#do("readonly", (projects) => projects.get(id));
  }

  /** The last one that changed comes first. */
  async all(): Promise<Project[]> {
    const all = await this.#do<Project[]>("readonly", (projects) => projects.getAll());
    return all.sort((a, b) => b.changed - a.changed);
  }

  picture(id: string): Promise<Blob | undefined> {
    return this.#do("readonly", (_, pictures) => pictures.get(id));
  }

  /** Keeps it at once, for a page that goes away before the disk has it. The next page writes it. */
  leave(project: Project): void {
    try {
      localStorage.setItem(LEFT + project.id, JSON.stringify(project));
    } catch {}
  }

  /** The disk has it now, or it was deleted. */
  forget(id: string): void {
    try {
      localStorage.removeItem(LEFT + id);
    } catch {}
  }

  /** Writes what earlier pages left. */
  async takeLeft(): Promise<void> {
    let left: Project[] = [];
    try {
      left = Object.entries({ ...localStorage }).flatMap(([key, text]) => (key.startsWith(LEFT) ? [JSON.parse(text)] : []));
    } catch {}
    for (const project of left) {
      const kept = await this.read(project.id);
      if (!kept || kept.changed <= project.changed) await this.write(project);
      this.forget(project.id);
    }
  }

  async write(project: Project): Promise<void> {
    await this.#do("readwrite", (projects) => projects.put(project));
  }

  async paint(id: string, picture: Blob): Promise<void> {
    await this.#do("readwrite", (_, pictures) => pictures.put(picture, id));
  }

  /** Another project with the same script. It is not in the shared scene of the first one. */
  async duplicate(project: Project): Promise<void> {
    const copy = { ...project, id: crypto.randomUUID(), name: `${project.name} copy`, isNamed: true, room: null, changed: Date.now() };
    const picture = await this.picture(project.id);
    await this.write(copy);
    if (picture) await this.paint(copy.id, picture);
  }

  async remove(id: string): Promise<void> {
    await this.#do("readwrite", (projects, pictures) => {
      pictures.delete(id);
      return projects.delete(id);
    });
  }

  /** Resolves when the browser says that it is on the disk. */
  #do<T>(mode: IDBTransactionMode, work: (projects: IDBObjectStore, pictures: IDBObjectStore) => IDBRequest): Promise<T> {
    return new Promise((resolve, reject) => {
      const transaction = this.#data.transaction([PROJECTS, PICTURES], mode);
      const request = work(transaction.objectStore(PROJECTS), transaction.objectStore(PICTURES));
      // A page that goes away right after this still gets it written.
      transaction.commit?.();
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  }
}

export function whyNotKept(error: unknown): NotKept {
  const name = (error as { name?: unknown } | null)?.name;
  // A connection that was closed for a later version cannot start anything.
  return name === "QuotaExceededError" ? "full" : name === "VersionError" || name === "InvalidStateError" ? "newer" : "lost";
}
