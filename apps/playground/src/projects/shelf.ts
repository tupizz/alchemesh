/** The projects that this browser keeps. Nothing of them goes to a server. */
import type { Said } from "../agent/prompt.ts";
import type { Given } from "../handover/words.ts";
import { asPicture, openDatabase, Opening, type StoredPicture, whenDone, writePicture } from "./database.ts";
import { FileShelf, type KeptFile } from "./file-shelf.ts";
import { whenFree } from "./locks.ts";
import { NAME as VERSIONS, type NewVersion, type Version, VersionShelf } from "./versions.ts";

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
  /** What that scene did not have for sure when this page saw it last, as an update of Yjs in Base64. */
  rest?: string | null;
  /** Grows with each new script. A page that knows another number does not know what the disk has. Zero is not on the disk. */
  version: number;
  /** Which page wrote its script. */
  writer: string;
  /** Only when the person asked this browser to remember it. */
  conversation?: Remembered | null;
  /** The demo that wrote it, and the script as the demo left it. */
  demo?: Played | null;
  /** Which state of a project at the first address it was when it came. */
  came?: string;
}

export interface Played {
  id: string;
  script: string;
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
  /** The versions that still waited for their pictures, the oldest first. */
  versions?: readonly NewVersion[];
}

/** What a delete took out, so that "Undo" puts back the same. */
export interface Removed {
  project: Project;
  picture: Blob | undefined;
  files: KeptFile[];
}

/** What the page knows of a project that it has open. */
export interface Opened {
  /** The script as it is now, which the disk can still wait for. */
  script: () => string;
  /** The disk let go of these files. */
  forget: (names: readonly string[]) => void;
}

/** `full` has no space for it. `newer` belongs to a later version of this page. */
export type NotKept = "full" | "newer" | "lost";

export const NAME = "alchemesh";
const VERSION = 1;
const PROJECTS = "projects";
const PICTURES = "pictures";
/** What the disk did not have yet when a page went away. Each page has its own, because two can have the same project. */
const LEFT = "alchemesh.left.";

export class Shelf {
  readonly #data: Opening<IDBDatabase>;
  /** `null` in it when this browser has no place for files. The page keeps the projects then, and asks for the files again. */
  readonly #place: Opening<FileShelf | null>;
  /** Opens when somebody asks for a version, because nobody needs one to start. */
  #versions: Opening<VersionShelf> | null = null;
  /** The projects that this page has open. */
  readonly opened = new Map<string, Opened>();

  /** What somebody writes before the browser has opened it waits for that. */
  constructor() {
    const make = (data: IDBDatabase) => {
      data.createObjectStore(PROJECTS, { keyPath: "id" });
      data.createObjectStore(PICTURES);
    };
    this.#data = new Opening(openDatabase(NAME, VERSION, make));
    this.#place = new Opening(FileShelf.open().catch(() => null));
    // Later, somebody can have deleted a project that "Undo" brings back.
    void Promise.all([this.#data.isSoon(), this.#place.isSoon()]).then((soon) => (soon.every(Boolean) ? this.#sweep() : undefined)).catch(() => {});
  }

  /** The projects. What somebody writes before they are here waits for them. */
  get projects(): Omit<Opening<unknown>, "soon"> {
    return this.#data;
  }

  /** The files of the projects, which can come later than the projects. */
  get place(): Omit<Opening<unknown>, "soon"> {
    return this.#place;
  }

  /** Fails while the browser is late with them, so that nobody takes that for a project without files. */
  get #files(): Promise<FileShelf | null> {
    return this.#place.soon();
  }

  /**
   * Deletes the files of projects that are gone, for example because the page closed in the middle of a delete.
   * A project is always there before its files, so asking for the files first spares one that somebody just made.
   */
  async #sweep(): Promise<void> {
    const files = await this.#files;
    for (const id of (await files?.owners()) ?? []) if (!(await this.read(id))) await files!.remove(id);
    // To look must not make a place for them.
    if (!(await indexedDB.databases?.())?.some(({ name }) => name === VERSIONS)) return;
    const versions = await this.#earlier;
    // A page that has the project is making it, or can still bring it back.
    for (const id of await versions.owners()) if (!(await this.read(id))) await whenFree(id, async () => void ((await this.read(id)) ?? (await versions.removeAll(id))));
  }

  /** Fails while the browser is late with them. */
  get #earlier(): Promise<VersionShelf> {
    return (this.#versions ??= new Opening(VersionShelf.open())).soon();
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
    return this.#do<StoredPicture | undefined>("readonly", (_, pictures) => pictures.get(id)).then(asPicture);
  }

