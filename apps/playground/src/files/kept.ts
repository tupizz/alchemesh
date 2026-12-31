/** What a page keeps of the projects that are not open. It is eight times the largest file. */
const LIMIT = 256 * 2 ** 20;

type Files = Map<string, Uint8Array>;

/** The files that somebody dropped on this page, for each project, until the page is closed. */
export class KeptFiles {
  readonly #limit: number;
  /** The one that was open last is at the end. */
  readonly #projects = new Map<string, Files>();

  constructor(limit = LIMIT) {
    this.#limit = limit;
  }

  /** The files of a project that opens. One that is new here starts with a copy of `files`. */
  open(id: string, files: ReadonlyMap<string, Uint8Array> = new Map()): Files {
    const own = this.#projects.get(id) ?? new Map(files);
    this.#projects.delete(id);
    this.#makeRoom();
    this.#projects.set(id, own);
    return own;
  }

  copy(from: string, to: string): void {
    const files = this.#projects.get(from);
    if (files) this.#projects.set(to, new Map(files));
  }

  forget(id: string): void {
    this.#projects.delete(id);
  }

  /** A project that gave its files up gets them from the disk, or asks for them again when the browser keeps none. */
  #makeRoom(): void {
    for (const id of this.#projects.keys()) {
      // A copy has the same bytes as the first one.
      const files = new Set([...this.#projects.values()].flatMap((files) => [...files.values()]));
      if ([...files].reduce((sum, { length }) => sum + length, 0) <= this.#limit) return;
      this.#projects.delete(id);
    }
  }
}
