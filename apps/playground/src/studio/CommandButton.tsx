import type { ReactNode } from "react";
import { ariaKeys, type CommandId, COMMANDS } from "./commands.ts";
import type { State } from "./state.ts";
import type { Studio } from "./studio.ts";

interface Props {
  id: CommandId;
  studio: Studio | null;
  state: State;
  className?: string;
  /** Says how the last use went, in the place of the name. */
  label?: string;
  role?: "menuitem";
  /** The menu that it opens or closes. */
  popoverTarget?: string;
  /** For what stays on until the next click. */
  isPressed?: boolean;
  children: ReactNode;
}

/** A button for one action of the table. It can be reached while it is off, so that it can say why. */
export function CommandButton({ id, studio, state, className, label, role, popoverTarget, isPressed, children }: Props) {
  const { name, about, keys, blocked } = COMMANDS[id];
  const reason = blocked?.(state) ?? null;
  return (
    <button
      type="button"
      role={role}
      popoverTarget={reason === null ? popoverTarget : undefined}
      className={className}
      data-command={id}
      aria-label={label ?? name}
      aria-description={reason ?? about}
      // The server does not know the keys of this computer.
      aria-keyshortcuts={studio && keys ? ariaKeys(keys) : undefined}
      aria-pressed={isPressed}
      aria-disabled={reason !== null}
      onClick={() => studio?.perform(id)}
    >
      {children}
    </button>
  );
}
