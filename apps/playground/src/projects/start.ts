/** What the page opens with: a link, a shared scene, or the work of last time. */
import { DEMOS, type Listed } from "../demo/demos.ts";
import { FIRST_SCRIPT } from "../demo/scenes.ts";
import { taker } from "../handover/take.ts";
import { fromHash as toRoom, type Key, toHash, toView } from "../room/key.ts";
import { fromHash, type Seen } from "../studio/share.ts";
import { OpenProject, remember, remembered } from "./open-project.ts";
import { type NotKept, type Project, Shelf, whyNotKept } from "./shelf.ts";

export interface Start {
  script: string;
  problem: string | null;
  /** How whoever made the link saw the scene. */
  seen: Seen | null;
  /** A link brought the script, and this browser had no project with it. */
  isLinked?: boolean;
  /** The room to go into. Its script comes later. */
  invited: Key | null;
  /** `null` when this browser keeps nothing. */
  project: OpenProject | null;
  shelf: Shelf | null;
  /** The browser has not given the projects yet. */
  isLate: boolean;
  notKept: NotKept | null;
  /** The demo that plays in it at once. */
  demo?: Listed;
}

/** A project by its id, one for a demo, an empty one, or whatever the address and this tab had. */
export type Wanted = { id: string } | { demo: Listed } | "new" | null;

/** A tab with this has an empty project that nobody wrote in yet. */
const NEW = "new";
export const LAMP = { name: "Desk lamp", script: FIRST_SCRIPT };
export const UNTITLED = "Untitled";

let shelf: Shelf | null = null;

export async function start(wanted: Wanted, engine: string): Promise<Start> {
  let kept: Shelf | null = null;
  let notKept: NotKept | null = null;
  let isLate = false;
  try {
    shelf ??= new Shelf();
    isLate = !(await shelf.projects.isSoon());
    kept = shelf;
    if (!isLate) {
      await kept.takeLeft().catch(() => {});
      await taker.ahead(kept);
    }
  } catch (error) {
    // Without a place to keep it, the page works as it always did.
    if (whyNotKept(error) === "newer") notKept = "newer";
  }
  const first = await firstOf(wanted, kept, isLate, engine);
  return { problem: null, seen: null, invited: null, ...first, shelf: kept, isLate, notKept };
}

type First = Pick<Start, "script" | "project"> & Partial<Start>;

/** The demo that the address asks for, as in `/?demo=camper-van`. What follows `#` is the work of somebody, and goes first. */
const demoOf = ({ hash, search }: Location): Listed | undefined => {
  const id = new URLSearchParams(search).get("demo");
  return hash ? undefined : DEMOS.find((demo) => demo.id === id);
};

/** While the browser is late with the projects it looks for none, and starts one of its own. */
async function firstOf(wanted: Wanted, shelf: Shelf | null, isLate: boolean, engine: string): Promise<First> {
  const begin = (first: Pick<Project, "name" | "script"> & Partial<Project>, files?: ReadonlyMap<string, Uint8Array>): First => ({
    script: first.script,
    project: shelf && OpenProject.start(shelf, first, engine, files),
  });
  /** `null` when another tab has it. */
  const open = async (project: Project): Promise<First | null> => {
    const open = await OpenProject.open(shelf!, project, engine);
    return open && { script: open.script, project: open, invited: open.room };
  };
  /** Another one, with the files of a project that another tab has. */
  const beside = async (project: Project, first: Parameters<typeof begin>[0]) => {
    const begun = begin(first, await shelf!.files(project));
    void begun.project!.awaitFiles(project);
    return begun;
  };
  const all = () => (isLate ? [] : (shelf?.all().catch(() => []) ?? []));

  const listed = wanted ? null : demoOf(location);
  if (listed) return firstOf({ demo: listed }, shelf, isLate, engine);
  if (wanted === "new") {
    remember(NEW);
    return begin({ name: UNTITLED, script: "" });
  }
  if (wanted && "demo" in wanted) {
    const { demo } = wanted;
    const known = (await all()).find((project) => isAsPlayed(project, demo));
    const again = known && (await OpenProject.open(shelf!, known, engine));
    // Another tab can have changed it until it let go.
    if (again && again.script !== known.script) await again.leave();
    else if (again) return { script: "", project: again, demo };
    return { ...begin({ name: demo.name, isNamed: true, script: "" }), demo };
  }
  if (!wanted) {
    const invited = toRoom(location.hash);
    if (invited) {
      const code = invited.access === "edit" ? invited.code : null;
      const known = await withKey(invited, await all());
      const shared = { name: "Shared scene", script: "", room: code };
      // Whoever only looks changes nothing of the project, so it stays closed and only gives its files.
      const first = known ? ((code && (await open(known))) || (await beside(known, shared))) : begin(shared);
      return { ...first, invited };
    }
    try {
      const linked = await fromHash(location.hash);
      if (linked) {
        const { script, seen } = linked;
        const known = (await all()).find((project) => project.script === script);
        const own = known && (await open(known));
        if (own) return { ...own, seen };
        const first = { name: UNTITLED, script };
        return { ...(known ? await beside(known, first) : begin(first)), isLinked: true, seen };
      }
    } catch {
      return { ...begin(LAMP), problem: "This link is damaged, so its scene cannot be opened." };
    }
  }
  const id = wanted?.id ?? remembered();
  if (id === NEW) return begin({ name: UNTITLED, script: "" });
  const project = id && !isLate && (await shelf?.read(id).catch(() => undefined));
  // A tab that was duplicated has the id of the first one.
  if (project) return (await open(project)) ?? beside(project, { name: `${project.name} copy`, isNamed: true, script: project.script });
  const [last] = await all();
  return (last && (await open(last))) || begin(LAMP);
}

/** The project that is this shared scene. It has the code to edit, which the link to look does not say. */
async function withKey(invited: Key, projects: readonly Project[]): Promise<Project | undefined> {
  for (const project of projects) {
    const { room } = project;
    if (room === null) continue;
    const { code } = invited.access === "edit" ? { code: room } : await toView({ access: "edit", code: room });
    if (code === invited.code) return project;
  }
}

/** Nobody changed, named or shared what the demo made, so the demo can play in it again. */
const isAsPlayed = ({ demo, script, name, room, conversation }: Project, { id, name: first }: Listed): boolean =>
  demo?.id === id && demo.script === script && name === first && room === null && !conversation;

/** The address of a project says how to get into its shared scene, and nothing else. */
export const addressOf = (invited: Key | null): string => location.pathname + (invited ? toHash(invited) : "");
