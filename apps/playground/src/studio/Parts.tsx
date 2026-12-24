import { useRef } from "react";
import type { Material, Part } from "../engine/types.ts";
import type { Field } from "../language/change.ts";
import { ColorField, css } from "./ColorField.tsx";
import { Eye, EyeOff } from "./icons.tsx";
import { NumberField } from "./NumberField.tsx";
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
          {studio && state.fields && <Numbers studio={studio} fields={state.fields} busy={state.busy} />}
          <Measures studio={studio} state={state} part={selected} materials={materials.get(selected.geometry) ?? []} />
        </section>
      )}
    </div>
  );
}

/** The numbers that the script gives to the part, under the step that uses them. */
function Numbers({ studio, fields, busy }: { studio: Studio; fields: Field[]; busy: boolean }) {
  // While a number changes, the text behind it moves. The change is about the text before that.
  const taken = useRef<Field | null>(null);
  return (
    <dl className="numbers">
      {fields.map((field, i) => (
        <div key={i} data-first={field.step !== fields[i - 1]?.step}>
          <dt>
            {field.step !== fields[i - 1]?.step && <code>{field.step}</code>}
            {field.label}
          </dt>
          <dd>
            <NumberField
              label={`${field.step} ${field.label}`}
              value={field.value}
              disabled={busy}
              onStart={() => {
                taken.current = field;
              }}
              onChange={(value, moment) => studio.change({ kind: "number", field: taken.current!, value }, moment)}
              onCancel={() => studio.cancelChange()}
            />
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Measures({ studio, state, part, materials }: { studio: Studio | null; state: State; part: Part; materials: Material[] }) {
  const { measures } = part;
  const { unit } = state;
  return (
    <dl>
      {materials.map((material, i) => (
        <div key={material.name + i}>
          <dt>{i === 0 && "Material"}</dt>
          <dd className="material">
            {i === 0 && state.fields ? (
              <ColorField color={material.color} disabled={state.busy} onChange={(color, moment) => studio?.change({ kind: "color", color }, moment)} />
            ) : (
              <span className="swatch" style={{ background: css(material) }} />
            )}
            {material.name || "None"}
          </dd>
        </div>
      ))}
      {measures && (
        <>
          <Row name="Size">
            {measures.size.map((side) => String(Number(side.toPrecision(4)))).join(" × ")} <abbr>{unit}</abbr>
          </Row>
          <Row name="Volume">
            {short(measures.volume)} <abbr>{unit}³</abbr>
          </Row>
          <Row name="Surface">
            {short(measures.area)} <abbr>{unit}²</abbr>
          </Row>
          <Row name="Solid">{measures.watertight ? "Closed" : <span className="bad">Has holes</span>}</Row>
        </>
      )}
    </dl>
  );
}

const Row = ({ name, children }: { name: string; children: React.ReactNode }) => (
  <div>
    <dt>{name}</dt>
    <dd>{children}</dd>
  </div>
);

const short = (value: number) => value.toLocaleString("en", { maximumFractionDigits: Math.abs(value) >= 1000 ? 0 : Math.abs(value) >= 1 ? 2 : 4 });
