import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { type CommandId, COMMANDS, find } from "./commands.ts";
import { Keys } from "./Keys.tsx";
import { canAsk, type State } from "./state.ts";
import type { Studio } from "./studio.ts";

interface Row {
  id: CommandId | "ask";
  name: string;
  keys?: string;
  /** Why it cannot be done now, or what the model would be asked. */
  note: string | null;
  blocked: boolean;
}

/** Any action by its name. `asked` runs when the words went to the model. */
export function Palette({ studio, state, asked }: { studio: Studio; state: State; asked: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  // By its name, because an action can become possible while the list is open.
  const [chosen, setChosen] = useState<Row["id"] | null>(null);
  const { searching } = state;

  // Before the next key, which belongs to these words.
  useLayoutEffect(() => {
    if (searching !== null) dialog.current?.showModal();
    else dialog.current?.close();
    setQuery(searching ?? "");
    setChosen(null);
  }, [searching]);

  const close = () => studio.search(null);
  const found = searching !== null ? find(query, state) : [];
  const rows: Row[] = found.map(({ id, blocked }) => ({ id, name: COMMANDS[id].name, keys: COMMANDS[id].keys, note: blocked, blocked: blocked !== null }));
  const text = query.trim();
  if (text && !rows.length && canAsk(state)) rows.push({ id: "ask", name: "Ask the model", note: text, blocked: false });
  const at = Math.max(0, rows.findIndex(({ id }) => id === chosen));
  useEffect(() => {
    dialog.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const choose = (row: Row | undefined) => {
    if (!row || row.blocked) return;
    // First, so that what the action opens gets the focus.
    dialog.current?.close();
    close();
    if (row.id !== "ask") return studio.perform(row.id);
    void studio.ask(text);
    asked();
  };
  const press = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step && rows.length) setChosen(rows[(at + step + rows.length) % rows.length].id);
    else if (event.key === "Enter") choose(rows[at]);
    else return;
    event.preventDefault();
  };

  return (
    <dialog ref={dialog} className="palette" aria-label="Search actions" onCancel={close} onClick={(event) => event.target === event.currentTarget && close()}>
      {searching !== null && (
        <>
          <input
            role="combobox"
            aria-label="Search actions"
            aria-expanded="true"
            aria-controls="actions"
            aria-activedescendant={rows[at] && `action-${rows[at].id}`}
            autoFocus
            autoComplete="off"
            spellCheck={false}
            placeholder="Search actions"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setChosen(null);
            }}
            onKeyDown={press}
          />
          <ul id="actions" role="listbox" aria-label="Actions">
            {rows.map((row, i) => (
              <li key={row.id} id={`action-${row.id}`} role="option" aria-selected={i === at} aria-disabled={row.blocked} onPointerMove={() => setChosen(row.id)} onClick={() => choose(row)}>
                <span>{row.name}</span>
                {row.note ? <small>{row.note}</small> : row.keys && <Keys keys={row.keys} />}
              </li>
            ))}
          </ul>
        </>
      )}
    </dialog>
  );
}
