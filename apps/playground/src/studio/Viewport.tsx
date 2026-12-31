import { type CSSProperties, type KeyboardEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { wholeOf } from "../engine/chosen.ts";
import { DIVIDES } from "../engine/engine.ts";
import type { ViewName } from "../viewer/viewer.ts";
import { CommandButton } from "./CommandButton.tsx";
import { type CommandId, COMMANDS, untouchable } from "./commands.ts";
import { Camera, Frame, Keyframes, Material, Move, Pause, Perspective, Play, Plus, Pose, Rotate, Scale, Solid, Wire } from "./icons.tsx";
import { Said } from "./Said.tsx";
import { Segments } from "./Segments.tsx";
import { Shapes } from "./Shapes.tsx";
import type { State } from "./state.ts";
import type { Studio } from "./studio.ts";
import { VideoProgress } from "./VideoPanel.tsx";

const SHADINGS = [
  { id: "wire", icon: Wire },
  { id: "solid", icon: Solid },
  { id: "material", icon: Material },
] as const;

const TOOLS = [
  { id: "move", icon: Move },
  { id: "rotate", icon: Rotate },
  { id: "scale", icon: Scale },
] as const;

const PERSON_TOOLS = [...TOOLS, { id: "pose", icon: Pose }] as const;

export function Viewport({ studio, state }: { studio: Studio | null; state: State }) {
  const container = useRef<HTMLDivElement>(null);
  const [rotation, setRotation] = useState<number[] | null>(null);
  const clock = useRef<Clock>({ second: 0, show: null });

  useEffect(() => {
    if (studio && container.current) {
      studio.open(container.current, setRotation, (second) => {
        clock.current.second = second;
        clock.current.show?.(second);
      });
    }
  }, [studio]);

  const isPosing = state.canPose && state.tool === "pose";
  const isFilmed = state.video?.done === null;
  const parts = wholeOf(state.parts).length;
  const triangles = state.parts.reduce((sum, { triangles }) => sum + triangles, 0);
  return (
    <section className="viewport area" aria-label="3D view" tabIndex={0} data-films={isFilmed} data-poses={isPosing}>
      <div className="canvas" ref={container} data-ready={state.ready} />
      {(state.gesture ?? state.stuck) ? (
        <p className="stats" role="status">
          {state.gesture === null && state.stuck?.who && (
            <>
              <b style={{ "--person": state.stuck.who.color } as CSSProperties}>{state.stuck.who.name}</b>{" "}
            </>
          )}
          {state.gesture ?? state.stuck?.why}
          {state.reached && <span>{state.reached}</span>}
        </p>
      ) : (
        <p className="stats">
          {state.isEarlier ? (
            "Scene before this change"
          ) : (
            <>
              {parts} {parts === 1 ? "part" : "parts"}
              <span>{triangles.toLocaleString("en")} triangles</span>
            </>
          )}
        </p>
      )}
      <Waiting studio={studio} state={state} />
      {!isFilmed && <Said studio={studio} state={state} />}
      {!isFilmed && (
        <CommandButton id="add" studio={studio} state={state} className="add" popoverTarget="shapes">
          <Plus />
        </CommandButton>
      )}
      <Shapes studio={studio} />
      {!isFilmed && untouchable(state) === null && <Segments label="Tool" className="tools" studio={studio} options={[...(state.canPose ? PERSON_TOOLS : TOOLS)]} chosen={isPosing || state.tool !== "pose" ? state.tool : "move"} hasWords />}
      <div className="view-tools">
        <Segments label="Shading" studio={studio} options={[...SHADINGS]} chosen={state.shading} />
      </div>
      {state.time && !(state.showsSheet && state.hasKeys) && <TimeBar studio={studio} state={state} length={state.time.length} clock={clock.current} />}
      {studio && state.video && state.video.done !== null && <VideoProgress studio={studio} done={state.video.done} />}
      <div className="view-side">
        <Compass rotation={rotation} studio={studio} isHidden={state.isThroughCamera || Boolean(state.video?.setup.camera)} />
        <CommandButton id="frame" studio={studio} state={state} className="round">
          <Frame />
        </CommandButton>
        <CommandButton id="perspective" studio={studio} state={state} className="round">
          <Perspective />
        </CommandButton>
        {state.hasCamera && !state.video && (
          <CommandButton id="camera" studio={studio} state={state} className="round" isPressed={state.isThroughCamera}>
            <Camera />
          </CommandButton>
        )}
      </div>
    </section>
  );
}

/** The second of now changes with each frame, and React does not draw that often. */
interface Clock {
  second: number;
  show: ((second: number) => void) | null;
}

function TimeBar({ studio, state, length, clock }: { studio: Studio | null; state: State; length: number; clock: Clock }) {
  const slider = useRef<HTMLInputElement>(null);
  const now = useRef<HTMLSpanElement>(null);
  const isPlaying = state.time?.isPlaying;
  useLayoutEffect(() => {
    clock.show = (second) => {
      slider.current!.value = String(second);
      slider.current!.style.setProperty("--done", String(second / length));
      slider.current!.setAttribute("aria-valuetext", `${second.toFixed(1)} of ${length} seconds`);
      now.current!.textContent = second.toFixed(1);
    };
    clock.show(clock.second);
    return () => void (clock.show = null);
  }, [clock, length]);
  return (
    <div className="time" role="group" aria-label="Motion">
      <CommandButton id="play" studio={studio} state={state} label={isPlaying ? "Pause" : "Play"}>
        {isPlaying ? <Pause /> : <Play />}
      </CommandButton>
      <input ref={slider} type="range" aria-label="Time" min={0} max={length} step="any" defaultValue={0} onInput={({ currentTarget }) => studio?.goToSecond(currentTarget.valueAsNumber)} />
      <output>
        <span ref={now}>0.0</span> / {Number(length.toFixed(2))} s
      </output>
      {state.hasKeys && (
        <CommandButton id="sheet" studio={studio} state={state}>
          <Keyframes />
        </CommandButton>
      )}
    </div>
  );
}

const TROUBLES = {
  slow: { words: "This takes more than 20 seconds", fix: "Calculate anyway" },
  stopped: { words: "Stopped", fix: "Calculate again" },
  missing: { words: "The engine could not be downloaded", fix: "Try again" },
};

const WORK = { loading: "Loading the engine", calculating: "Calculating" };

/** Says why the scene is not there yet, or not the one of the script, and what the person can do. */
function Waiting({ studio, state }: { studio: Studio | null; state: State }) {
  const { work, busy } = state;
  const trouble = work || busy || !state.trouble ? null : TROUBLES[state.trouble];
  const opens = state.opening && state.opening !== "tomorrow" && !trouble;
  const isDivided = trouble === TROUBLES.slow && DIVIDES.test(studio?.document.text ?? "");
  if (!work && !trouble && !opens) return null;
  return (
    <div className="waits" role="status" aria-label="Scene">
      {!trouble && <i className="spinner" />}
      {trouble?.words ?? (work ? WORK[work] : "Opening the shared scene")}
      {isDivided && ". Try fewer divisions"}
      {work === "calculating" && (
        <CommandButton id="halt" studio={studio} state={state}>
          Stop
        </CommandButton>
      )}
      {opens && !work && state.opening === "late" && (
        <CommandButton id="leave" studio={studio} state={state}>
          Leave
        </CommandButton>
      )}
      {trouble && (
        <CommandButton id="calculate" studio={studio} state={state} label={trouble.fix}>
          {trouble.fix}
        </CommandButton>
      )}
    </div>
  );
}

type Axial = Exclude<ViewName, "iso"> & CommandId;
const AXES: { axis: "x" | "y" | "z"; label: string; at: number; plus: Axial; minus: Axial }[] = [
  { axis: "x", label: "X", at: 0, plus: "right", minus: "left" },
  { axis: "y", label: "Y", at: 4, plus: "back", minus: "front" },
  { axis: "z", label: "Z", at: 8, plus: "top", minus: "bottom" },
];

const VIEWS = AXES.flatMap(({ plus, minus }) => [plus, minus]);
const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/** The axes as they lie on the screen. A click looks along one of them, and Tab comes to the one that was used last. Hidden, it keeps its place, so that the buttons under it do not move. */
function Compass({ rotation, studio, isHidden }: { rotation: number[] | null; studio: Studio | null; isHidden: boolean }) {
  const ends = useCallback(() => {
    if (!rotation) return [];
    return AXES.flatMap(({ axis, label, at, plus, minus }) => {
      const [x, y, z] = [rotation[at], rotation[at + 1], rotation[at + 2]];
      return [
        { key: `+${axis}`, axis, label, x, y, z, view: plus, positive: true },
        { key: `-${axis}`, axis, label: "", x: -x, y: -y, z: -z, view: minus, positive: false },
      ];
    }).sort((a, b) => a.z - b.z);
  }, [rotation]);
  const [last, setLast] = useState<Axial>(VIEWS[0]);
  const walk = (event: KeyboardEvent<SVGSVGElement>) => {
    const step = STEP[event.key];
    if (step) event.currentTarget.querySelector<SVGGElement>(`[data-command=${VIEWS.at((VIEWS.indexOf(last) + step) % VIEWS.length)}]`)?.focus();
    else if (event.key === "Enter" || event.key === " ") studio?.perform(last);
    else return;
    event.preventDefault();
  };

  return (
    <svg className="compass" onKeyDown={walk} visibility={isHidden ? "hidden" : undefined} width="84" height="84" viewBox="-42 -42 84 84" role="group" aria-label="View direction">
      {ends().map(({ key, axis, label, x, y, z, view, positive }) => (
        <g key={key} className={`axis ${axis}`} style={{ opacity: 0.72 + z * 0.28 }}>
          {positive && <line x1="0" y1="0" x2={x * 21} y2={-y * 21} />}
          <g role="button" tabIndex={view === last ? 0 : -1} data-command={view} aria-label={COMMANDS[view].name} onFocus={() => setLast(view)} transform={`translate(${x * 30} ${-y * 30})`} onClick={() => studio?.perform(view)}>
            <circle r="11" className="hit" />
            <circle r={positive ? 8.5 : 6.5} className={positive ? "ball" : "ball hollow"} />
            {label && (
              <text textAnchor="middle" dy="3.4">
                {label}
              </text>
            )}
          </g>
        </g>
      ))}
    </svg>
  );
}
