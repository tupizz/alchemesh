import { useRef, useState } from "react";

interface Props {
  label: string;
  /** The id of what else there is to know about it. */
  about?: string;
  value: string;
  /** Called with "preview" for each letter, and once with "keep". */
  onChange: (value: string, moment: "preview" | "keep") => void;
  onCancel: () => void;
  /** The field is about to change. */
  onStart: () => void;
  disabled: boolean;
}

/** Words that the scene says. They change there while somebody writes. */
export function TextField({ label, about, value, onChange, onCancel, onStart, disabled }: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  /** The words before this hand came. The value goes with the preview. */
  const before = useRef(value);
  const isLeaving = useRef(false);

  const write = (next: string) => {
    if (draft === null) {
      before.current = value;
      onStart();
    }
    setDraft(next);
    // No shape says nothing, so the last one stays until there are words again.
    if (next.trim()) onChange(next, "preview");
  };
  const end = () => {
    if (draft === null) return;
    setDraft(null);
    if (isLeaving.current || !draft.trim() || draft === before.current) onCancel();
    else onChange(draft, "keep");
  };

  return (
    <input
      className="number words"
      aria-label={label}
      aria-describedby={about}
      spellCheck={false}
      autoComplete="off"
      disabled={disabled}
      value={draft ?? value}
      onChange={(event) => write(event.target.value)}
      onBlur={end}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
        isLeaving.current = event.key === "Escape";
        event.currentTarget.blur();
        isLeaving.current = false;
      }}
    />
  );
}
