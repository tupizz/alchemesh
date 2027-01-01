import { Fragment, memo, type MouseEvent, useRef, useState } from "react";
import { isKeptOpen, keepOpen } from "./aside.ts";
import { CommandButton } from "./CommandButton.tsx";
import { COMMANDS } from "./commands.ts";
import type { Material, Part, Rounding, Side } from "../engine/types.ts";
import type { Field } from "../language/change.ts";
import { countOf } from "../language/copies.ts";
import type { SceneNumber } from "../language/numbers.ts";
import { paintedSides } from "../language/coat.ts";
import { KINDS } from "../language/material.ts";
import { POINTS, type Worn } from "../language/person.ts";
import { ColorField, css } from "./ColorField.tsx";
import { Chevron, Cross, Duplicate, Eye, EyeOff, Plus, Trash, Undo } from "./icons.tsx";
import { NumberField } from "./NumberField.tsx";
import { Radios } from "./Radios.tsx";
import { TextField } from "./TextField.tsx";
import { useRunning } from "./running.ts";
import { type CoatState, type Refusal, SIDES, type State } from "./state.ts";
import type { Studio } from "./studio.ts";

export function Parts({ studio, state, materials }: { studio: Studio | null; state: State; materials: Map<string, Material[]> }) {
  const selected = state.parts.find(({ name }) => name === state.selected);
  const materialsOf = ({ name, geometry }: Part) => state.dyed.get(name) ?? materials.get(geometry) ?? [];
  const chosen = new Set(state.selection);
  // A face that no number shapes leaves those of the whole part, and so does one of a person.
  const piece = !state.worn && (state.piece?.fields.length || state.piece?.rounding) ? state.piece : null;
  // What most people change comes first. A face has only its own numbers, and nothing hides them.
  const plain = studio !== null && state.fields !== null && !piece;
  const [isOpen, setIsOpen] = useState(() => typeof window !== "undefined" && isKeptOpen("numbers"));
  const isAbove = (field: Field) => plain && state.worn !== null && (isOfColour(field, state.worn) || POINTS.some((point) => isOfPoint(field, point)));
  /** It is open for this visit only. The part has the numbers that most people want. */
  const [showsScene, setShowsScene] = useState(false);
  const numbers = useRef<HTMLDivElement>(null);
  const open = () => {
    setIsOpen(!isOpen);
    keepOpen("numbers", !isOpen);
    if (!isOpen) requestAnimationFrame(() => numbers.current?.scrollIntoView({ block: "nearest" }));
  };
  return (
    <div className="parts">
      <section className="area outliner" aria-label="Parts">
        <div className="heading">
          <h2>Scene</h2>
          <CommandButton id="add" studio={studio} state={state} className="icon" popoverTarget="shapes">
            <Plus />
          </CommandButton>
        </div>
        <Names studio={studio} parts={state.parts} selection={state.selection} selected={state.selected} hidden={state.hidden} renaming={state.renaming} materials={materials} dyed={state.dyed} />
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
          {studio && (plain || state.coat) && <Look key={`look of ${selected.name}`} studio={studio} state={state} part={selected} materials={materialsOf(selected)} isPlain={plain} />}
          {plain && (
            <button type="button" className="all" aria-expanded={isOpen} aria-controls="numbers" onClick={open}>
              <Chevron />
              All numbers
            </button>
          )}
          <div id="numbers" ref={numbers} hidden={plain && !isOpen}>
            {studio && state.fields && <Numbers studio={studio} key={selected.name} fields={piece?.fields ?? state.fields.filter((field) => !isAbove(field))} also={piece?.also ?? state.also} rounding={piece?.rounding ?? null} refusal={state.refusal} size={Math.max(...(selected.measures?.size ?? [1]))} isYUp={piece ? null : state.isYUp} busy={state.busy || piece?.isOld === true} />}
            <Measures key={`of ${selected.name}`} studio={studio} state={state} part={selected} materials={materialsOf(selected)} isPlain={plain} />
          </div>
        </section>
      )}
      {!selected && studio && state.numbers.length > 0 && <SceneNumbers studio={studio} numbers={state.numbers} busy={state.busy} isOpen={showsScene} toggle={() => setShowsScene(!showsScene)} />}
    </div>
  );
}

