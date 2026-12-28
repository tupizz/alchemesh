import { TO_EDITOR } from "../addresses.ts";
import { Play } from "../studio/icons.tsx";
import styles from "./about.module.css";
import { CARDS } from "./cards.ts";

/** Three demos. Each card opens the editor, where its demo plays. */
export function Demos() {
  return (
    <section className={styles.demos} aria-labelledby="demos">
      <h2 id="demos">Watch a scripted demo.</h2>
      <ul>
        {CARDS.map(({ id, ask }) => (
          <li key={id}>
            <a href={`${TO_EDITOR}?demo=${id}`}>
              <span>
                <img src={`/about/${id}.webp`} alt="" width={960} height={720} loading="lazy" decoding="async" />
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
