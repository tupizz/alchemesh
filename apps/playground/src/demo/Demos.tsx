/** Lets a person choose a demo. It fits any width, and knows nothing about where it is. */
import "./demos.css";
import { useState } from "react";
import { Play } from "../studio/icons.tsx";
import { DEMOS, FIRST, type Listed } from "./demos.ts";

export function Demos({ play }: { play: (demo: Listed) => void }) {
  const [hasMore, setHasMore] = useState(false);
  const card = (demo: Listed, i: number, all: readonly Listed[]) => (
    <li key={demo.id}>
      {/* The first new card takes the place of the button that opened them. */}
      <button type="button" autoFocus={all !== FIRST && i === 0} onClick={() => play(demo)}>
        <span className="still">
          <img src={`/demos/${demo.id}.webp`} alt="" width={480} height={360} loading="lazy" decoding="async" />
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
