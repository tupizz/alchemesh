import { useSyncExternalStore } from "react";
import { HANDOVER, HOME } from "../addresses.ts";
import { Cross } from "../studio/icons.tsx";
import { taker } from "./take.ts";

/** In a browser that hides the projects of the first address from a frame, one click brings them. A link is never blocked, as a window can be. */
export function Bring() {
  const { isHidden } = useSyncExternalStore(taker.subscribe, () => taker.state, () => taker.state);
  if (!isHidden) return null;
  return (
    <p className="bring">
      <a className="way" href={HOME + HANDOVER} target="_blank" rel="opener">
        Bring projects from {new URL(HOME).hostname}
      </a>
      <button type="button" className="icon" aria-label="Not now" data-tip onClick={() => taker.putAway()}>
        <Cross />
      </button>
    </p>
  );
}
