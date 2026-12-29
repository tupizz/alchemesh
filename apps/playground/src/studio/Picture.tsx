import { useEffect, useRef, useState } from "react";
import { copyPicture } from "./clipboard.ts";
import { Check, Cross, Download, Duplicate } from "./icons.tsx";

const SAID_MS = 1500;

/** A picture of the conversation. A click shows it large, where it can be saved and copied. */
export function Picture({ src, name, className, hasTools = false }: { src: string; name: string; className: string; hasTools?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [isOpen, setOpen] = useState(false);
  useEffect(() => {
    if (isOpen) dialog.current?.showModal();
  }, [isOpen]);
  return (
    <div className={className}>
      <button type="button" className="opens" aria-label={`${name}, open it large`} onClick={() => setOpen(true)}>
        <img src={src} alt={name} />
      </button>
      {hasTools && <Tools src={src} />}
      {isOpen && (
        <dialog ref={dialog} className="large" aria-label={name} onClose={() => setOpen(false)} onClick={({ target }) => (target === dialog.current || target instanceof HTMLImageElement) && dialog.current?.close()}>
          <img src={src} alt={name} />
          <Tools src={src} />
        </dialog>
      )}
    </div>
  );
}

function Tools({ src }: { src: string }) {
  const [isCopied, setCopied] = useState<boolean | null>(null);
  useEffect(() => {
    if (isCopied === null) return;
    const timer = setTimeout(() => setCopied(null), SAID_MS);
    return () => clearTimeout(timer);
  }, [isCopied]);
  return (
    <div className="saves">
      <a href={src} download="alchemesh-picture" aria-label="Download the picture" data-tip>
        <Download />
      </a>
      <button type="button" aria-label={isCopied === null ? "Copy the picture" : isCopied ? "Copied" : "This browser did not copy it"} data-tip onClick={() => void copyPicture(src).then(setCopied)}>
        {isCopied === null ? <Duplicate /> : isCopied ? <Check /> : <Cross />}
      </button>
    </div>
  );
}