/** The numbers that more than one part can come from. They wait behind one line, below the list. */
function SceneNumbers({ studio, numbers, busy, isOpen, toggle }: { studio: Studio; numbers: readonly SceneNumber[]; busy: boolean; isOpen: boolean; toggle: () => void }) {
  // While a number changes, the text behind it moves. The change is about the text before that.
  const taken = useRef<SceneNumber | null>(null);
  return (
    <section className="area properties" aria-label="Numbers">
      <button type="button" className="all" aria-expanded={isOpen} aria-controls="scene-numbers" onClick={toggle}>
        <Chevron />
        Numbers
      </button>
      <dl id="scene-numbers" className="numbers" hidden={!isOpen}>
        {numbers.map((number, i) => (
          <div key={`${i} ${number.name}`}>
            <dt title={number.name}>{number.name}</dt>
            <dd>
              <NumberField
                label={number.name}
                note={number.about ?? undefined}
                value={number.value}
                disabled={busy}
                onStart={() => {
                  taken.current = number;
                }}
                onChange={(value, moment) => studio.changeNumber(taken.current!, value, moment)}
                onCancel={() => studio.cancelChange()}
              />
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

type NamesProps = Pick<State, "parts" | "dyed" | "selection" | "selected" | "hidden" | "renaming"> & { studio: Studio | null; materials: Map<string, Material[]> };

/** The list of the parts. A scene can have hundreds, and most changes of the page are not about them. */
const Names = memo(function Names({ studio, parts, selection, selected, hidden, renaming, materials, dyed }: NamesProps) {
  const chosen = new Set(selection);
  const choose = (event: MouseEvent, part: string) => (event.shiftKey ? studio?.selectTo(part) : studio?.select(part, true, event.ctrlKey || event.metaKey));
  return (
    <ul>
      {parts.map((part) => {
        const isHidden = hidden.has(part.name);
        const color = (dyed.get(part.name) ?? materials.get(part.geometry))?.[0];
        return (
          <li key={part.name} aria-selected={chosen.has(part.name)} data-last={part.name === selected} data-hidden={isHidden} data-copy={part.copyOf !== undefined}>
            {studio && part.name === renaming ? (
              <NameField name={part.name} studio={studio} color={color} />
            ) : (
              <button type="button" className="part" onClick={(event) => choose(event, part.name)} onDoubleClick={() => studio?.perform("rename")}>
                <span className="swatch" style={color && { background: css(color) }} />
                <span className="name">{part.name}</span>
                {countOf(part) > 1 && <span className="count">{countOf(part)}</span>}
              </button>
            )}
            {!part.copyOf && <button type="button" className="eye" data-tip data-keys={selected === part.name && chosen.size === 1 ? COMMANDS.hide.keys : undefined} aria-label={isHidden ? `Show ${part.name}` : `Hide ${part.name}`} aria-pressed={isHidden} onClick={() => studio?.toggleHidden([part.name])}>
              {isHidden ? <EyeOff /> : <Eye />}
            </button>}
          </li>
        );
      })}
    </ul>
  );
});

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

/** What a person wears, a colour in each line. */
function WornColors({ studio, worn, materials, busy }: { studio: Studio; worn: Worn[]; materials: Material[]; busy: boolean }) {
  return worn.map((what) => (
    <div key={what}>
      <dt>{titled(what)}</dt>
      <dd>
        <ColorField label={titled(what)} color={(materials.find(({ name }) => name === (what === "eyes" ? "irises" : what)) ?? materials[0]).color} disabled={busy} onChange={(color, moment) => studio.change({ kind: "wear", what, color }, moment)} />
      </dd>
    </div>
  ));
}

/** The colour of what is chosen, and what it is the colour of. */
function Coat({ studio, coat, busy }: { studio: Studio; coat: CoatState; busy: boolean }) {
  return (
    <>
      <div>
        <dt>Material</dt>
        <dd>
          <select aria-label="Material" aria-describedby={coat.can === false ? "no-side" : undefined} value={coat.material ?? ""} disabled={busy || coat.can === false} onChange={({ currentTarget }) => studio.material(currentTarget.value.toLowerCase() || null)}>
            <option value="">None</option>
            {Object.entries(KINDS).map(([kind, all]) => (
              <optgroup key={kind} label={kind}>
                {all.map(([name]) => (
                  <option key={name}>{name}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </dd>
      </div>
      <div>
        <dt>Color</dt>
        <dd className="coat">
          <ColorField color={coat.color} about={coat.can === false ? "no-side" : undefined} disabled={busy || coat.can === false} onChange={(color, moment) => studio.color(color, moment)} />
          {coat.isOwn && (
            <button type="button" className="icon" data-tip aria-label="Use the color of the part" disabled={busy} onClick={() => studio.color(null, "keep")}>
              <Undo />
            </button>
          )}
        </dd>
        {coat.can === false && (
          <dd className="also" id="no-side">
            Ask in the chat to color only this side
          </dd>
        )}
      </div>
      {coat.choices.length > 0 && (
        <div className="choice">
          <Radios label="What gets the color" className="halves" options={coat.choices.map(({ on, name }) => ({ id: on, face: name }))} chosen={coat.on} onChoose={(on) => studio.colorOn(on)} />
        </div>
      )}
    </>
  );
}

/** The colour and the measures of the part, whatever the script makes them from. A face has only a colour here. */
function Look({ studio, state, part, materials, isPlain }: { studio: Studio; state: State; part: Part; materials: Material[]; isPlain: boolean }) {
  const { extent, unit, busy, coat, worn } = state;
  if (!isPlain) {
    const isRefused = state.refusal?.label === "Pull";
    return (
      <dl className="look">
        {coat && <Coat studio={studio} coat={coat} busy={busy} />}
        {state.piece?.pulls && (
          <div>
            <dt>Pull</dt>
            <dd>
              <NumberField label="Pull" about={isRefused ? "refusal" : undefined} value={state.piece.pulled} step={10 ** Math.floor(Math.log10(Math.max(...(part.measures?.size ?? [1])) / 50))} unit={unit} disabled={busy || state.piece.isOld === true} onStart={() => {}} onChange={(by, moment) => void studio.pull(by, moment)} onCancel={() => studio.cancelChange()} />
            </dd>
            {isRefused && <Refused refusal={state.refusal!} />}
          </div>
        )}
      </dl>
    );
  }
  return (
    <dl className="look">
      {worn && materials.length > 0 ? <WornColors studio={studio} worn={worn} materials={materials} busy={busy} /> : coat && <Coat studio={studio} coat={coat} busy={busy} />}
      <ImageLine studio={studio} state={state} />
      {state.clip && state.clip.all.length > 1 && (
        <div>
          <dt>Clip</dt>
          <dd>
            <select aria-label="Clip" value={state.clip.now} disabled={busy} onChange={({ currentTarget }) => studio.change({ kind: "clip", clip: currentTarget.value }, "keep")}>
              {state.clip.all.map((clip) => (
                <option key={clip}>{clip}</option>
              ))}
            </select>
          </dd>
        </div>
      )}
      {extent &&
        SIDES.map((name, side) => {
          const also = extent.also[side];
          const value = Number(extent.size[side].toPrecision(4));
          const isRefused = state.refusal?.label === name;
          return (
            extent.can[side] !== null && (
              <div key={name}>
                <dt>{name}</dt>
                <dd>
                  {extent.can[side] ? (
                    <NumberField label={name} about={isRefused ? "refusal" : also.length ? `also-${name}` : undefined} value={value} unit={unit} isLength isLive disabled={busy || !extent.isReady} onStart={() => {}} onChange={(length, moment) => void studio.resize(side as Side, length, moment)} onCancel={() => studio.cancelChange()} />
                  ) : (
                    <span className="only">
                      {value} <abbr>{unit}</abbr>
                    </span>
                  )}
                </dd>
                {also.length > 0 && (
                  <dd className="also" id={`also-${name}`}>
                    with {also.join(", ")}
                  </dd>
                )}
                {isRefused && <Refused refusal={state.refusal!} />}
              </div>
            )
          );
        })}
      {worn && <Points studio={studio} state={state} />}
      {part.measures && !part.measures.watertight && !state.clip && <Solid isClosed={false} />}
    </dl>
  );
}

const titled = (words: string) => words[0].toUpperCase() + words.slice(1);

/** The points that a hand gave a person, one in each line. The others are where the pose has them. */
function Points({ studio, state: { fields, busy } }: { studio: Studio; state: State }) {
  const taken = useRef<Field | null>(null);
  return POINTS.map((point) => {
    const sides = fields!.filter((field) => isOfPoint(field, point));
    return (
      sides.length === 3 && (
        <div key={point} className="point">
          <dt>{titled(point)}</dt>
          <dd>
            {sides.map((field) => (
              <NumberField
                key={field.label}
                label={`${field.step} ${field.label}`}
                value={field.value as number}
                step={0.01}
                disabled={busy}
                onStart={() => {
                  taken.current = field;
                }}
                onCancel={() => studio.cancelChange()}
                onChange={(value, moment) => studio.change({ kind: "number", field: taken.current!, value }, moment)}
              />
            ))}
            <button type="button" className="icon" data-tip aria-label={`Put the ${point} back`} disabled={busy} onClick={() => studio.change({ kind: "release", point: point.replace(" ", "_") }, "keep")}>
              <Cross />
            </button>
          </dd>
        </div>
      )
    );
  });
}

const isOfPoint = ({ step, label }: Field, point: string) => step === "person" && label.length === point.length + 2 && label.startsWith(`${point} `);
const isOfColour = ({ step, label }: Field, worn: readonly string[]) => step === "person" && worn.some((what) => [`${what} red`, `${what} green`, `${what} blue`].includes(label));

/** The image on the part, and how wide it is there. */
function ImageLine({ studio, state: { image, unit, busy } }: { studio: Studio | null; state: State }) {
  return (
    image && (
      <div>
        <dt>Image</dt>
        <dd title={image.file}>
          {image.width === null ? (
            image.file
          ) : (
            <NumberField label="Image width" value={image.width} unit={unit} isLength disabled={busy} onStart={() => {}} onCancel={() => studio?.cancelChange()} onChange={(width, moment) => (width > 0 ? studio?.change({ kind: "image", width }, moment) : "refused")} />
          )}
        </dd>
      </div>
    )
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
            <label>
              <input type="checkbox" aria-label="Y up" checked={isYUp} disabled={busy} onChange={(event) => studio.change({ kind: "up", isY: event.target.checked }, "keep")} />
            </label>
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

/** A material that has only a colour gets a name from the engine, which says nothing to a person. */
const nameOf = (material: Material | undefined): string => (/^rgb_[\d._]+$/.test(material?.name ?? "") ? "" : (material?.name ?? ""));

/** `isPlain` leaves out what is above it. */
function Measures({ studio, state, part, materials, isPlain }: { studio: Studio | null; state: State; part: Part; materials: Material[]; isPlain: boolean }) {
  const { measures } = part;
  const { unit } = state;
  // An edge has no colour, so this is the one of its part.
  const isEdge = !isPlain && state.fields !== null && !state.coat && materials.length > 0;
  // The list above says a name that it has.
  const label = state.coat?.material ? "" : nameOf(materials[0]);
  const sides = studio && materials.length > 1 ? paintedSides(studio.document.text, part.name) : null;
  return (
    <dl>
      {isEdge && (
        <div>
          <dt>Material</dt>
          <dd className="material">
            <ColorField color={materials[0].color} disabled={state.busy} onChange={(color, moment) => studio?.change({ kind: "color", color }, moment)} />
            {materials.length === 1 && nameOf(materials[0])}
          </dd>
        </div>
      )}
      {!(isPlain && state.worn) && (materials.length > 1 || (materials.length > 0 && !isEdge && (label || !(isPlain || state.coat)))) && (
        <div className="materials">
          <dt>{materials.length > 1 ? "Materials" : "Material"}</dt>
          <dd>
            {materials.map((material, i) => (
              <span key={i} className="material">
                <span className="swatch" style={{ background: css(material) }} />
                {materials.length === 1 ? nameOf(material) || (material.name ? "" : "None") : sides?.get(material.name)}
              </span>
            ))}
          </dd>
        </div>
      )}
      {!isPlain && <ImageLine studio={studio} state={state} />}
      {measures && (
        <>
          <div className="size">
            <dt>Size</dt>
            <dd>
              {measures.size.map((side, i) => (
                <Fragment key={SIDES[i]}>
                  {i > 0 && " "}
                  <span>
                    {i > 0 && "× "}
                    <Running value={Number(side.toPrecision(4))} />
                    {i === 2 && <abbr> {unit}</abbr>}
                  </span>
                </Fragment>
              ))}
            </dd>
          </div>
          <Row name="Volume">
            <Running value={measures.volume} as={short} /> <abbr>{unit}³</abbr>
          </Row>
          <Row name="Surface">
            <Running value={measures.area} as={short} /> <abbr>{unit}²</abbr>
          </Row>
          {(measures.watertight || !isPlain) && <Solid isClosed={measures.watertight} />}
        </>
      )}
    </dl>
  );
}

const Solid = ({ isClosed }: { isClosed: boolean }) => <Row name="Solid">{isClosed ? "Closed" : <span className="bad">Has holes</span>}</Row>;

const Running = ({ value, as = String }: { value: number; as?: (value: number) => string }) => as(useRunning(value));

const Row = ({ name, children }: { name: string; children: React.ReactNode }) => (
  <div>
    <dt>{name}</dt>
    <dd>{children}</dd>
  </div>
);

const short = (value: number) => value.toLocaleString("en", { maximumFractionDigits: Math.abs(value) >= 1000 ? 0 : Math.abs(value) >= 1 ? 2 : 4 });
