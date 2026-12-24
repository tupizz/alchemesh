import type { Material, Part, Vec3 } from "../engine/types.ts";
import { Eye, EyeOff } from "./icons.tsx";
import type { State, Studio } from "./studio.ts";

export function Parts({ studio, state, materials }: { studio: Studio | null; state: State; materials: Map<string, Material[]> }) {
  const selected = state.parts.find(({ name }) => name === state.selected);
  return (
    <div className="parts">
      <section className="area outliner" aria-label="Parts">
        <h2>Scene</h2>
        <ul>
          {state.parts.map((part) => {
            const hidden = state.hidden.has(part.name);
            const color = materials.get(part.geometry)?.[0];
            return (
              <li key={part.name} aria-selected={part.name === state.selected} data-hidden={hidden}>
                <button type="button" className="part" onClick={() => studio?.select(part.name, true)}>
                  <span className="swatch" style={color && { background: css(color) }} />
                  <span className="name">{part.name}</span>
                  {part.matrices.length > 1 && <span className="count">{part.matrices.length}</span>}
                </button>
                <button type="button" className="eye" aria-label={hidden ? `Show ${part.name}` : `Hide ${part.name}`} aria-pressed={hidden} onClick={() => studio?.toggleHidden(part.name)}>
                  {hidden ? <EyeOff /> : <Eye />}
                </button>
              </li>
            );
          })}
        </ul>
      </section>
      {selected && (
        <section className="area properties" aria-label="Properties">
          <h2>{selected.name}</h2>
          {selected.measures && <Measures part={selected} unit={state.unit} materials={materials.get(selected.geometry) ?? []} />}
        </section>
      )}
    </div>
  );
}

function Measures({ part, unit, materials }: { part: Part; unit: string; materials: Material[] }) {
  const { size, volume, area, watertight } = part.measures!;
  return (
    <dl>
      {(["X", "Y", "Z"] as const).map((axis, i) => (
        <div key={axis}>
          <dt>{axis}</dt>
          <dd>
            {short(size[i])} <abbr>{unit}</abbr>
          </dd>
        </div>
      ))}
      <div>
        <dt>Volume</dt>
        <dd>
          {short(volume)} <abbr>{unit}³</abbr>
        </dd>
      </div>
      <div>
        <dt>Surface</dt>
        <dd>
          {short(area)} <abbr>{unit}²</abbr>
        </dd>
      </div>
      <div>
        <dt>Solid</dt>
        <dd className={watertight ? "" : "bad"}>{watertight ? "Closed" : "Has holes"}</dd>
      </div>
      {materials.map((material) => (
        <div key={material.name}>
          <dt>Material</dt>
          <dd className="material">
            <span className="swatch" style={{ background: css(material) }} />
            {material.name || "None"}
          </dd>
        </div>
      ))}
    </dl>
  );
}

const short = (value: number) => value.toLocaleString("en", { maximumFractionDigits: Math.abs(value) >= 1000 ? 0 : Math.abs(value) >= 1 ? 2 : 4 });

function css({ color, opacity }: Material): string {
  const channel = (value: number) => Math.round(255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055));
  return `rgb(${(color.map(channel) as Vec3).join(" ")} / ${opacity})`;
}
