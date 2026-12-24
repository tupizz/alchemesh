import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import type { Shading, ViewName } from "../viewer/viewer.ts";
import { Frame, Material, Perspective, Solid, Wire } from "./icons.tsx";
import type { State, Studio } from "./studio.ts";

const SHADINGS: { id: Shading; name: string; icon: () => React.ReactNode }[] = [
  { id: "wire", name: "Wireframe", icon: Wire },
  { id: "solid", name: "Solid", icon: Solid },
  { id: "material", name: "Material", icon: Material },
];

/** Blender's number pad, and the same keys on the main row. */
const VIEW_KEYS: Record<string, [ViewName, ViewName]> = { "1": ["front", "back"], "3": ["right", "left"], "7": ["top", "bottom"], "0": ["iso", "iso"] };

export function Viewport({ studio, state }: { studio: Studio | null; state: State }) {
  const container = useRef<HTMLDivElement>(null);
  const [rotation, setRotation] = useState<number[] | null>(null);

  useEffect(() => {
    if (studio && container.current) studio.open(container.current, setRotation);
  }, [studio]);

  const keys = (event: KeyboardEvent) => {
    const viewer = studio?.viewer;
    if (!viewer) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      if (event.shiftKey) studio.document.redo();
      else studio.document.undo();
      return;
    }
    const digit = event.code.replace(/^(Numpad|Digit)/, "");
    if (VIEW_KEYS[digit]) viewer.look(VIEW_KEYS[digit][event.ctrlKey ? 1 : 0]);
    else if (digit === "5") viewer.toggleProjection();
    else if (event.key === "." || event.code === "NumpadDecimal") viewer.frame(true);
    else if (event.key === "Home") viewer.frame();
    else if (event.key === "Escape") studio.select(null, false);
    else if (event.key.toLowerCase() === "h" && state.selected) studio.toggleHidden(state.selected);
    else return;
    event.preventDefault();
  };

  const triangles = state.parts.reduce((sum, part) => sum + (part.measures?.triangles ?? 0), 0);
  return (
    <section className="viewport area" aria-label="3D view" tabIndex={0} onKeyDown={keys}>
      <div className="canvas" ref={container} data-ready={state.ready} />
      {state.parts.length > 0 && (
        <p className="stats">
          {state.parts.length} {state.parts.length === 1 ? "part" : "parts"}
          <span>{triangles.toLocaleString("en")} triangles</span>
        </p>
      )}
      <div className="view-tools">
        <div className="segments" role="radiogroup" aria-label="Shading">
          {SHADINGS.map(({ id, name, icon: Glyph }) => (
            <button key={id} type="button" role="radio" aria-checked={state.shading === id} aria-label={name} title={name} onClick={() => studio?.shade(id)}>
              <Glyph />
            </button>
          ))}
        </div>
      </div>
      <div className="view-side">
        <Compass rotation={rotation} look={(view) => studio?.viewer?.look(view)} />
        <button type="button" className="round" aria-label="Frame all" title="Frame all (Home)" onClick={() => studio?.viewer?.frame()}>
          <Frame />
        </button>
        <button type="button" className="round" aria-label="Perspective" title="Perspective or orthographic (5)" onClick={() => studio?.viewer?.toggleProjection()}>
          <Perspective />
        </button>
      </div>
    </section>
  );
}

const AXES: { axis: "x" | "y" | "z"; label: string; at: number; plus: ViewName; minus: ViewName }[] = [
  { axis: "x", label: "X", at: 0, plus: "right", minus: "left" },
  { axis: "y", label: "Y", at: 4, plus: "back", minus: "front" },
  { axis: "z", label: "Z", at: 8, plus: "top", minus: "bottom" },
];

/** The axes as they lie on the screen. A click looks along one of them. */
function Compass({ rotation, look }: { rotation: number[] | null; look: (view: ViewName) => void }) {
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

  return (
    <svg className="compass" width="84" height="84" viewBox="-42 -42 84 84" role="group" aria-label="View direction">
      {ends().map(({ key, axis, label, x, y, z, view, positive }) => (
        <g key={key} className={`axis ${axis}`} style={{ opacity: 0.72 + z * 0.28 }}>
          {positive && <line x1="0" y1="0" x2={x * 21} y2={-y * 21} />}
          <g role="button" tabIndex={-1} aria-label={`View ${view}`} transform={`translate(${x * 30} ${-y * 30})`} onClick={() => look(view)}>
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
