import { openDatabase, whenDone, writeWithBlobs } from "./database.ts";

/** A file as the disk has it. A browser reads the bytes of a `Blob` only when somebody asks for them. */
export interface KeptFile {
  project: string;
  name: string;
  bytes: Blob | ArrayBuffer;
}

const FILES = "files";

/**
 * The files that the scripts of the projects load. They have a database of their own, so that a page
 * from before them still opens the projects.
 */
export class FileShelf {
  readonly #data: IDBDatabase;

  private constructor(data: IDBDatabase) {
    this.#data = data;
  }

  static async open(): Promise<FileShelf> {
    return new FileShelf(await openDatabase("alchemesh.files", 1, (data) => data.createObjectStore(FILES, { keyPath: ["project", "name"] })));
  }

  read(project: string): Promise<KeptFile[]> {
    return this.#do("readonly", (files) => files.getAll(allOf(project)));
  }

  /** The projects that have a file here. */
  async owners(): Promise<Set<string>> {
    const keys = await this.#do("readonly", (files) => files.getAllKeys());
    return new Set((keys as [string, string][]).map(([project]) => project));
  }

  async write(files: readonly KeptFile[]): Promise<void> {
    if (!files.length) return;
    const put = (batch: readonly KeptFile[]) => this.#do("readwrite", (store) => batch.map((file) => store.put(file)).at(-1)!);
    await writeWithBlobs(
      () => put(files),
      async () => put(await Promise.all(files.map(async (file) => file.bytes instanceof Blob ? { ...file, bytes: await file.bytes.arrayBuffer() } : file))),
    );
  }

  /** Only those that the project does not have yet. */
  async add(project: string, files: readonly KeptFile[]): Promise<void> {
    if (!files.length) return;
    const has = new Set((await this.read(project)).map(({ name }) => name));
    await this.write(files.filter(({ name }) => !has.has(name)));
  }

  async remove(project: string, name?: string): Promise<void> {
    await this.#do("readwrite", (files) => files.delete(name === undefined ? allOf(project) : [project, name]));
  }

  /** Only what the script of the copy names. */
  async copy(from: string, to: string, script: string): Promise<void> {
    await this.write((await this.read(from)).filter(({ name }) => script.includes(name)).map((file) => ({ ...file, project: to })));
  }

  async #do<T>(mode: IDBTransactionMode, work: (files: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const transaction = this.#data.transaction(FILES, mode);
    return whenDone(transaction, work(transaction.objectStore(FILES)));
  }
}

/** An array comes after every text. */
const allOf = (project: string) => IDBKeyRange.bound([project], [project, []]);
