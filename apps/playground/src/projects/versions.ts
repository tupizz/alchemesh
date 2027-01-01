import { asPicture, openDatabase, type StoredPicture, whenDone, writePicture } from "./database.ts";

/** A scene as it was at some moment. */
export interface Version {
  /** Grows, so it says the order also when somebody sets the clock back. */
  id: number;
  project: string;
  /** In milliseconds since 1970. */
  made: number;
  script: string;
  /** The script had an error, so its picture is of the scene before it. */
  isBroken: boolean;
  /** What its script and its picture take. */
  bytes: number;
}

/** One that is not on the disk yet. Its project can still become another one. */
export type NewVersion = Omit<Version, "id" | "bytes" | "project">;

/** A project has no more than this. */
export const MOST_VERSIONS = 100;
/** The scripts and pictures of a project, and the files that are only there for its versions. */
export const MOST_BYTES = 20 * 2 ** 20;

/**
 * The versions that have to go, so that the others fit: the oldest first. The one that was `last` kept always
 * stays, or the newest one. What it takes counts for nothing, like the files of `now`, because it is there anyway.
 */
export function leaving(versions: readonly Version[], now: string, files: ReadonlyMap<string, number>, last = versions[0]?.id): Version[] {
  const spared = versions.find(({ id }) => id === last) ?? versions[0];
  const others = versions.filter((version) => version !== spared);
  const counted = new Set([...files.keys()].filter((name) => now.includes(name) || spared?.script.includes(name)));
  let room = MOST_BYTES;
  const first = others.findIndex(({ script, bytes }, at) => {
    room -= bytes;
    for (const [name, size] of files) {
      if (counted.has(name) || !script.includes(name)) continue;
      counted.add(name);
      room -= size;
    }
    return room < 0 || at + 2 > MOST_VERSIONS;
  });
  return first < 0 ? [] : others.slice(first);
}

export const NAME = "alchemesh.versions";
const VERSIONS = "versions";
const PICTURES = "pictures";
const PROJECT = "project";

/**
 * The earlier versions of the projects. They have a database of their own, so that a page from before
 * them still opens the projects. The pictures are apart, so that a list reads only those that somebody sees.
 */
export class VersionShelf {
  readonly #data: IDBDatabase;
  /** What this page kept last is the last to leave. */
  #last: number | undefined;

  private constructor(data: IDBDatabase) {
    this.#data = data;
  }

  static async open(): Promise<VersionShelf> {
    const make = (data: IDBDatabase) => {
      data.createObjectStore(VERSIONS, { keyPath: "id", autoIncrement: true }).createIndex(PROJECT, PROJECT);
      data.createObjectStore(PICTURES);
    };
    return new VersionShelf(await openDatabase(NAME, 1, make));
  }

  /** The newest one comes first. */
  async of(project: string): Promise<Version[]> {
    return (await this.#do<Version[]>("readonly", (versions) => versions.index(PROJECT).getAll(project))).reverse();
  }

  picture(id: number): Promise<Blob | undefined> {
    return this.#do<StoredPicture | undefined>("readonly", (_, pictures) => pictures.get(id)).then(asPicture);
  }

  /** The same scene is there only once. One that has no picture yet takes this one, if it `showsIt` and not a scene before it. */
  async add(version: Omit<Version, "id" | "bytes">, picture: Blob | undefined, showsIt = false): Promise<void> {
    const same = (await this.of(version.project)).find(({ script }) => script === version.script);
    const isBetter = same && picture && showsIt && !(await this.picture(same.id));
    this.#last = same && !isBetter ? same.id : await this.#put({ ...(same ?? version), bytes: version.script.length + (picture?.size ?? 0) }, picture);
  }

  async #put(version: Omit<Version, "id"> & Partial<Pick<Version, "id">>, picture: Blob | undefined): Promise<number> {
    const id = await this.#do<number>("readwrite", (versions) => versions.put(version));
    // A version without its picture is worth more than none.
    if (picture) await writePicture(picture, (value) => this.#do("readwrite", (_, pictures) => pictures.put(value, id))).catch(() => {});
    return id;
  }

  /** Takes out the versions of a project for which there is no place. Resolves with those that stay. */
  async trim(project: string, now: string, files: ReadonlyMap<string, number>): Promise<Version[]> {
    const all = await this.of(project);
    const gone = new Set(leaving(all, now, files, this.#last));
    await this.#remove([...gone].map(({ id }) => id));
    return all.filter((version) => !gone.has(version));
  }

  /** Takes out the older half of all versions. Resolves with their projects, which are none when there was nothing left. */
  async halve(): Promise<Set<string>> {
    const all = await this.#do<Version[]>("readonly", (versions) => versions.getAll());
    const others = all.filter(({ id }) => id !== this.#last);
    const gone = others.length ? others.slice(0, Math.ceil(others.length / 2)) : all;
    await this.#remove(gone.map(({ id }) => id));
    return new Set(gone.map(({ project }) => project));
  }

  /** The projects that have a version here. Each page asks at its start, so it reads their names and no script. */
  async owners(): Promise<Set<string>> {
    const owners = new Set<string>();
    await this.#do("readonly", (versions) => {
      const request = versions.index(PROJECT).openKeyCursor(null, "nextunique");
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        owners.add(cursor.key as string);
        cursor.continue();
      };
      return request;
    });
    return owners;
  }

  async removeAll(project: string): Promise<void> {
    await this.#remove((await this.of(project)).map(({ id }) => id));
  }

  async #remove(ids: readonly number[]): Promise<void> {
    if (ids.length) await this.#do("readwrite", (versions, pictures) => ids.flatMap((id) => [versions.delete(id), pictures.delete(id)]).at(-1)!);
  }

  async #do<T>(mode: IDBTransactionMode, work: (versions: IDBObjectStore, pictures: IDBObjectStore) => IDBRequest): Promise<T> {
    const transaction = this.#data.transaction([VERSIONS, PICTURES], mode);
    return whenDone(transaction, work(transaction.objectStore(VERSIONS), transaction.objectStore(PICTURES)));
  }
}
