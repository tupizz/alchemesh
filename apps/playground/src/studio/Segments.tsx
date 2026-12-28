import type { CSSProperties, KeyboardEvent, ReactNode } from "react";
import { ariaKeys, type CommandId, COMMANDS } from "./commands.ts";
import type { Studio } from "./studio.ts";

interface Props {
  label: string;
  className?: string;
  studio: Studio | null;
  options: { id: CommandId; icon: () => ReactNode }[];
  chosen: CommandId;
  /** The icons alone do not say what they do. */
  hasWords?: boolean;
}

const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/** One choice of a few. The mark slides to the new one, and the arrow keys move it. */
export function Segments({ label, className = "", studio, options, chosen, hasWords = false }: Props) {
  const at = options.findIndex(({ id }) => id === chosen);
  const move = (event: KeyboardEvent<HTMLElement>) => {
    const step = STEP[event.key];
    if (!step) return;
    event.preventDefault();
    const next = (at + step + options.length) % options.length;
    studio?.perform(options[next].id);
    (event.currentTarget.children[next] as HTMLElement).focus();
  };
  return (
    <div className={`segments ${className}`} role="radiogroup" aria-label={label} style={{ "--at": at } as CSSProperties} onKeyDown={move}>
      {options.map(({ id, icon: Glyph }) => {
        const { name, about, keys } = COMMANDS[id];
        return (
          <button
            key={id}
            type="button"
            role="radio"
            data-command={id}
            aria-checked={id === chosen}
            aria-label={name}
            aria-description={about}
            aria-keyshortcuts={studio && keys ? ariaKeys(keys) : undefined}
            tabIndex={id === chosen ? 0 : -1}
            onClick={() => studio?.perform(id)}
          >
            <Glyph />
            {hasWords && <span>{name}</span>}
          </button>
        );
      })}
    </div>
  );
}
