/** The hand that moves the keys of the script, and what it has chosen. The sheet draws it and brings the gestures. */
import { type Changed, type Channel, channels, type Ease, easeKeys, frameOf, FRAMES, insertKeys, type Lift, moveKeys, type Picked, removeKeys, tick } from "../language/keys.ts";

/** What the hand needs from the page. */
export interface Desk {
  /** The script without what a hand has not let go of. */
  readonly settled: string;
  readonly time: { second: number; length: number; isPlaying: boolean } | null;
  /** Why nobody can change the script now. */
  closed: () => string | null;
  /** Shows a script that is still in the hand, at the second of now. */
  show: (script: string) => void;
  /** Goes back to the script of before the hand. */
  restore: () => void;
  /** Writes a script, as one step to undo. Resolves when its scene is in the view. */
  write: (script: string) => Promise<void>;
  play: (isPlaying: boolean) => void;
  goTo: (second: number) => void;
  /** Says what the hand does. `null` when it is empty. */
  say: (words: string | null) => void;
  refuse: (why: string) => void;
}

/** The chosen keys of each channel, by their `tick`. */
export type Chosen = ReadonlyMap<string, ReadonlySet<number>>;

export interface KeysState {
  channels: readonly Channel[];
  chosen: Chosen;
  /** The channel that a new key goes into. `null` for all of them. */
  active: string | null;
  /** How many frames the hand has the chosen keys away from their place. `null` when it is empty. */
  by: number | null;
  /** How far their values are up. */
  lift: Lift;
}

const LEVEL: Lift = { by: 0 };
const NOTHING: Chosen = new Map();
const count = (frames: number) => `${Math.abs(frames)} ${Math.abs(frames) === 1 ? "frame" : "frames"}`;
/** Without the noise of floating point. */
const far = (value: number) => String(Number(Math.abs(value).toPrecision(6)));
const quoted = (held: readonly string[]) => held.map((words) => `“${words}”`).join(" and ");

export class KeyHand {
  #desk: Desk;
  #state: KeysState = { channels: [], chosen: NOTHING, active: null, by: null, lift: LEVEL };
  #listeners = new Set<() => void>();
  #isOpen = false;
  /** The script with the keys where the hand has them. */
  #carried: Changed | null = null;
  /** The motion goes on when the hand lets go. */
  #wasPlaying = false;
  /** Hears every new second. A sheet draws it, and React does not draw that often. */
  ticked: ((second: number) => void) | null = null;

  /** Whether a key of the keyboard was for the sheet. */
  pressed: ((event: KeyboardEvent) => boolean) | null = null;

  constructor(desk: Desk) {
    this.#desk = desk;
  }

