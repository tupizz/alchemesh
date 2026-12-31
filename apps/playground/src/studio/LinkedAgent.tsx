import { Cross } from "./icons.tsx";
import type { State } from "./state.ts";
import type { Studio } from "./studio.ts";

interface Props {
  studio: Studio | null;
  state: State;
}

/** Who works in this scene from outside, and the way to end it. */
export function LinkedAgent({ studio, state: { linked } }: Props) {
  return (
    linked && (
      <button type="button" className="quiet agent" aria-label={`Disconnect ${linked}`} onClick={() => studio?.disconnectMcp()}>
        <span>{linked}</span> ×
      </button>
    )
  );
}

/** The same beside the tabs of a phone. The name looks like a tab there, so only the cross ends it. */
export function LinkedBeside({ studio, state: { linked } }: Props) {
  return (
    linked && (
      <p className="linked">
        <span>{linked}</span>
        <button type="button" className="icon" aria-label={`Disconnect ${linked}`} onClick={() => studio?.disconnectMcp()}>
          <Cross />
        </button>
      </p>
    )
  );
}
