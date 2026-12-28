import type { KeyboardEvent } from "react";
import styles from "./tabs.module.css";

const STEPS: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

/** The names beside a panel. The arrows, Home and End go through them, and Tab goes on to the panel. */
export function Tabs<One extends { id: string; name: string }>({ all, now, pick, label, panelOf }: { all: readonly One[]; now: One; pick: (one: One) => void; /** The id of the title. */ label: string; panelOf: (one: One) => string }) {
  const move = (event: KeyboardEvent) => {
    const at = all.indexOf(now);
    const next = event.key === "Home" ? 0 : event.key === "End" ? all.length - 1 : event.key in STEPS ? (at + STEPS[event.key] + all.length) % all.length : at;
    if (next === at) return;
    event.preventDefault();
    pick(all[next]);
    document.getElementById(`${label}-${all[next].id}`)?.focus();
  };
  return (
    <div className={styles.names} role="tablist" aria-labelledby={label} onKeyDown={move}>
      {all.map((one) => (
        <button key={one.id} id={`${label}-${one.id}`} type="button" role="tab" aria-selected={one === now} aria-controls={panelOf(one)} tabIndex={one === now ? 0 : -1} onClick={() => pick(one)}>
          {one.name}
        </button>
      ))}
    </div>
  );
}
