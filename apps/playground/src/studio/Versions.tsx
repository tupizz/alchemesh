import { type RefObject, useEffect, useRef, useState } from "react";
import type { Shelf } from "../projects/shelf.ts";
import type { Version } from "../projects/versions.ts";
import { Broken, Duplicate } from "./icons.tsx";

const DAY_MS = 86_400_000;
/** A picture is there a little before somebody scrolls to it. */
const AHEAD = "200px";

interface Props {
  shelf: Shelf;
  /** The newest one comes first. */
  versions: readonly Version[];
  /** The script of now. */
  now: string;
  goBack: (version: Version) => void;
  branch: (version: Version) => void;
}

/** The earlier scenes of the open project, by day. */
export function Versions({ shelf, versions, now, goBack, branch }: Props) {
  const list = useRef<HTMLDivElement>(null);
  return (
    <div className="shelf" role="tabpanel" aria-label="Versions" ref={list}>
      {byDay(versions).map(({ day, versions }) => (
        <section key={day} aria-label={day}>
          <h3>{day}</h3>
          <ul>
            {versions.map((version) => {
              const { id, made, script, isBroken } = version;
              const isNow = script === now;
              const time = new Date(made).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
              const name = `${isNow ? "Now" : "Go back to"} ${time}, ${day}${isBroken ? ", with an error" : ""}`;
              return (
                <li key={id} aria-current={isNow || undefined}>
                  <button type="button" className="picture" aria-label={name} onClick={() => goBack(version)}>
                    <Picture shelf={shelf} id={id} list={list} />
                    {isBroken && <Broken />}
                  </button>
                  <div className="naming">
                    <time dateTime={new Date(made).toISOString()}>{time}</time>
                    <button type="button" className="icon" aria-label="Continue in a new project" data-tip onClick={() => branch(version)}>
                      <Duplicate />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Read from the disk when it comes into sight. */
function Picture({ shelf, id, list }: { shelf: Shelf; id: number; list: RefObject<HTMLDivElement | null> }) {
  const place = useRef<HTMLElement>(null);
  const [address, setAddress] = useState<string | null>(null);
  useEffect(() => {
    let made: string | null = null;
    let isGone = false;
    const observer = new IntersectionObserver(
      async ([{ isIntersecting }]) => {
        if (!isIntersecting) return;
        observer.disconnect();
        const picture = await shelf.versionPicture(id).catch(() => undefined);
        if (picture && !isGone) setAddress((made = URL.createObjectURL(picture)));
      },
      { root: list.current, rootMargin: AHEAD },
    );
    observer.observe(place.current!);
    return () => {
      isGone = true;
      observer.disconnect();
      if (made) URL.revokeObjectURL(made);
    };
  }, [shelf, id]);
  return <i ref={place}>{address && <img src={address} alt="" />}</i>;
}

function byDay(versions: readonly Version[]): { day: string; versions: Version[] }[] {
  const days = new Map<string, Version[]>();
  for (const version of versions) {
    const day = dayOf(new Date(version.made));
    days.set(day, [...(days.get(day) ?? []), version]);
  }
  return [...days].map(([day, versions]) => ({ day, versions }));
}

function dayOf(made: Date): string {
  const now = new Date();
  // Noon to noon, because a day is an hour shorter or longer when the clocks change.
  const ago = Math.round((new Date(now).setHours(12, 0, 0, 0) - new Date(made).setHours(12, 0, 0, 0)) / DAY_MS);
  if (ago === 0) return "Today";
  if (ago === 1) return "Yesterday";
  return made.toLocaleDateString("en", { day: "numeric", month: "long", ...(made.getFullYear() !== now.getFullYear() && { year: "numeric" }) });
}