  /** What the script of a project can load, as far as it is here. Without a script, also what only its versions load. */
  async files({ id, script }: Pick<Project, "id"> & Partial<Project>): Promise<Map<string, Uint8Array>> {
    const files = new Map<string, Uint8Array>();
    for (const { name, bytes } of (await this.#files.then((files) => files?.read(id)).catch(() => [])) ?? []) {
      // One that the disk lost is asked for again.
      if (script !== undefined && !script.includes(name)) continue;
      if (bytes instanceof ArrayBuffer) files.set(name, new Uint8Array(bytes));
      else await bytes.arrayBuffer().then((buffer) => files.set(name, new Uint8Array(buffer)), () => {});
    }
    return files;
  }

  /** The newest one comes first. Fails when this browser does not give them. */
  async versions(id: string): Promise<Version[]> {
    return (await this.#earlier).of(id);
  }

  async versionPicture(id: number): Promise<Blob | undefined> {
    return (await this.#earlier).picture(id);
  }

  /** Only for the page that has the project. */
  async keepVersion(version: Omit<Version, "id" | "bytes">, picture: Blob | undefined, showsIt = false): Promise<void> {
    const versions = await this.#earlier;
    await this.#withRoom(() => versions.add(version, picture, showsIt));
    await this.#trim(version.project);
  }

  async removeVersions(id: string): Promise<void> {
    await (await this.#earlier).removeAll(id);
  }

  /** Lets go of the versions that do not fit, and of the files that neither the project nor a version names. */
  async #trim(id: string): Promise<void> {
    const opened = this.opened.get(id);
    // Another page can have it, with a script that the disk does not have yet.
    if (!opened) return whenFree(id, async () => this.#trimTo(id, (await this.read(id))?.script));
    await this.#trimTo(id, opened.script(), opened);
  }

  async #trimTo(id: string, script: string | undefined, opened?: Opened): Promise<void> {
    if (script === undefined) return;
    const place = await this.#files;
    const files = (await place?.read(id)) ?? [];
    const stay = await (await this.#earlier).trim(id, script, new Map(files.map(({ name, bytes }) => [name, bytes instanceof Blob ? bytes.size : bytes.byteLength])));
    // The person can have written more in the meantime.
    const isNamed = (name: string) => (opened?.script() ?? script).includes(name) || stay.some((version) => version.script.includes(name));
    const gone = files.map(({ name }) => name).filter((name) => !isNamed(name));
    for (const name of gone) await place!.remove(id, name);
    if (gone.length) opened?.forget(gone);
  }

  /** Does it again while old versions can make place for it. The scene of now is worth more than they are. */
  async #withRoom<T>(work: () => Promise<T>): Promise<T> {
    while (true)
      try {
        return await work();
      } catch (error) {
        if (whyNotKept(error) !== "full" || !(await this.#makeRoom().catch(() => false))) throw error;
      }
  }

  async #makeRoom(): Promise<boolean> {
    const projects = await (await this.#earlier).halve();
    for (const id of projects) await this.#trim(id).catch(() => {});
    return projects.size > 0;
  }

  async fill(id: string, name: string, bytes: Uint8Array): Promise<void> {
    const files = await this.#files;
    await this.#withRoom(async () => files?.write([{ project: id, name, bytes: new Blob([bytes as Uint8Array<ArrayBuffer>]) }]));
  }

  /** Keeps it at once, for a page that goes away before the disk has it. The next page writes it. */
  leave(unsaved: Unsaved): void {
    // More than one page can find it, and all of them have to make the same copy.
    const left = { ...unsaved, copy: crypto.randomUUID() };
    // Without space for all of it, the scene of now is worth more than the versions.
    for (const one of [left, { ...left, versions: [] }])
      try {
        return localStorage.setItem(LEFT + unsaved.project.writer, JSON.stringify(one));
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
    for (const [key, { copy, versions = [], ...unsaved }] of leftBehind()) {
      const { project } = unsaved;
      try {
        const isIts = (await this.write(unsaved)) !== null;
        const isThere = isIts || !!(await this.read(project.id));
        if (isThere && !isIts) {
          const files = await this.#files;
          await this.write({ project: copyOf(project, copy), change: {} });
          await files?.copy(project.id, copy, project.script).catch(() => {});
        }
        // One that the disk refuses must not bring the script of this moment again to a later page.
        if (isThere) for (const version of versions) await this.keepVersion({ ...version, project: isIts ? project.id : copy }, undefined).catch(() => {});
        this.#throwAway(key);
      } catch {}
    }
  }

  /**
   * Writes only what changed, over what the disk has at that moment. Resolves with the version that the
   * page knows now, or with `null` when it wrote nothing, because another page wrote the script or
   * deleted the project.
   */
  write(unsaved: Unsaved): Promise<number | null> {
    return this.#withRoom(() => this.#write(unsaved));
  }

  async #write({ project, change }: Unsaved): Promise<number | null> {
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
    await writePicture(picture, (value) => this.#do("readwrite", (projects, pictures) => {
      const request = projects.get(id);
      request.onsuccess = () => request.result?.script === script && pictures.put(value, id);
      return request;
    }));
  }

  /** Another project with the script that the disk has now. Resolves with its id, or with `null` when the first one is gone. */
  async duplicate(id: string): Promise<string | null> {
    const project = await this.read(id);
    return project ? this.#copy(project, await this.picture(id)) : null;
  }

  /** Another project that goes on from an earlier version of this one. */
  async branch({ id, project: from, script }: Version): Promise<string | null> {
    const project = await this.read(from);
    return project ? this.#copy({ ...project, script }, await this.versionPicture(id)) : null;
  }

  async #copy(project: Project, picture: Blob | undefined): Promise<string> {
    const copy = { ...copyOf(project), room: null, rest: null, changed: Date.now() };
    await this.write({ project: copy, change: {} });
    try {
      const files = await this.#files;
      await this.#withRoom(async () => files?.copy(project.id, copy.id, copy.script));
    } catch (error) {
      // A copy without its files would not be one.
      await this.remove(copy.id);
      throw error;
    }
    if (picture) await this.paint(copy.id, picture, copy.script);
    return copy.id;
  }

  async rename(id: string, name: string): Promise<void> {
    await this.#edit(id, (now) => now && { ...now, name, isNamed: true });
  }

  /**
   * Resolves with what the disk had, or with `null` when it was gone already. Files that the browser is late
   * with stay there for "Undo", and the next page deletes them. Its versions stay until `removeVersions`.
   */
  async remove(id: string): Promise<Removed | null> {
    let removed: Omit<Removed, "files"> | null = null;
    // Nothing may wait before the delete: who asks for the projects right after it must not find this one.
    const reading = this.#files.then((files) => files?.read(id)).catch(() => []);
    await this.#do("readwrite", (projects, pictures) => {
      const project = projects.get(id);
      const picture = pictures.get(id);
      // The second answer comes after the first.
      picture.onsuccess = () => project.result && (removed = { project: complete(project.result)!, picture: asPicture(picture.result) });
      pictures.delete(id);
      return projects.delete(id);
    });
    for (const [key, { project }] of leftBehind()) if (project.id === id) this.#throwAway(key);
    const files = (await reading) ?? [];
    await this.#files.then((files) => files?.remove(id)).catch(() => {});
    return removed && { ...(removed as Omit<Removed, "files">), files };
  }

