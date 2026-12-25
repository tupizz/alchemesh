import { useEffect, useRef, useState } from "react";
import { lockOf } from "../projects/open-project.ts";
import { type Project, type Shelf, whyNotKept } from "../projects/shelf.ts";
import { Cross, Duplicate, Plus, Trash } from "./icons.tsx";
import type { State } from "./state.ts";
import type { Studio } from "./studio.ts";

interface Card {
  project: Project;
  picture: Blob | null;
  /** The address of the picture in this page. */
  address: string | null;
  isElsewhere: boolean;
}

const LONGEST_NAME = 80;

/** Everything that this browser keeps. */
export function Projects({ studio, shelf, state }: { studio: Studio; shelf: Shelf; state: State }) {
  const dialog = useRef<HTMLDialogElement>(null);
  /** `null` until they are read. */
  const [cards, setCards] = useState<Card[] | null>(null);
  /** It stays in its place until the list closes, so that it can come back. */
  const [deleted, setDeleted] = useState<ReadonlySet<string>>(new Set());
  const [problem, setProblem] = useState<string | null>(null);
  const { listing } = state;

  const read = async () => {
    const next = await toCards(shelf, state.project?.id);
    if (!dialog.current?.open) return forget(next);
    setCards((before) => {
      forget(before);
      return next;
    });
  };
  useEffect(() => {
    if (!listing) return;
    // A browser that runs out of space deletes what nobody asked it to keep.
    void navigator.storage?.persist?.().catch(() => {});
    // At once, so that Escape has something to close. What it shows comes after it.
    dialog.current?.showModal();
    void studio.paint().catch(() => {}).then(read);
    return () => {
      dialog.current?.close();
      setCards((before) => {
        forget(before);
        return null;
      });
      setDeleted(new Set());
      setProblem(null);
    };
  }, [listing]);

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
    else await attempt(shelf.write({ ...project, ...change }));
  };
  const duplicate = async (project: Project) => (await attempt(shelf.duplicate(project))) && read();
  const remove = async (project: Project) => {
    if (isOpen(project)) studio.project!.drop();
    if (await attempt(shelf.remove(project.id))) setDeleted((before) => new Set(before).add(project.id));
  };
  const bringBack = async ({ project, picture }: Card) => {
    if (isOpen(project)) studio.project!.take();
    else if (!(await attempt(shelf.write(project)))) return;
    if (picture) await shelf.paint(project.id, picture).catch(() => {});
    setDeleted((before) => new Set([...before].filter((id) => id !== project.id)));
  };
  const open = (project: Project) => {
    studio.list(false);
    if (!isOpen(project)) studio.go({ id: project.id });
  };
  const leave = () => studio.list(false);

  return (
    <dialog ref={dialog} className="connect projects" aria-label="Projects" onCancel={leave} onClick={(event) => event.target === event.currentTarget && leave()}>
      {cards && (
        <div className="sheet">
          <div className="title">
            <h2>Projects</h2>
            <button type="button" className="icon" aria-label="Close" onClick={leave}>
              <Cross />
            </button>
          </div>
          {problem && <p role="alert">{problem}</p>}
          <div className="shelf">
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
                const { project, address, isElsewhere } = card;
                if (deleted.has(project.id))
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
                    <button type="button" className="picture" aria-label={isElsewhere ? "In another tab" : "Open"} disabled={isElsewhere} onClick={() => open(project)}>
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

async function toCards(shelf: Shelf, open: string | undefined): Promise<Card[]> {
  const [projects, locks] = await Promise.all([shelf.all().catch(() => []), navigator.locks?.query().catch(() => null)]);
  const held = new Set(locks?.held?.map(({ name }) => name));
  return Promise.all(
    projects.map(async (project) => {
      const picture = (await shelf.picture(project.id).catch(() => undefined)) ?? null;
      return { project, picture, address: picture && URL.createObjectURL(picture), isElsewhere: project.id !== open && held.has(lockOf(project.id)) };
    }),
  );
}

const forget = (cards: Card[] | null) => {
  for (const { address } of cards ?? []) if (address) URL.revokeObjectURL(address);
};
