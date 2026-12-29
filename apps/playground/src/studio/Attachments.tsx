import { Cross } from "./icons.tsx";
import type { State } from "./state.ts";
import type { Studio } from "./studio.ts";

/** The pictures that go with the next message, and what the person should know about them before they go. */
export function Attachments({ studio, state: { attached, attachProblem, shown, moves, along }, leave }: { studio: Studio; state: State; leave: () => void }) {
  const most = studio.mostPictures;
  const isFull = attached.length > 0 && attached.length + (moves && along !== "here" ? 0 : shown) > most;
  return (
    <>
      {(attachProblem || isFull) && (
        <p className="attach-problem" role="alert">
          {attachProblem ?? `The model keeps the last ${most} pictures.`}
        </p>
      )}
      {attached.length > 0 && (
        <ul className="shots" aria-label="Pictures for this message">
          {attached.map(({ id, url }, i) => (
            <li key={id} className="shot" aria-busy={!url || undefined}>
              {url ? <img src={url} alt={`Picture ${i + 1}`} /> : <span className="spinner" />}
              <button
                type="button"
                aria-label={`Take out picture ${i + 1}`}
                onClick={() => {
                  studio.detach(id);
                  leave();
                }}
              >
                <Cross />
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