  get state(): KeysState {
    return this.#state;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  #set(change: Partial<KeysState>): void {
    this.#state = { ...this.#state, ...change };
    for (const listener of this.#listeners) listener();
  }

  /** The channels as the page shows them, also while the hand has some of the keys. */
  get carried(): readonly Channel[] {
    return this.#carried ? channels(this.#carried.script) : this.#state.channels;
  }

  /** The chosen keys, by the times that they have there. */
  get carriedChosen(): Chosen {
    return this.#carried ? chosenOf(this.#carried) : this.#state.chosen;
  }

  get second(): number {
    return this.#desk.time?.second ?? 0;
  }

  get frame(): number {
    return frameOf(this.second);
  }

  get isPlaying(): boolean {
    return this.#desk.time?.isPlaying ?? false;
  }

  /** A closed sheet reads nothing. */
  open(isOpen: boolean): void {
    if (!isOpen) this.letGo(false);
    this.#isOpen = isOpen;
    if (isOpen) this.hear(this.#desk.settled);
  }

  /** The page has another script. What is chosen stays chosen where it still is. */
  hear(script: string): void {
    if (!this.#isOpen) return;
    // Someone else wrote, and the hand goes on from their text.
    if (this.#state.by !== null) script = this.#desk.settled;
    const all = channels(script);
    if (all === this.#state.channels) return;
    const known = new Map(all.map((channel) => [channel.id, channel]));
    const chosen = new Map([...this.#state.chosen].flatMap(([id, ticks]): [string, ReadonlySet<number>][] => {
      const left = new Set(known.get(id)?.keys?.flatMap(({ second }) => (ticks.has(tick(second)) ? [tick(second)] : [])));
      return left.size ? [[id, left]] : [];
    }));
    this.#set({ channels: all, chosen, active: known.has(this.#state.active ?? "") ? this.#state.active : null });
    if (this.#state.by === null) return;
    if (chosen.size) this.#carry(this.#state.by, this.#state.lift);
    else this.letGo(false);
  }

  // What is chosen

  choose(chosen: Chosen, active = this.#state.active): void {
    if (this.#state.by === null) this.#set({ chosen, active });
  }

  chooseAll(): void {
    this.choose(new Map(this.#state.channels.flatMap(({ id, keys }) => (keys ? [[id, new Set(keys.map(({ second }) => tick(second)))] as const] : []))));
  }

  chooseNone(): void {
    this.choose(NOTHING);
  }

  get #picked(): Picked[] {
    const { channels, chosen } = this.#state;
    return channels.flatMap(({ id, keys }) => {
      const ticks = chosen.get(id);
      return ticks && keys ? keys.flatMap(({ second }) => (ticks.has(tick(second)) ? [{ channel: id, second }] : [])) : [];
    });
  }

  // Changes

  /** Whether the script can change, after saying why it cannot. */
  #canChange(): boolean {
    const why = this.#desk.closed();
    if (why) this.#desk.refuse(why);
    return why === null;
  }

  /** Takes the chosen keys in the hand. Returns false when nothing can go with it. With `canLift`, their values can go too. */
  take(canLift = false): boolean {
    if (this.#state.by !== null || !this.#state.chosen.size || !this.#canChange()) return false;
    const { chosen, channels } = this.#state;
    const keys = channels.flatMap(({ id, keys }) => keys?.filter(({ second }) => chosen.get(id)?.has(tick(second))) ?? []);
    if (!keys.some(({ held, fixed }) => held === null || (canLift && fixed.includes(null)))) {
      this.#desk.refuse(`${quoted([...new Set(keys.flatMap(({ held }) => held ?? []))])} in the script sets this time`);
      return false;
    }
    this.#wasPlaying = this.isPlaying;
    if (this.#wasPlaying) this.#desk.play(false);
    this.#set({ by: 0, lift: LEVEL });
    this.#desk.say(count(0));
    return true;
  }

  /** The hand is this many frames from where it took the keys, and so much higher. */
  carry(frames: number, lift = LEVEL): void {
    const { by, lift: before } = this.#state;
    if (by !== null && (frames !== by || lift.by !== before.by || lift.only !== before.only)) this.#carry(frames, lift);
  }

  #carry(frames: number, lift: Lift): void {
    const changed = moveKeys(this.#desk.settled, this.#picked, frames, lift);
    if (!changed) return this.letGo(false);
    const { by, up, held, script } = changed;
    this.#carried = changed;
    this.#set({ by, lift });
    const ways = [...(by || !up ? [`${count(by)}${by ? (by > 0 ? " later" : " earlier") : ""}`] : []), ...(up ? [`${far(up)} ${up > 0 ? "higher" : "lower"}`] : [])];
    this.#desk.say([...ways, ...(held.length ? [`${quoted(held)} stays`] : [])].join(", "));
    this.#desk.show(script);
  }

  /** The hand opens. What it moved is written, or goes back. */
  letGo(isKept: boolean): void {
    const { by, lift } = this.#state;
    if (by === null) return;
    const moved = isKept && (by || lift.by) ? moveKeys(this.#desk.settled, this.#picked, by, lift) : null;
    const changed = moved && (moved.by || moved.up) ? moved : null;
    const goesOn = this.#wasPlaying;
    this.#wasPlaying = false;
    this.forget();
    // Until the engine has the whole motion, the view has only this second of it.
    if (changed) void this.#write(changed).then(() => goesOn && this.#desk.play(true));
    else {
      this.#desk.restore();
      if (goesOn) this.#desk.play(true);
    }
  }

  /** The hand is empty, and someone else takes care of the text. */
  forget(): void {
    if (this.#state.by === null) return;
    this.#carried = null;
    this.#set({ by: null, lift: LEVEL });
    this.#desk.say(null);
    if (this.#wasPlaying) this.#desk.play(true);
    this.#wasPlaying = false;
  }

  /** A key at the second of now, in the active channel or in all of them. */
  insert(): void {
    const { active, channels: all } = this.#state;
    if (this.#state.by !== null || !this.#canChange()) return;
    const ids = active === null ? all.flatMap(({ id, keys }) => (keys ? [id] : [])) : [active];
    const { settled } = this.#desk;
    const changed = insertKeys(settled, ids, Math.round(this.frame) / FRAMES);
    if (!changed) return this.#desk.refuse("The script calculates these values");
    if (changed.script === settled) this.choose(chosenOf(changed));
    else void this.#write(changed);
  }

  /** Every way that the chosen keys go to the next one. The last key of a channel has none. */
  get eases(): ReadonlySet<string> {
    const { channels, chosen } = this.#state;
    return new Set(channels.flatMap(({ id, keys }) => (chosen.has(id) && keys ? keys.slice(0, -1).flatMap(({ second, ease }) => (chosen.get(id)!.has(tick(second)) ? [ease] : [])) : [])));
  }

  /** The chosen keys go to the next one in another way. */
  ease(ease: Ease): void {
    if (this.#state.by !== null || !this.eases.size || !this.#canChange()) return;
    const { settled } = this.#desk;
    const changed = easeKeys(settled, this.#picked, ease);
    if (changed && changed.script !== settled) void this.#write(changed);
  }

  remove(): void {
    if (this.#state.by !== null || !this.#state.chosen.size || !this.#canChange()) return;
    const changed = removeKeys(this.#desk.settled, this.#picked, this.second);
    if (changed) void this.#write(changed);
  }

  #write(changed: Changed): Promise<void> {
    const shown = this.#desk.write(changed.script);
    // The sheet has the new keys at once, and the scene comes when the engine has it.
    this.#set({ channels: channels(changed.script), chosen: chosenOf(changed) });
    return shown;
  }

  // Time

  goToFrame(frame: number): void {
    this.#desk.goTo(Math.max(frame, 0) / FRAMES);
  }

  /** The next key after now, or the last one before it. */
  jump(direction: 1 | -1): void {
    const now = this.frame;
    let next: number | null = null;
    for (const { keys } of this.#state.channels)
      for (const { frame } of keys ?? []) if ((frame - now) * direction > 0.01 && (next === null || (next - frame) * direction > 0)) next = frame;
    if (next !== null) this.goToFrame(next);
  }
}

function chosenOf({ picked }: Changed): Chosen {
  const chosen = new Map<string, Set<number>>();
  for (const { channel, second } of picked) chosen.set(channel, (chosen.get(channel) ?? new Set()).add(tick(second)));
  return chosen;
}
