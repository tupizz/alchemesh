import { type MouseEvent, useRef } from "react";
import { CommandButton } from "./CommandButton.tsx";
import { COMMANDS } from "./commands.ts";
import type { Material, Part, Rounding } from "../engine/types.ts";
import type { Field } from "../language/change.ts";
import { ColorField, css } from "./ColorField.tsx";
import { Duplicate, Eye, EyeOff, Plus, Trash } from "./icons.tsx";
import { NumberField } from "./NumberField.tsx";
import { TextField } from "./TextField.tsx";
import { useRunning } from "./running.ts";
import type { Refusal, State } from "./state.ts";
import type { Studio } from "./studio.ts";

export function Parts({ studio, state, materials }: { studio: Studio | null; state: State; materials: Map<string, Material[]> }) {
  const selected = state.parts.find(({ name }) => name === state.selected);
  const chosen = new Set(state.selection);
  // A face that no number shapes leaves those of the whole part.
  const piece = state.piece?.fields.length || state.piece?.rounding ? state.piece : null;
  const choose = (event: MouseEvent, part: string) => (event.shiftKey ? studio?.selectTo(part) : studio?.select(part, true, event.ctrlKey || event.metaKey));
  return (
    <div className="parts">
      <section className="area outliner" aria-label="Parts">
        <div className="heading">
          <h2>Scene</h2>
          <CommandButton id="add" studio={studio} state={state} className="icon" popoverTarget="shapes">
            <Plus />
          </CommandButton>
        </div>
        <ul>
          {state.parts.map((part) => {
            const hidden = state.hidden.has(part.name);
            const color = materials.get(part.geometry)?.[0];
            return (
              <li key={part.name} aria-selected={chosen.has(part.name)} data-last={part.name === state.selected} data-hidden={hidden}>
                {studio && part.name === state.renaming ? (
                  <NameField name={part.name} studio={studio} color={color} />
                ) : (
                  <button type="button" className="part" onClick={(event) => choose(event, part.name)} onDoubleClick={() => studio?.perform("rename")}>
                    <span className="swatch" style={color && { background: css(color) }} />
                    <span className="name">{part.name}</span>
                    {part.matrices.length > 1 && <span className="count">{part.matrices.length}</span>}
                  </button>
                )}
                <button type="button" className="eye" data-tip data-keys={state.selected === part.name && chosen.size === 1 ? COMMANDS.hide.keys : undefined} aria-label={hidden ? `Show ${part.name}` : `Hide ${part.name}`} aria-pressed={hidden} onClick={() => studio?.toggleHidden([part.name])}>
                  {hidden ? <EyeOff /> : <Eye />}
                </button>
              </li>
            );
          })}
        </ul>
      </section>
      {selected && (
        <section className="area properties" aria-label="Properties">
          <div className="heading">
            <h2>
              {selected.name}
              {chosen.size > 1 && <span className="more">+{chosen.size - 1}</span>}
              {piece && " "}
              {piece && (
                <span className="more from">
                  {piece.step && <code data-operation={piece.step}>{piece.step}</code>}
                  {piece.isEdge && " edge"}
                  {piece.alike > 1 && ` in ${piece.alike} places`}
                </span>
              )}
            </h2>
            <CommandButton id="duplicate" studio={studio} state={state} className="icon">
              <Duplicate />
            </CommandButton>
            <CommandButton id="delete" studio={studio} state={state} className="icon">
              <Trash />
            </CommandButton>
          </div>
          {studio && state.fields && <Numbers studio={studio} key={selected.name} fields={piece?.fields ?? state.fields} also={piece?.also ?? state.also} rounding={piece?.rounding ?? null} refusal={state.refusal} size={Math.max(...(selected.measures?.size ?? [1]))} isYUp={piece ? null : state.isYUp} busy={state.busy || piece?.isOld === true} />}
          <Measures key={`of ${selected.name}`} studio={studio} state={state} part={selected} materials={materials.get(selected.geometry) ?? []} />
        </section>
      )}
    </div>
  );
}

/** Takes the place of the name in the list, until the person is done with it. */
function NameField({ name, studio, color }: { name: string; studio: Studio; color: Material | undefined }) {
  return (
    <span className="part">
      <span className="swatch" style={color && { background: css(color) }} />
      <input
        aria-label="Name of the part"
        autoFocus
        defaultValue={name}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        onFocus={({ target }) => target.select()}
        onBlur={({ target }) => studio.renamePart(name, target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") event.currentTarget.value = name;
          if (event.key === "Escape" || event.key === "Enter") event.currentTarget.blur();
        }}
      />
    </span>
  );
}

