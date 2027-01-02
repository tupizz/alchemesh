/** Lets a person choose a demo. It fits any width, and knows nothing about where it is. */
import "./demos.css";
import { useEffect, useRef, useState } from "react";
import { Play } from "../studio/icons.tsx";
import { DEMOS, FIRST, type Listed } from "./demos.ts";

/** Smaller than this, nobody would see more in the film than in the picture. */
const WIDE_PX = 240;

/** Over the picture of a large card: it plays once in sight, and again under the pointer. Five seconds need no button to stop them. */
function Clip({ id, ready }: { id: string; ready: boolean }) {
  const film = useRef<HTMLVideoElement>(null);
  const [isPlaying, setPlaying] = useState(false);
  const wait = !ready && typeof window !== "undefined" && matchMedia("(pointer: coarse)").matches;
  useEffect(() => {
    // The tablet has room for the large card. Give its first scene the connection first.
    if (wait) return;
    const card = film.current!.closest("button")!;
    if (card.clientWidth < WIDE_PX || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const start = () => void film.current?.play().catch(() => {});
    const sight = new IntersectionObserver(
      (seen) => {
        const { isIntersecting } = seen.at(-1)!;
        if (!isIntersecting) return;
        sight.disconnect();
        start();
      },
      { threshold: 0.6 },
    );
    sight.observe(card);
    card.addEventListener("pointerenter", start);
    return () => {
      sight.disconnect();
      card.removeEventListener("pointerenter", start);
    };
  }, [wait]);
  return <video ref={film} src={`/demos/${id}.mp4`} preload="none" muted playsInline aria-hidden="true" data-playing={isPlaying} onPlaying={() => setPlaying(true)} onEnded={() => setPlaying(false)} />;
}

export function Demos({ play, ready }: { ready: boolean; play: (demo: Listed) => void }) {
  const [hasMore, setHasMore] = useState(false);
  const card = (demo: Listed, i: number, all: readonly Listed[]) => (
    <li key={demo.id}>
      {/* The first new card takes the place of the button that opened them. */}
      <button type="button" autoFocus={all !== FIRST && i === 0} onClick={() => play(demo)}>
        <span className="still">
          <img src={`/demos/${demo.id}.webp`} alt="" width={480} height={360} loading="lazy" decoding="async" />
          {demo.hasClip && <Clip id={demo.id} ready={ready} />}
          <Play />
        </span>
        {demo.ask}
      </button>
    </li>
  );
  return (
    <section className="demos" aria-labelledby="demos-title">
      <h2 id="demos-title">Scripted demos</h2>
      <ul>{FIRST.map(card)}</ul>
      {hasMore ? (
        <ul className="rest">{DEMOS.slice(FIRST.length).map(card)}</ul>
      ) : (
        <button type="button" className="more-demos" onClick={() => setHasMore(true)}>
          More demos
        </button>
      )}
    </section>
  );
}
