import type { ReactNode } from "react";
import { ariaKeys, type CommandId, COMMANDS } from "./commands.ts";
import { Radios } from "./Radios.tsx";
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

/** A choice between actions of the page. */
export function Segments({ label, className, studio, options, chosen, hasWords = false }: Props) {
  const all = options.map(({ id, icon: Glyph }) => {
    const { name, about, keys } = COMMANDS[id];
    const face = (
      <>
        <Glyph />
        {hasWords && <span>{name}</span>}
      </>
    );
    return { id, face, attributes: { "data-command": id, "aria-label": name, "aria-description": about, "aria-keyshortcuts": studio && keys ? ariaKeys(keys) : undefined } };
  });
  return <Radios label={label} className={className} options={all} chosen={chosen} onChoose={(id) => studio?.perform(id)} />;
}
