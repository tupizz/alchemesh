import type { Key } from "../room/key.ts";
import { hold } from "./locks.ts";
import { copyOf, type NotKept, type Project, type Remembered, type Removed, type Shelf, whyNotKept } from "./shelf.ts";
import type { NewVersion } from "./versions.ts";

/** Keeping a file of 30 MB takes a tenth of a second. A browser that needs longer than this may never answer. */
const SETTLE_MS = 3000;
/** Who works by hand gets a new version after this long, so a mistake costs no more than that. */
const VERSION_MS = 120_000;
const LONGEST_NAME = 40;
/** What this tab had open. Another tab can have another one. */
const CURRENT = "alchemesh.project";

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
  /** This browser keeps its conversation too. */
  remembers: boolean;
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
  /** The script that its picture shows, as far as this page knows. The page before it can have gone without taking one. */
  #painted: string | null = null;
  /** What the disk does not have yet. */
  #unsaved: Partial<Project> = {};
  #saving: Promise<void> | null = null;
  #notKept: NotKept | null = null;
  #release = () => {};
  /** The last picture of its scene. */
  #picture: Blob | undefined;
  /** When this page kept the last version. A page that just opened has none of the scene of now. */
  #versioned = 0;
  /** Resolves when the versions so far are on the disk, or not. */
  #versioning = Promise.resolve();
  /** Those that wait for a picture or for the disk. */
  readonly #coming = new Set<NewVersion>();
  /** What its script can load. Whoever has it open puts more in it. */
  files: ReadonlyMap<string, Uint8Array>;
  /** The files that the disk has, or has no space for. */
  #filed: Map<string, Uint8Array>;
  /** The one that is on its way to the disk. */
  #filing: string | null = null;
  readonly #late = new Set<string>();
  /** Hears when the name changed, or whether the last change is on the disk. */
  said: () => void = () => {};
  /** The page goes away, and this is the last moment to note something. */
  leaving: () => void = () => {};
  /** Hears the new name when another page took this project, and the work of this one goes on in a copy. */
  parted: (name: string) => void = () => {};
  /** Hears which file the disk did not take, or does not have after a while. */
  unfiled: (name: string, why: NotKept | "late") => void = () => {};
  /** Hears that the browser gave the files after the project. */
  filled: (files: ReadonlyMap<string, Uint8Array>) => void = () => {};
  #saysLate = false;

  private constructor(shelf: Shelf, project: Project, engine: string, isKept: boolean, files: ReadonlyMap<string, Uint8Array>) {
    this.#shelf = shelf;
    this.#engine = engine;
    this.#project = { ...project, writer: crypto.randomUUID() };
    this.#isKept = isKept;
    this.files = files;
    this.#filed = new Map(isKept ? files : []);
    addEventListener("pagehide", this.#leaveRest);
    if (!shelf.place.isHere) void shelf.place.whole.then(() => this.#isKept && this.#save());
  }

  /** `null` when another tab has it. Two pages that keep the same project would undo each other's work. */
  static async open(shelf: Shelf, { id }: Project, engine: string): Promise<OpenProject | null> {
    const release = await hold(id);
    // The page that had it may have written until it let go.
    const project = release && (await shelf.read(id).catch(() => undefined));
    if (!project) {
      release?.();
      return null;
    }
    const open = new OpenProject(shelf, project, engine, true, await shelf.files(project));
    open.#has(release);
    void open.awaitFiles(project);
    remember(project.id);
    return open;
  }

  /** Nobody else knows it, so it needs no lock until it is kept. */
  static start(shelf: Shelf, first: Pick<Project, "name" | "script"> & Partial<Project>, engine: string, files: ReadonlyMap<string, Uint8Array> = new Map()): OpenProject {
    const project = { isNamed: false, room: null, ...first, engine, id: crypto.randomUUID(), changed: Date.now(), version: 0, writer: "" };
    return new OpenProject(shelf, project, engine, false, files);
  }

  /** Takes the files of that project when the browser is late with them. What somebody dropped here in the meantime stays. */
  async awaitFiles({ id, script }: Project): Promise<void> {
    if (this.#shelf.place.isHere) return;
    await this.#shelf.place.whole;
    const files = await this.#shelf.files({ id, script: script + this.script });
    const came = [...files].filter(([name]) => !this.files.has(name));
    if (!came.length) return;
    if (id === this.#project.id) for (const [name, bytes] of came) this.#filed.set(name, bytes);
    this.files = new Map([...this.files, ...came]);
    this.filled(new Map(came));
  }

  /** Brings the files that only its versions name, and those that a new file could take the name of. */
  async allFiles(): Promise<ReadonlyMap<string, Uint8Array>> {
    if (!this.#isKept) return new Map();
    // Somebody waits for this with a file in the hand.
    const late = new Promise<[]>((resolve) => setTimeout(resolve, SETTLE_MS, []));
    const all = await Promise.race([this.#shelf.files({ id: this.#project.id }), late]);
    const came = [...all].filter(([name]) => !this.files.has(name));
    for (const [name, bytes] of came) this.#filed.set(name, bytes);
    return new Map(came);
  }

  get isKept(): boolean {
    return this.#isKept;
  }

  /** A revision is safe to give another editor only after storage accepted the script. */
  async savedVersion(): Promise<number | null> {
    await this.#saving;
    return this.#isKept && !this.#notKept && !this.#saving && !Object.keys(this.#unsaved).length ? this.#project.version : null;
  }

  get script(): string {
    return this.#project.script;
  }

  /** The way back into its shared scene. */
  get room(): Key | null {
    const { room } = this.#project;
    return room === null ? null : { access: "edit", code: room };
  }

  /** What that scene may not have. */
  get rest(): string | null {
    return this.#project.rest ?? null;
  }

  get state(): ProjectState {
    const { id, name, conversation } = this.#project;
    return { id, name, remembers: !!conversation };
  }

  get conversation(): Remembered | null {
    return this.#project.conversation ?? null;
  }

  /** Why the last change is only in this page. */
  get notKept(): NotKept | null {
    return this.#notKept;
  }

  /** The person or the model changed something. */
  keep(change: Partial<Pick<Project, "script" | "name" | "isNamed" | "room" | "rest" | "conversation" | "demo">>): void {
    if (!this.#set(change) && !this.#notKept) return;
    // What comes late does not bring it back.
    if (this.#isDropped) return;
    this.#begin();
    this.#save();
  }

  /** There is a new file. One of a scene that nobody changed yet waits for the first change, unless it `completes` the scene. */
  keepFiles(completes: boolean): void {
    if (completes) this.secure();
    if (this.#isKept) this.#save();
  }

  /** Keeps it although nobody here changed it, because the other places of it may lose it. */
  secure(): void {
    if (this.#isKept || this.#isDropped) return;
    this.#unsaved = { script: this.#project.script, ...this.#unsaved };
    this.#begin();
    this.#save();
  }

  /** From now on it is on the shelf, and a reload of this tab comes back to it. */
  #begin(): void {
    if (this.#isKept) return;
    this.#isKept = true;
    void this.#hold();
    remember(this.#project.id);
  }

  /** Resolves when the disk has all of it, or did not take it. A disk that does not answer holds nobody up for long. */
  async settled(): Promise<void> {
    if (!this.#saving && !this.#unfiled.length) return;
    const saved = this.#shelf.place.whole.then(() => this.#saving);
    const isLate = await Promise.race([saved.then(() => false), new Promise<true>((resolve) => setTimeout(resolve, SETTLE_MS, true))]);
    if (!isLate) return;
    const waiting = this.#unfiled.map(([name]) => name).concat(this.#filing ?? []);
    for (const name of waiting) {
      if (!this.#late.has(name)) this.unfiled(name, "late");
      this.#late.add(name);
    }
  }

  /** The page learned something about it, which is no reason to keep it. */
  note(change: Partial<Pick<Project, "script" | "name" | "isNamed" | "room" | "rest" | "conversation">>): void {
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

  /** Puts it back as it was, and goes on with it. */
  async take(removed: Removed): Promise<void> {
    await this.#shelf.putBack(removed);
    this.#isKept = true;
    this.#isDropped = false;
    this.#save();
  }

  get isDropped(): boolean {
    return this.#isDropped;
  }

  /** The list would show another scene. */
  get needsPicture(): boolean {
    return this.#isKept && this.#shelf.projects.isHere && this.#painted !== this.#project.script;
  }

  /** One of a scene that still waits for a file, so not `isWhole`, takes no place of a better one. */
  async paint(picture: Blob, script: string, isWhole: boolean): Promise<void> {
    if (!this.#isKept) return;
    this.#picture = picture;
    if (isWhole) this.#painted = script;
    else if (await this.#shelf.picture(this.#project.id).catch(() => undefined)) return;
    await this.#shelf.paint(this.#project.id, picture, script).catch(() => {});
  }

  /** Work by hand went on for long enough. */
  get needsVersion(): boolean {
    return this.#isKept && Math.abs(Date.now() - this.#versioned) >= VERSION_MS;
  }

  /** Keeps this scene of the project, so that somebody can go back to it. It gets the last picture that is there once `painted`. */
  keepVersion(script: string, isBroken: boolean, painted: Promise<void>): Promise<void> {
    // There is nothing in it to go back to.
    if (!this.#isKept || !script.trim()) return Promise.resolve();
    const version = { made: (this.#versioned = Date.now()), script, isBroken };
    this.#coming.add(version);
    // At once: when the disk is slow, the next scene has its picture before this one is written.
    const seen = painted.catch(() => {}).then(async () => ({ showsIt: this.#painted === script, picture: this.#picture ?? (await this.#shelf.picture(this.#project.id).catch(() => undefined)) }));
    const keep = async () => {
      const { picture, showsIt } = await seen;
      // The project comes first: a version without one is thrown away.
      await this.#saving;
      if (this.#isKept) await this.#shelf.keepVersion({ ...version, project: this.#project.id }, picture, showsIt);
    };
    return (this.#versioning = this.#versioning.then(keep).catch(() => {}).finally(() => this.#coming.delete(version)));
  }

  /** Lets this one go, and starts another one that nobody shares. */
  apart(first: Pick<Project, "name" | "script">): OpenProject {
    void this.leave();
    return OpenProject.start(this.#shelf, first, this.#engine);
  }

  /** Lets another page have it, once everything is on the disk or beside it. */
  async leave(): Promise<void> {
    // The disk may have space again.
    if (this.#notKept) this.#save();
    // It may never answer. The next page finds this then.
    if (!this.#shelf.projects.isHere) this.#leaveRest();
    await this.#saving;
    await this.#versioning;
    this.#leaveRest();
    removeEventListener("pagehide", this.#leaveRest);
    this.#letGo();
  }

  /**
   * Whether it is still the project that this page knows. A browser can keep a page for its back button
   * and give the project to another one until then.
   */
  async isCurrent(): Promise<boolean> {
    if (!this.#isKept) return true;
    this.#letGo();
    if (!(await this.#hold())) return false;
    const { id, version } = this.#project;
    return (await this.#shelf.read(id).catch(() => undefined))?.version === version;
  }

  /** What the disk does not have when this page goes away waits beside it. */
  #leaveRest = (): void => {
    this.leaving();
    if (this.#isKept && (Object.keys(this.#unsaved).length || this.#coming.size)) this.#shelf.leave({ project: this.#project, change: this.#unsaved, versions: [...this.#coming] });
  };

  #set(change: Partial<Project>): boolean {
    const isNew = Object.entries(change).some(([name, value]) => this.#project[name as keyof Project] !== value);
    if (!isNew) return false;
    const isOther = change.script !== undefined && change.script !== this.#project.script;
    const all = { ...change, ...(isOther && { changed: Date.now(), engine: this.#engine }) };
    this.#project = { ...this.#project, ...all };
    // The first time everything goes to the disk.
    this.#unsaved = { ...this.#unsaved, ...all };
    this.said();
    return true;
  }

  /** One write at a time. What changes in the meantime goes with the next one. */
  #save(): void {
    this.#saving ??= this.#write().finally(() => (this.#saving = null));
    if (this.#shelf.projects.isHere || this.#saysLate) return;
    this.#saysLate = true;
    setTimeout(() => this.#shelf.projects.isHere || this.#sayNotKept("lost"), SETTLE_MS);
  }

  #sayNotKept(why: NotKept | null): void {
    if (this.#notKept === why) return;
    this.#notKept = why;
    this.said();
  }

  async #write(): Promise<void> {
    let why = this.#notKept;
    while (this.#isKept && Object.keys(this.#unsaved).length) {
      const [project, change] = [this.#project, this.#unsaved];
      try {
        const version = await this.#shelf.write({ project, change });
        // A change that came in the meantime has a value of its own, and is still not on the disk.
        this.#unsaved = Object.fromEntries(Object.entries(this.#unsaved).filter(([name, value]) => change[name as keyof Project] !== value));
        why = null;
        if (version !== null) this.#project = { ...this.#project, version };
        else if (change.script !== undefined) this.#part();
      } catch (error) {
        why = whyNotKept(error);
        break;
      }
    }
    if (!why) this.#shelf.forget(this.#project.writer);
    this.#sayNotKept(why);
    // Files that wait for the browser do not hold up the next script.
    const [next] = this.#shelf.place.isHere ? this.#unfiled : [];
    if (why || !next) return;
    await this.#file(...next);
    return this.#write();
  }

  /** The disk only gets what the script names. Undo can bring a name back. */
  get #unfiled(): [string, Uint8Array][] {
    if (!this.#isKept) return [];
    return [...this.files].filter(([name, bytes]) => this.#filed.get(name) !== bytes && this.#project.script.includes(name));
  }

  async #file(name: string, bytes: Uint8Array): Promise<void> {
    // Also when it fails. To try again at each letter that somebody writes would take most of the time.
    this.#filed.set(name, bytes);
    this.#filing = name;
    await this.#shelf.fill(this.#project.id, name, bytes).catch((error) => this.unfiled(name, whyNotKept(error)));
    this.#filing = null;
  }

  /** Another page wrote this project or deleted it. What this one has goes on as a project of its own. */
  #part(): void {
    this.#letGo();
    this.#project = copyOf(this.#project);
    this.#unsaved = { script: this.#project.script };
    this.#painted = null;
    this.#versioned = 0;
    this.#filed.clear();
    void this.#hold();
    remember(this.#project.id);
    this.said();
    this.parted(this.#project.name);
  }

  async #hold(): Promise<boolean> {
    const release = await hold(this.#project.id);
    if (release) this.#has(release);
    return release !== null;
  }

  #has(release: () => void): void {
    this.#release = release;
    this.#shelf.opened.set(this.#project.id, {
      script: () => this.#project.script,
      forget: (names) => {
        // Undo can bring a name back, and its file goes to the disk again.
        for (const name of names) this.#filed.delete(name);
        if (this.#isKept) this.#save();
      },
    });
  }

  #letGo(): void {
    this.#release();
    this.#shelf.opened.delete(this.#project.id);
  }
}

/** The first line, or as many of its words as fit. */
export function nameFrom(request: string): string {
  const line = request.trim().split("\n")[0].trim();
  if (line.length <= LONGEST_NAME) return line;
  return line.slice(0, LONGEST_NAME + 1).replace(/\s+\S*$/, "").slice(0, LONGEST_NAME);
}
