import { TO_EDITOR } from "../addresses.ts";
import { FIRST } from "../demo/demos.ts";
import { Play } from "../studio/icons.tsx";
import styles from "./about.module.css";

/** The first three demos. Each card opens the editor, where its demo plays. */
export function Demos() {
  return (
    <section className={styles.demos} aria-labelledby="demos">
      <h2 id="demos">Watch a scripted demo.</h2>
      <ul>
        {FIRST.map(({ id, ask }) => (
          <li key={id}>
            <a href={`${TO_EDITOR}?demo=${id}`}>
              <span>
                <img src={`/demos/${id}.webp`} alt="" width={480} height={360} loading="lazy" decoding="async" />
                <Play />
              </span>
              {ask}
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
