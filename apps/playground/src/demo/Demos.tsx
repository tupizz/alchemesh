/** Lets a person choose a demo. It fits any width, and knows nothing about where it is. */
import "./demos.css";
import { Play } from "../studio/icons.tsx";
import { DEMOS, type Listed } from "./demos.ts";

export function Demos({ play }: { play: (demo: Listed) => void }) {
  return (
    <section className="demos" aria-labelledby="demos-title">
      <h2 id="demos-title">Scripted demos</h2>
      <ul>
        {DEMOS.map((demo) => (
          <li key={demo.id}>
            <button type="button" onClick={() => play(demo)}>
              <span className="still">
                <img src={`/demos/${demo.id}.webp`} alt="" width={480} height={360} loading="lazy" decoding="async" />
                <Play />
              </span>
              {demo.ask}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
