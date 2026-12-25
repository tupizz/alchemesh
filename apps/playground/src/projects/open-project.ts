import type { Key } from "../room/key.ts";
import { type NotKept, type Project, type Shelf, whyNotKept } from "./shelf.ts";

/** The page that reloads gives its project back first, and that takes a moment. */
const HOLD_MS = 500;
const LONGEST_NAME = 40;
/** What this tab had open. Another tab can have another one. */
const CURRENT = "alchemesh.project";

export const lockOf = (id: string) => `alchemesh.project.${id}`;

export function remembered(): string | null {
  try {
    return sessionStorage.getItem(CURRENT);
  } catch {
    return null;
  }
}

/** A reload of this tab comes back to this. */
export function remember(id: string): void {
  try {
    sessionStorage.setItem(CURRENT, id);
  } catch {}
}

/** What the page says about the project that is open. */
export interface ProjectState {
  id: string;
  name: string;
}

/**
 * The project that is open in this page, and in no other. It goes to the shelf when somebody changes
 * it: a scene that a person only looked at leaves nothing behind.
 */
export class OpenProject {
  readonly #shelf: Shelf;
  readonly #engine: string;
  #project: Project;
  #isKept: boolean;
  #isDropped = false;
  /** The script that its picture shows. */
  #painted: string | null = null;
  #isChanged = false;
  #saving: Promise<void> | null = null;
  #notKept: NotKept | null = null;
  #release = () => {};
  /** Hears when the name changed, or whether the last change is on the disk. */
  said: () => void = () => {};

  private constructor(shelf: Shelf, project: Project, engine: string, isKept: boolean) {
    this.#shelf = shelf;
    this.#engine = engine;
    this.#project = project;
    this.#isKept = isKept;
  }

  /** `null` when another tab has it. Two pages that keep the same project would undo each other's work. */
  static async open(shelf: Shelf, project: Project, engine: string): Promise<OpenProject | null> {
    const open = new OpenProject(shelf, project, engine, true);
    if (!(await open.#hold())) return null;
    open.#painted = project.script;
    remember(project.id);
    return open;
  }

  /** Nobody else knows it, so it needs no lock until it is kept. */
  static start(shelf: Shelf, first: Pick<Project, "name" | "script"> & Partial<Project>, engine: string): OpenProject {
    return new OpenProject(shelf, { isNamed: false, room: null, ...first, engine, id: crypto.randomUUID(), changed: Date.now() }, engine, false);
  }

  get isKept(): boolean {
    return this.#isKept;
  }

  get script(): string {
    return this.#project.script;
  }

  /** The way back into its shared scene. */
  get room(): Key | null {
    const { room } = this.#project;
    return room === null ? null : { access: "edit", code: room };
  }

  get state(): ProjectState {
    const { id, name } = this.#project;
    return { id, name };
  }

  /** Why the last change is only in this page. */
  get notKept(): NotKept | null {
    return this.#notKept;
  }

  /** The person or the model changed something. */
  keep(change: Partial<Pick<Project, "script" | "name" | "isNamed" | "room">>): void {
    if (!this.#set(change) && !this.#notKept) return;
    if (!this.#isKept) {
      this.#isKept = true;
      void this.#hold();
      remember(this.#project.id);
    }
    this.#save();
  }

  /** The page learned something about it, which is no reason to keep it. */
  note(change: Partial<Pick<Project, "script" | "name" | "isNamed" | "room">>): void {
    if (this.#set(change) && this.#isKept) this.#save();
  }

  /** The first message says best what it is, until the person gives it a name. */
  suggest(request: string): void {
    if (this.#project.isNamed) return;
    const name = nameFrom(request);
    if (name) this.note({ name, isNamed: true });
  }

  /** It was deleted. Nothing writes it again, unless `take` brings it back. */
  drop(): void {
    this.#isKept = false;
    this.#isDropped = true;
  }

  take(): void {
    this.#isKept = true;
    this.#isDropped = false;
    this.#save();
  }

  get isDropped(): boolean {
    return this.#isDropped;
  }

  /** The list would show another scene. */
  get needsPicture(): boolean {
    return this.#isKept && this.#painted !== this.#project.script;
  }

  async paint(picture: Blob, script: string): Promise<void> {
    if (!this.#isKept) return;
    this.#painted = script;
    await this.#shelf.paint(this.#project.id, picture).catch(() => {});
  }

  /** Lets this one go, and starts another one that nobody shares. */
  apart(first: Pick<Project, "name" | "script">): OpenProject {
    void this.leave();
    return OpenProject.start(this.#shelf, first, this.#engine);
  }

  /** Lets another page have it, once everything is on the disk. */
  async leave(): Promise<void> {
    await this.#saving;
    this.#release();
  }

  #set(change: Partial<Project>): boolean {
    const isNew = Object.entries(change).some(([name, value]) => this.#project[name as keyof Project] !== value);
    if (!isNew) return false;
    const isOther = change.script !== undefined && change.script !== this.#project.script;
    this.#project = { ...this.#project, ...change, ...(isOther && { changed: Date.now(), engine: this.#engine }) };
    this.said();
    return true;
  }

  /** One write at a time. What changes in the meantime goes with the next one. */
  #save(): void {
    this.#isChanged = true;
    if (this.#saving) return;
    const leave = () => this.#isKept && this.#shelf.leave(this.#project);
    addEventListener("pagehide", leave);
    this.#saving = this.#write().finally(() => {
      this.#saving = null;
      removeEventListener("pagehide", leave);
      this.#shelf.forget(this.#project.id);
    });
  }

  async #write(): Promise<void> {
    while (this.#isChanged) {
      this.#isChanged = false;
      const before = this.#notKept;
      this.#notKept = await this.#shelf.write(this.#project).then(() => null, whyNotKept);
      if (this.#notKept !== before) this.said();
    }
  }

  #hold(): Promise<boolean> {
    // An old browser has no locks. The last tab to write then wins.
    if (!navigator.locks) return Promise.resolve(true);
    return new Promise((resolve) => {
      const keep = () => {
        resolve(true);
        return new Promise<void>((release) => (this.#release = release));
      };
      navigator.locks.request(lockOf(this.#project.id), { signal: AbortSignal.timeout(HOLD_MS) }, keep).catch(() => resolve(false));
    });
  }
}

/** The first line, or as many of its words as fit. */
export function nameFrom(request: string): string {
  const line = request.trim().split("\n")[0].trim();
  if (line.length <= LONGEST_NAME) return line;
  return line.slice(0, LONGEST_NAME + 1).replace(/\s+\S*$/, "").slice(0, LONGEST_NAME);
}
