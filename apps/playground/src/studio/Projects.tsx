import { useEffect, useRef, useState } from "react";
import { Bring } from "../handover/Bring.tsx";
import { hold, lockOf } from "../projects/locks.ts";
import { type Project, type Removed, type Shelf, whyNotKept } from "../projects/shelf.ts";
import type { Version } from "../projects/versions.ts";
import { canGoBack } from "./commands.ts";
import { Cross, Duplicate, Plus, Trash } from "./icons.tsx";
import { Radios } from "./Radios.tsx";
import type { State } from "./state.ts";
import type { Studio } from "./studio.ts";
import { Versions } from "./Versions.tsx";

interface Card {
  project: Project;
  picture: Blob | null;
  /** The address of the picture in this page. */
  address: string | null;
  isElsewhere: boolean;
  /** It stays in its place until the list closes, so that it can come back. */
  removed: Removed | null;
}

const LONGEST_NAME = 80;

/** Everything that this browser keeps, and the earlier versions of the project that is open. */
export function Projects({ studio, shelf, state }: { studio: Studio; shelf: Shelf; state: State }) {
  const dialog = useRef<HTMLDialogElement>(null);
  /** `null` until they are read. */
  const [cards, setCards] = useState<Card[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** `null` until they are read. There are none when this browser does not give them. */
  const [versions, setVersions] = useState<Version[] | null>(null);
  /** Gives back the projects that "Undo" can still bring back. No other page throws their versions away until then. */
  const releases = useRef(new Map<string, () => void>());
  const { listing } = state;
  const isShown = listing !== null;
  const hasNone = versions?.length === 0 || !!studio.project?.isDropped;
  const panel = listing === "versions" && canGoBack(state) && !hasNone ? "versions" : "projects";

  const read = async () => {
    const next = await toCards(shelf, state.project?.id);
    if (!dialog.current?.open) {
      forget(next);
      return next;
    }
    setCards((before) => {
      const gone = (before ?? []).flatMap((card, at) => (card.removed && next.every(({ project }) => project.id !== card.project.id) ? [{ card, at }] : []));
      forget((before ?? []).filter((card) => !gone.some((one) => one.card === card)));
      return gone.reduce((cards, { card, at }) => cards.toSpliced(at, 0, card), next);
    });
    return next;
  };
  useEffect(() => {
    if (!isShown) return;
    // A browser that runs out of space deletes what nobody asked it to keep.
    void navigator.storage?.persist?.().catch(() => {});
    // At once, so that Escape has something to close. What it shows comes after it.
    dialog.current?.showModal();
    let isOver = false;
    const come = async () => {
      await studio.paint().catch(() => {});
      await read();
      if (isOver) return;
      const versions = await studio.versions().catch(() => []);
      if (!isOver) setVersions(versions);
    };
    void come();
    // Another tab can have changed all of it since.
    const look = () => document.hidden || void read();
    document.addEventListener("visibilitychange", look);
    return () => {
      isOver = true;
      setVersions(null);
      document.removeEventListener("visibilitychange", look);
      dialog.current?.close();
      setCards((before) => {
        forget(before);
        // "Undo" ends with the list.
        for (const { project, removed } of before ?? []) if (removed) void forgetWhole(project);
        return null;
      });
      setProblem(null);
    };
  }, [isShown]);

  const giveBack = (id: string) => {
    releases.current.get(id)?.();
    releases.current.delete(id);
  };
  const forgetWhole = async ({ id }: Project) => {
    // "Undo" can still be at work when the list closes. When the disk does not say, the next page finds out.
    const isGone = await shelf.read(id).then((project) => !project, () => false);
    if (isGone) {
      studio.kept.forget(id);
      await shelf.removeVersions(id).catch(() => {});
    }
    giveBack(id);
  };

  const attempt = async (work: Promise<unknown>): Promise<boolean> => {
    setProblem(null);
    try {
      await work;
      return true;
    } catch (error) {
      setProblem(whyNotKept(error) === "full" ? "This browser has no space left." : "This browser did not save that. Reload the page.");
      return false;
    }
  };
  const isOpen = ({ id }: Project) => id === state.project?.id;
  const rename = async (project: Project, name: string) => {
    const change = { name, isNamed: true };
    setCards((before) => before?.map((card) => (card.project.id === project.id ? { ...card, project: { ...project, ...change } } : card)) ?? null);
    if (isOpen(project)) studio.project!.keep(change);
    else await attempt(shelf.rename(project.id, name));
  };
  const duplicate = async ({ id }: Project) => {
    if (await attempt(shelf.duplicate(id).then((copy) => copy && studio.kept.copy(id, copy)))) await read();
  };
  const remove = async ({ id }: Project) => {
    let release: (() => void) | null = null;
    if (id === state.project?.id) studio.project!.drop();
    else
      // A tab that closes gives its project back a moment later. A click is lost only when the list shows why.
      while (!(release = await hold(id))) {
        const shown = (await read()).find(({ project }) => project.id === id);
        if (!shown || shown.isElsewhere) return;
      }
    await attempt(
      shelf.remove(id).then(async (removed) => {
        if (!removed) return void (await read());
        setCards((before) => before?.map((card) => (card.project.id === id ? { ...card, removed } : card)) ?? null);
      }),
    );
    if (release) releases.current.set(id, release);
  };
  const bringBack = async ({ project, removed }: Card) => {
    const work = isOpen(project) ? studio.project!.take(removed!) : shelf.putBack(removed!);
    if (!(await attempt(work))) return;
    giveBack(project.id);
    setCards((before) => before?.map((card) => (card.project.id === project.id ? { ...card, project: removed!.project, removed: null } : card)) ?? null);
  };
  const open = (project: Project) => {
    studio.list(null);
    if (!isOpen(project)) studio.go({ id: project.id });
  };
  const leave = () => studio.list(null);
  const goBack = (version: Version) => {
    leave();
    void studio.goBack(version);
  };
  const branch = async (version: Version) => {
    let copy: string | null = null;
    if (!(await attempt(shelf.branch(version).then((id) => void (copy = id)))) || !copy) return;
    studio.kept.copy(version.project, copy);
    leave();
    studio.go({ id: copy });
  };

  return (
    <dialog ref={dialog} className="connect projects" aria-label="Projects" onCancel={leave} onClick={(event) => event.target === event.currentTarget && leave()}>
      {cards && (
        <div className="sheet">
          <div className="title">
            {canGoBack(state) ? (
              <Radios
                label="Kept in this browser"
                className="halves"
                areTabs
                options={[
                  { id: "projects", face: "Projects" },
                  { id: "versions", face: "Versions", attributes: { disabled: !versions || hasNone } },
                ]}
                chosen={panel}
                onChoose={studio.list.bind(studio)}
              />
            ) : (
              <h2>Projects</h2>
            )}
            <button type="button" className="icon" aria-label="Close" data-tip data-keys="Escape" onClick={leave}>
              <Cross />
            </button>
          </div>
          {problem && <p role="alert">{problem}</p>}
          {panel === "versions" ? (
            versions && <Versions shelf={shelf} versions={versions} now={studio.document.settled} goBack={goBack} branch={(version) => void branch(version)} />
          ) : (
            <>
              <Bring />
              <div className="shelf" role="tabpanel" aria-label="Projects">
                <button
                  type="button"
                  className="new"
                  onClick={() => {
                    leave();
                    studio.perform("new-project");
                  }}
                >
                  <Plus />
                  New project
                </button>
                <ul>
                  {cards.map((card) => {
                    const { project, address, isElsewhere, removed } = card;
                    if (removed)
                      return (
                        <li key={project.id} className="gone">
                          <span>{project.name}</span>
                          <button type="button" className="way" onClick={() => void bringBack(card)}>
                            Undo
                          </button>
                        </li>
                      );
                    return (
                      <li key={project.id} aria-label={project.name} aria-current={isOpen(project) || undefined}>
                        <button type="button" className="picture" aria-label={isElsewhere ? "In another tab" : "Open"} data-tip disabled={isElsewhere} onClick={() => open(project)}>
                          {address && <img src={address} alt="" />}
                          {isElsewhere && <span>In another tab</span>}
                        </button>
                        <div className="naming">
                          <NameField key={project.name} name={project.name} isFixed={isElsewhere} rename={(name) => void rename(project, name)} />
                          <button type="button" className="icon" aria-label="Duplicate" data-tip onClick={() => void duplicate(project)}>
                            <Duplicate />
                          </button>
                          <button type="button" className="icon" aria-label="Delete" data-tip disabled={isElsewhere} onClick={() => void remove(project)}>
                            <Trash />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </>
          )}
        </div>
      )}
    </dialog>
  );
}

function NameField({ name, isFixed, rename }: { name: string; isFixed: boolean; rename: (name: string) => void }) {
  return (
    <input
      aria-label="Name"
      defaultValue={name}
      readOnly={isFixed}
      maxLength={LONGEST_NAME}
      autoComplete="off"
      spellCheck={false}
      onBlur={({ target }) => {
        const next = target.value.trim();
        if (next && next !== name) rename(next);
        else target.value = name;
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key !== "Escape") return;
        // It takes back the name, and does not close the list.
        event.preventDefault();
        event.currentTarget.value = name;
        event.currentTarget.blur();
      }}
    />
  );
}

/** The projects that some page has open. */
async function heldNow(): Promise<Set<string | undefined>> {
  const locks = await navigator.locks?.query().catch(() => null);
  return new Set(locks?.held?.map(({ name }) => name));
}

async function toCards(shelf: Shelf, open: string | undefined): Promise<Card[]> {
  const [projects, held] = await Promise.all([shelf.all().catch(() => []), heldNow()]);
  return Promise.all(
    projects.map(async (project) => {
      const picture = (await shelf.picture(project.id).catch(() => undefined)) ?? null;
      return { project, picture, address: picture && URL.createObjectURL(picture), isElsewhere: project.id !== open && held.has(lockOf(project.id)), removed: null };
    }),
  );
}

const forget = (cards: Card[] | null) => {
  for (const { address } of cards ?? []) if (address) URL.revokeObjectURL(address);
};
