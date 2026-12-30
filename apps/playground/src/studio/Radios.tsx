import type { CSSProperties, KeyboardEvent, ReactNode } from "react";

interface Props<Id extends string> {
  label: string;
  className?: string;
  options: readonly { id: Id; face: ReactNode; attributes?: Record<string, string | boolean | undefined> }[];
  chosen: Id;
  onChoose: (id: Id) => void;
  /** Each one shows another panel. */
  areTabs?: boolean;
}

const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/** One choice of a few. The mark slides to the new one, and the arrow keys move it. */
export function Radios<Id extends string>({ label, className = "", options, chosen, onChoose, areTabs = false }: Props<Id>) {
  const at = options.findIndex(({ id }) => id === chosen);
  const move = (event: KeyboardEvent<HTMLElement>) => {
    const step = STEP[event.key];
    if (!step) return;
    event.preventDefault();
    const next = (at + step + options.length) % options.length;
    if (options[next].attributes?.disabled) return;
    onChoose(options[next].id);
    (event.currentTarget.children[next] as HTMLElement).focus();
  };
  return (
    <div className={`segments ${className}`} role={areTabs ? "tablist" : "radiogroup"} aria-label={label} style={{ "--at": at, "--count": options.length } as CSSProperties} onKeyDown={move}>
      {options.map(({ id, face, attributes }) => (
        <button key={id} type="button" role={areTabs ? "tab" : "radio"} {...attributes} {...{ [areTabs ? "aria-selected" : "aria-checked"]: id === chosen }} tabIndex={id === chosen ? 0 : -1} onClick={() => onChoose(id)}>
          {face}
        </button>
      ))}
    </div>
  );
}