  async putBack({ project, picture, files }: Removed): Promise<void> {
    await this.#edit(project.id, (now) => now ?? project);
    if (picture) await this.paint(project.id, picture, project.script);
    if (files.length) await (await this.#files)?.write(files);
  }

  /**
   * Takes in a project of the first address. To take the same one again changes nothing. When this address has
   * another state of it, both stay.
   */
  async adopt({ project, stamp, picture, files }: Given): Promise<void> {
    // Without its files it would not be whole, and the first address still has all of it.
    const place = files.length ? await this.#files : null;
    if (files.length && !place) throw new Error("There is no place for files.");
    const now = await this.read(project.id);
    const isOther = now && now.came !== stamp;
    const own = { ...(isOther ? { ...copyOf(project, `${project.id}.${stamp}`), room: null, rest: null, version: 1 } : project), came: stamp };
    const kept = files.map(({ name, bytes }) => ({ project: own.id, name, bytes: new Blob([bytes]) }));
    // Before it, so that nobody opens it without them. Again after it, because another page deletes files without a project.
    await place?.add(own.id, kept);
    await this.#edit(own.id, (now) => (now ? null : own));
    await place?.add(own.id, kept);
    if (picture && !(await this.picture(own.id))) await this.paint(own.id, new Blob([picture.bytes], { type: picture.type }), own.script);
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

  async #do<T>(mode: IDBTransactionMode, work: (projects: IDBObjectStore, pictures: IDBObjectStore) => IDBRequest): Promise<T> {
    // Nothing waits once it is here, so that what a page writes last still starts before the page is gone.
    const data = this.#data.now ?? (await this.#data.whole);
    const transaction = data.transaction([PROJECTS, PICTURES], mode);
    return whenDone(transaction, work(transaction.objectStore(PROJECTS), transaction.objectStore(PICTURES)));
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
export const copyOf = (project: Project, id: string = crypto.randomUUID()): Project => ({ ...project, id, name: `${project.name} copy`, isNamed: true, version: 0, conversation: null, demo: null });

export function whyNotKept(error: unknown): NotKept {
  const name = (error as { name?: unknown } | null)?.name;
  // A connection that was closed for a later version cannot start anything.
  return name === "QuotaExceededError" ? "full" : name === "VersionError" || name === "InvalidStateError" ? "newer" : "lost";
}
