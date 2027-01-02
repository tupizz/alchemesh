import { type ClipboardEvent, type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { type ModelId, modelOf } from "../agent/models.ts";
import { PROVIDERS } from "../agent/providers.ts";
import { takeDraft } from "../arrival.ts";
import { Demos } from "../demo/Demos.tsx";
import { PROMPTS } from "../demo/scenes.ts";
import { Connect } from "./Connect.tsx";
import { isPicture } from "../files/reference.ts";
import { Attachments } from "./Attachments.tsx";
import { Conversation, TakeAlong } from "./Conversation.tsx";
import { Cross, Image, Key, Part, Send, Stop, Talk } from "./icons.tsx";
import { LinkedAgent } from "./LinkedAgent.tsx";
import { Log } from "./Log.tsx";
import { PrivacyLink } from "./PrivacyLink.tsx";
import type { State } from "./state.ts";
import type { Studio } from "./studio.ts";

/** A textarea exposes the caret's character, but not its line. Let the browser wrap the
 * whole draft at the same width, including the rest of a word that straddles the caret. */
function showCaret(box: HTMLTextAreaElement) {
  if (box.scrollHeight <= box.clientHeight || box.selectionStart !== box.selectionEnd) return;
  const at = box.selectionStart;
  if (at === box.value.length) {
    box.scrollTop = box.scrollHeight;
    return;
  }
  const style = getComputedStyle(box);
  const copy = document.createElement("div");
  Object.assign(copy.style, {
    position: "fixed", visibility: "hidden", width: `${box.clientWidth}px`,
    font: style.font, padding: style.padding, whiteSpace: "pre-wrap", overflowWrap: "break-word",
  });
  const rest = document.createElement("span");
  rest.textContent = box.value.slice(at);
  copy.append(box.value.slice(0, at), rest);
  document.body.append(copy);
  const middle = rest.offsetTop + parseFloat(style.lineHeight) / 2;
  copy.remove();
  box.scrollTop = middle - box.clientHeight / 2;
}

export function Chat({ studio, state }: { studio: Studio | null; state: State }) {
  const [draft, setDraft] = useState("");
  const [isAboutConversation, setIsAboutConversation] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);

  // The field is there before the page is awake, and somebody may have written in it.
  useLayoutEffect(() => {
    const kept = takeDraft();
    setDraft((draft) => field.current?.value || kept || draft);
  }, []);

  useLayoutEffect(() => {
    if (!field.current) return;
    field.current.style.height = "0";
    field.current.style.height = `${field.current.scrollHeight}px`;
  }, [draft]);

  // The keyboard can shorten the field without a keystroke.
  useEffect(() => {
    const box = field.current;
    if (!box) return;
    const pointer = matchMedia("(pointer: coarse)");
    const observer = new ResizeObserver(() => {
      if (pointer.matches && document.activeElement === box) showCaret(box);
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  const { attached, attachProblem } = state;
  const isWaiting = attached.some(({ reference }) => !reference);
  /** The message goes out once its pictures are ready. It has the problem that the person knew when they sent it. */
  const [sending, setSending] = useState<{ problem: string | null } | null>(null);
  const send = (text: string) => {
    if ((!text.trim() && !attached.length) || state.busy || !studio) return;
    if (isWaiting) {
      setDraft(text);
      setSending({ problem: attachProblem });
      return;
    }
    setDraft("");
    void studio.ask(text.trim());
  };
  useEffect(() => {
    if (!sending || (isWaiting && attachProblem === sending.problem)) return;
    setSending(null);
    // Without a picture that turned out to be of no use, it may be another message.
    if (attachProblem === sending.problem) send(draft);
  });
  const enter = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send(draft);
  };

  const paste = (event: ClipboardEvent) => {
    const pictures = [...event.clipboardData.files].filter(isPicture);
    if (!pictures.length || !studio) return;
    // Text that came along goes into the field as always.
    if (!event.clipboardData.types.includes("text/plain")) event.preventDefault();
    void studio.attach(pictures);
  };

  if (state.room && !state.room.canEdit) {
    return (
      <section className="area chat looks" aria-label="Chat">
        {state.log.length > 0 && <Log studio={studio} state={state} />}
        <button type="button" className="way" disabled={!studio} onClick={() => studio?.leaveRoom()}>
          Edit a copy
        </button>
      </section>
    );
  }
  return (
    <section className="area chat" aria-label="Chat">
      {state.scripted && <p className="scripted">Scripted demo, not written by Claude</p>}
      {state.log.length > 0 ? (
        <Log studio={studio} state={state} />
      ) : (
        <div className="start">
          {!state.room && <Demos ready={state.ready} play={(demo) => studio?.play(demo)} />}
          {PROMPTS.map((prompt) => (
            <button key={prompt} type="button" className="prompt" onClick={() => send(prompt)}>
              {prompt}
            </button>
          ))}
          <PrivacyLink />
        </div>
      )}
      <form
        className="composer"
        aria-label="Message"
        data-aimed={state.isAimed || undefined}
        onSubmit={(event) => {
          event.preventDefault();
          send(draft);
        }}
      >
        <div className="references">
          {state.selected && (
            <p className="about">
              <Part />
              <span>{state.selection.join(", ")}</span>
              <button
                type="button"
                data-tip
                aria-label={`Leave out ${state.selection.join(", ")}`}
                onClick={() => {
                  studio?.select(null, false);
                  field.current?.focus();
                }}
              >
                <Cross />
              </button>
            </p>
          )}
          {studio && state.moves && !state.busy && <TakeAlong studio={studio} state={state} to="here" />}
          {studio && <Attachments studio={studio} state={state} leave={() => field.current?.focus()} />}
        </div>
        <textarea
          ref={field}
          rows={1}
          value={draft}
          placeholder="What do you want to build?"
          aria-label="Message"
          onChange={(event) => {
            setDraft(event.target.value);
            setSending(null);
          }}
          onKeyDown={enter}
          onPaste={paste}
        />
        <div className="controls">
          <button type="button" className="icon" aria-label="Add a picture" data-tip disabled={!studio} onClick={() => studio?.pickPictures()}>
            <Image />
          </button>
          {state.connection ? (
            <>
              <select aria-label="Model" value={state.model} disabled={state.busy} onChange={(event) => studio?.chooseModel(event.target.value as ModelId)}>
                {PROVIDERS[state.connection].models.map((id) => (
                  <option key={id} value={id}>
                    {modelOf(id).name}
                  </option>
                ))}
              </select>
              <button type="button" className="icon" aria-label="Connection" data-tip disabled={state.busy} onClick={() => studio?.askToConnect("ways")}>
                <Key />
              </button>
            </>
          ) : (
            <button type="button" className="quiet" disabled={state.busy || !studio} onClick={() => studio?.askToConnect("ways")}>
              Connect Claude or GPT
            </button>
          )}
          <LinkedAgent studio={studio} state={state} />
          {(state.project || state.log.length > 0) && (
            <button type="button" className="icon" aria-label="Conversation" data-tip aria-haspopup="dialog" data-on={state.project?.remembers || undefined} onClick={() => setIsAboutConversation(true)}>
              <Talk />
            </button>
          )}
          {state.dollars > 0 && <output data-tip aria-label="Approximate cost of this conversation">≈ ${state.dollars.toFixed(state.dollars < 0.1 ? 3 : 2)}</output>}
          {state.busy ? (
            <button type="button" className="send" aria-label="Stop" data-tip onClick={() => studio?.stop()}>
              <Stop />
            </button>
          ) : (
            <button type="submit" className="send" aria-label="Send" data-tip data-keys="Enter" aria-busy={!!sending || undefined} disabled={!draft.trim() && !attached.length}>
              <span className="swap" data-icons>
                <span data-shown={!sending}>
                  <Send />
                </span>
                <span className="spinner" data-shown={!!sending} />
              </span>
            </button>
          )}
        </div>
        {state.isAimed && <p className="aim">Add as a reference</p>}
      </form>
      {studio && <Conversation studio={studio} state={state} isOpen={isAboutConversation} leave={() => setIsAboutConversation(false)} />}
      {studio && <Connect studio={studio} state={state} back={setDraft} />}
    </section>
  );
}
