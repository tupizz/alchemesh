/** How the chosen keys go to the next one. */
import { type Ref, useImperativeHandle, useRef } from "react";
import type { Ease } from "../../language/keys.ts";
import { Glide } from "../icons.tsx";
import type { KeyHand } from "../key-hand.ts";

/** In the words of Blender, each with its curve. The one of Blender with flat handles is `in_out`. */
const WAYS: readonly (readonly [Ease, string, string])[] = [
  ["hold", "Constant", "M2 13h12V3"],
  ["linear", "Linear", "M2 13 14 3"],
  ["in_out", "Bezier", "M2 13C6 13 10 3 14 3"],
  ["in", "Ease in", "M2 13Q8 13 14 3"],
  ["out", "Ease out", "M2 13Q8 3 14 3"],
];
/** What an open or closed list does by itself. The other keys are for the sheet. */
const OWN = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "Enter", " ", "Escape"];

export interface Opener {
  open: () => void;
}

export function Way({ hand, ref }: { hand: KeyHand; ref: Ref<Opener> }) {
  const { eases } = hand;
  const field = useRef<HTMLSelectElement>(null);
  /** What had the focus before the shortcut gets it back. */
  const before = useRef<HTMLElement | null>(null);
  useImperativeHandle(ref, () => ({
    open: () => {
      if (field.current!.disabled) return;
      const last = document.activeElement as HTMLElement | null;
      field.current!.focus({ preventScroll: true });
      before.current = last;
      field.current!.showPicker();
    },
  }));
  const [ease] = eases;
  return (
    <span className="glide">
      <select
        ref={field}
        aria-label="Interpolation"
        data-tip
        data-keys="T"
        disabled={!eases.size}
        value={eases.size === 1 ? ease : ""}
        onChange={({ currentTarget }) => {
          hand.ease(currentTarget.value as Ease);
          const last = before.current;
          if (!last) return;
          currentTarget.blur();
          last.focus({ preventScroll: true });
        }}
        onBlur={() => (before.current = null)}
        onKeyDown={(event) => OWN.includes(event.key) && event.stopPropagation()}
      >
        {eases.size !== 1 && (
          <option value="" hidden>
            {eases.size ? "Mixed" : "Interpolation"}
          </option>
        )}
        {WAYS.map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
      <Glide d={WAYS.find(([id]) => eases.size === 1 && id === ease)?.[2] ?? WAYS[2][2]} />
    </span>
  );
}
