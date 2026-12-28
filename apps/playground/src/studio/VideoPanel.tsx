import { type KeyboardEvent, type ReactNode, useEffect, useRef } from "react";
import type { LookId } from "../viewer/looks.ts";
import { framesIn, LINES, RATES, SHAPES, type Shape, sizeOf } from "../video/setup.ts";
import { COMMANDS } from "./commands.ts";
import { Cross } from "./icons.tsx";
import type { State, VideoState } from "./state.ts";
import type { Studio } from "./studio.ts";

const LOOKS: [LookId, string][] = [
  ["shown", "As shown"],
  ["clay", "Clay"],
];

/** Chooses what the video is like, while the view shows it. */
export function VideoPanel({ studio, state, video }: { studio: Studio; state: State; video: VideoState }) {
  const { setup, cameras, isPossible, hasFailed } = video;
  const panel = useRef<HTMLElement>(null);
  useEffect(() => panel.current?.querySelector<HTMLElement>("[aria-checked=true]")?.focus({ preventScroll: true }), []);
  const [width, height] = sizeOf(setup.shape, setup.lines);
  const reason = COMMANDS["download-video"].blocked!(state);
  const trouble = isPossible === false ? "This browser cannot make H.264 video. Try the latest Chrome, Edge or Safari." : (reason ?? (hasFailed ? "The video could not be made. Try again, or a smaller size." : null));
  const close = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    event.preventDefault();
    studio.leaveVideo();
  };
  return (
    <section ref={panel} className="video area" aria-label="Video" onKeyDown={close}>
      <div className="title">
        <h2>Video</h2>
        <button type="button" className="icon" aria-label="Close" data-tip data-keys="Escape" onClick={() => studio.leaveVideo()}>
          <Cross />
        </button>
      </div>
      <Choice label="Shape" options={(Object.keys(SHAPES) as Shape[]).map((shape) => [shape, <Outline key={shape} shape={shape} />])} chosen={setup.shape} choose={(shape) => studio.setVideo({ shape })} />
      <Choice label="Size" options={LINES.map((lines) => [lines, `${lines}p`])} chosen={setup.lines} choose={(lines) => studio.setVideo({ lines })} />
      <Choice label="Frames per second" options={RATES.map((rate) => [rate, `${rate} fps`])} chosen={setup.rate} choose={(rate) => studio.setVideo({ rate })} />
      <Choice label="Look" options={LOOKS} chosen={setup.look} choose={(look) => studio.setVideo({ look })} />
      {cameras && cameras.length > 0 && (
        <select aria-label="Camera" value={setup.camera ?? ""} onChange={({ currentTarget }) => studio.setVideo({ camera: currentTarget.value || null })}>
          {cameras.map((name, i) => (
            <option key={name} value={name}>
              {/^camera_\d+$/.test(name) ? (cameras.length > 1 ? `Camera ${i + 1}` : "Camera of the script") : name}
            </option>
          ))}
          <option value="">This view</option>
        </select>
      )}
      {trouble ? (
        <p role="alert">{trouble}</p>
      ) : (
        <p className="facts">
          {width} × {height}
          <span>{Number((framesIn(state.time!.length, setup.rate) / setup.rate).toFixed(2))} s</span>
        </p>
      )}
      <button type="button" className="primary" disabled={!isPossible || reason !== null || cameras === null} onClick={() => void studio.makeVideo()}>
        Make video
      </button>
    </section>
  );
}

/** How far the video is. The page goes on meanwhile. */
export function VideoProgress({ studio, done }: { studio: Studio; done: number }) {
  const percent = Math.floor(done * 100);
  return (
    <section className="making" aria-label="Video">
      <span>Making the video</span>
      <progress aria-label="Video" value={done} />
      <output>{percent}%</output>
      <button type="button" className="quiet" onClick={() => studio.leaveVideo()}>
        Cancel
      </button>
    </section>
  );
}

const Outline = ({ shape }: { shape: Shape }) => (
  <>
    <i style={{ aspectRatio: shape.replace(":", " / ") }} data-tall={SHAPES[shape][1] > SHAPES[shape][0]} />
    {shape}
  </>
);

const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/** One of a few. The arrow keys go through them. */
function Choice<T extends string | number>({ label, options, chosen, choose }: { label: string; options: readonly (readonly [T, ReactNode])[]; chosen: T; choose: (id: T) => void }) {
  const move = (event: KeyboardEvent<HTMLElement>) => {
    const step = STEP[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    const next = (options.findIndex(([id]) => id === chosen) + step + options.length) % options.length;
    choose(options[next][0]);
    (event.currentTarget.children[next] as HTMLElement).focus();
  };
  return (
    <div className="choice" role="radiogroup" aria-label={label} onKeyDown={move}>
      {options.map(([id, words]) => (
        <button key={id} type="button" role="radio" aria-checked={id === chosen} tabIndex={id === chosen ? 0 : -1} onClick={() => choose(id)}>
          {words}
        </button>
      ))}
    </div>
  );
}
