import { type CSSProperties, useEffect, useRef, useState } from "react";
import { nextDay } from "../next-day.ts";
import { FULL_DAY } from "../room/protocol.ts";
import { copy } from "./clipboard.ts";
import { Check, Invite, Link } from "./icons.tsx";
import { PrivacyLink } from "./PrivacyLink.tsx";
import { explainLostFile } from "./problems.ts";
import type { State } from "./state.ts";
import type { Studio } from "./studio.ts";
import type { RoomState, Somebody } from "./together.ts";

/** More faces than this become a number. */
const MOST_FACES = 4;

/** Who is in the scene, and the way to bring more. */
export function People({ studio, state }: { studio: Studio | null; state: State }) {
  const menu = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState<"edit" | "view" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [waits, setWaits] = useState(false);
  /** The first click on "Delete" only asks. */
  const [asks, setAsks] = useState(false);
  const { room } = state;
  const isMaking = waits && !room;

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), 2400);
    return () => clearTimeout(timer);
  }, [copied]);

  const copyLink = async (which: "edit" | "view", link: Promise<string>) => {
    if (await copy(link)) setCopied(which);
  };
  const invite = async () => {
    if (room) return menu.current?.togglePopover();
    if (waits) return;
    menu.current?.hidePopover();
    setProblem(null);
    setWaits(true);
    try {
      await copyLink("edit", studio!.invite());
    } catch (error) {
      setProblem(explainLostFile(error)?.text ?? (error as Error).message);
    }
    setWaits(false);
    menu.current?.showPopover();
  };

  const { inviting } = state;
  useEffect(() => {
    if (!inviting) return;
    studio?.showInvitation(false);
    void invite();
  }, [inviting]);
  if (!studio || (!room && !state.canInvite)) return null;

  /** The second click of a double click is not an answer: the question was not there when it began. */
  const remove = async (clicks: number) => {
    if (!asks) return setAsks(true);
    if (clicks > 1) return;
    setProblem(null);
    setWaits(true);
    const isDeleted = await studio.deleteRoom();
    setWaits(false);
    if (isDeleted) menu.current?.hidePopover();
    else setProblem("The scene was not deleted. Try again.");
  };
  const close = () => {
    setAsks(false);
    setProblem(null);
  };

  return (
    <>
      {room && !(room.isLive && room.isSaved) && !state.opening && (
        <p className="away" role="status">
          {room.isLive ? "Not saved" : room.isOffline ? "Offline" : "Reconnecting"}
        </p>
      )}
      {room && <Faces studio={studio} room={room} />}
      <button type="button" className="wide invite" aria-label="Invite" data-tip disabled={waits || !state.ready} onPointerDown={(event) => room && event.preventDefault()} onClick={() => void invite()}>
        <span className="swap" data-icons>
          <i data-shown={!isMaking}>
            <Invite />
          </i>
          <i data-shown={isMaking} className="spinner" />
        </span>
        <span>Invite</span>
      </button>
      <div id="invite" ref={menu} popover="auto" role="dialog" aria-label="Invite" onToggle={({ newState }) => newState === "closed" && close()}>
        {room && (
          <>
            {room.links.edit && <LinkRow name="Can edit" copied={copied === "edit"} copy={() => void copyLink("edit", Promise.resolve(room.links.edit!))} />}
            <LinkRow name="Can view" copied={copied === "view"} copy={() => void copyLink("view", Promise.resolve(room.links.view))} />
            <NameField key={room.me.name} me={room.me} rename={(name) => studio.rename(name)} />
            <div className="leave">
              <button type="button" className="quiet" popoverTarget="invite" onClick={() => studio.leaveRoom()}>
                Leave
              </button>
              {room.canEdit && (
                <button type="button" className="quiet" data-asks={asks} disabled={waits} onClick={(event) => void remove(event.detail)}>
                  {asks ? "Delete for everyone" : "Delete"}
                </button>
              )}
              <PrivacyLink />
            </div>
          </>
        )}
        {problem && <p role="alert">{problem === FULL_DAY ? FULL_DAY.replace("tomorrow", nextDay()) : problem}</p>}
        {problem && problem !== FULL_DAY && !room && (
          <button type="button" className="way" onClick={() => void invite()}>
            Try again
          </button>
        )}
      </div>
    </>
  );
}

function Faces({ studio, room: { people, following } }: { studio: Studio; room: RoomState }) {
  const shown = people.length > MOST_FACES ? people.slice(0, MOST_FACES - 1) : people;
  return (
    <ul className="faces" aria-label="People">
      {shown.map(({ id, name, color }) => (
        <li key={id}>
          <button type="button" aria-label={`Follow ${name}`} data-tip aria-pressed={following === id} style={{ "--person": color } as CSSProperties} onClick={() => studio.follow(id)}>
            {initials(name)}
          </button>
        </li>
      ))}
      {shown.length < people.length && <li className="more">+{people.length - shown.length}</li>}
    </ul>
  );
}

function LinkRow({ name, copied, copy }: { name: string; copied: boolean; copy: () => void }) {
  return (
    <div className="link-row">
      <span>{name}</span>
      <button type="button" className="way" aria-label={copied ? "Copied" : `Copy link, ${name.toLowerCase()}`} onClick={copy}>
        {copied ? <Check /> : <Link />}
        {copied ? "Copied" : "Copy link"}
      </button>
    </div>
  );
}

function NameField({ me, rename }: { me: Omit<Somebody, "id">; rename: (name: string) => void }) {
  return (
    <label className="me" style={{ "--person": me.color } as CSSProperties}>
      <i />
      <input
        aria-label="Your name"
        defaultValue={me.name}
        maxLength={24}
        autoComplete="off"
        spellCheck={false}
        onBlur={(event) => event.target.value !== me.name && rename(event.target.value)}
        onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
      />
    </label>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => [...word][0])
    .join("")
    .toUpperCase();