/** The numbers and the words that the script gives to the part, under the step that uses them. */
function Numbers({ studio, fields, also, rounding, refusal, size, isYUp, busy }: { studio: Studio; fields: Field[]; also: ReadonlyMap<string, string>; rounding: Rounding | null; refusal: Refusal | null; size: number; isYUp: boolean | null; busy: boolean }) {
  // While a number changes, the text behind it moves. The change is about the text before that.
  const taken = useRef<Field | null>(null);
  const edge = useRef<Rounding | null>(null);
  return (
    <dl className="numbers">
      {isYUp !== null && (
        <div>
          <dt>
            <code data-operation="load">load</code>
            Y up
          </dt>
          <dd>
            <input type="checkbox" aria-label="Y up" checked={isYUp} disabled={busy} onChange={(event) => studio.change({ kind: "up", isY: event.target.checked }, "keep")} />
          </dd>
        </div>
      )}
      {fields.map((field, i) => {
        const label = `${field.step} ${field.label}`;
        const isRefused = refusal?.label === label;
        const more = field.file ? `from ${field.file}` : also.get(field.variable ?? "");
        const common = {
          label,
          about: isRefused ? "refusal" : more ? `also-${i}` : undefined,
          disabled: busy || field.file !== undefined,
          onStart: () => {
            taken.current = field;
          },
          onCancel: () => studio.cancelChange(),
        };
        return (
          <div key={`${i} ${field.label}`} data-first={field.step !== fields[i - 1]?.step}>
            <dt>
              {field.step !== fields[i - 1]?.step && <code data-operation={field.step}>{field.step}</code>}
              {field.label}
            </dt>
            <dd>
              {typeof field.value === "number" ? (
                <NumberField {...common} value={field.value} onChange={(value, moment) => studio.change({ kind: "number", field: taken.current!, value }, moment)} />
              ) : (
                <TextField {...common} value={field.value} onChange={(value, moment) => studio.change({ kind: "text", field: taken.current!, value }, moment)} />
              )}
            </dd>
            {more && (
              <dd className="also" id={`also-${i}`}>
                {more}
              </dd>
            )}
            {isRefused && <Refused refusal={refusal} />}
          </div>
        );
      })}
      {rounding &&
        ["Round", "Chamfer"].map((label) => {
          const isRound = label === "Round";
          const isRefused = refusal?.label === label;
          return (
            <div key={label} data-first={isRound}>
              <dt>{label}</dt>
              <dd>
                <NumberField
                  label={label}
                  about={isRefused ? "refusal" : rounding.name ? undefined : "no-name"}
                  value={isRound ? rounding.width : 0}
                  step={10 ** Math.floor(Math.log10(size / 100))}
                  disabled={busy || !rounding.name}
                  onStart={() => {
                    edge.current = rounding;
                  }}
                  onChange={(width, moment) => studio.change({ kind: "round", step: edge.current!.step, name: edge.current!.name!, width, isRound }, moment)}
                  onCancel={() => studio.cancelChange()}
                />
              </dd>
              {!isRound && !rounding.name && (
                <dd className="also" id="no-name">
                  {rounding.why}
                </dd>
              )}
              {isRefused && <Refused refusal={refusal} />}
            </div>
          );
        })}
    </dl>
  );
}

function Refused({ refusal: { words, instead } }: { refusal: Refusal }) {
  return (
    <dd className="refused" role="alert">
      <span id="refusal">{words}</span>
      {instead && (
        <button type="button" onClick={instead.take}>
          Use {instead.width}
        </button>
      )}
    </dd>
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
      {state.image && (
        <div>
          <dt>Image</dt>
          <dd title={state.image.file}>
            {state.image.width === null ? (
              state.image.file
            ) : (
              <NumberField label="Image width" value={state.image.width} disabled={state.busy} onStart={() => {}} onCancel={() => studio?.cancelChange()} onChange={(width, moment) => studio?.change({ kind: "image", width }, moment)} />
            )}
          </dd>
        </div>
      )}
      {measures && (
        <>
          <Row name="Size">
            <Running value={Number(measures.size[0].toPrecision(4))} /> × <Running value={Number(measures.size[1].toPrecision(4))} /> × <Running value={Number(measures.size[2].toPrecision(4))} /> <abbr>{unit}</abbr>
          </Row>
          <Row name="Volume">
            <Running value={measures.volume} as={short} /> <abbr>{unit}³</abbr>
          </Row>
          <Row name="Surface">
            <Running value={measures.area} as={short} /> <abbr>{unit}²</abbr>
          </Row>
          <Row name="Solid">{measures.watertight ? "Closed" : <span className="bad">Has holes</span>}</Row>
        </>
      )}
    </dl>
  );
}

const Running = ({ value, as = String }: { value: number; as?: (value: number) => string }) => as(useRunning(value));

const Row = ({ name, children }: { name: string; children: React.ReactNode }) => (
  <div>
    <dt>{name}</dt>
    <dd>{children}</dd>
  </div>
);

const short = (value: number) => value.toLocaleString("en", { maximumFractionDigits: Math.abs(value) >= 1000 ? 0 : Math.abs(value) >= 1 ? 2 : 4 });
