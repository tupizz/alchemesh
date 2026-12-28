/** The machines that a reader takes in hand, one after the other. Each one stands on the table, and is a script in `objects`. */
export interface Station {
  id: string;
  title: string;
  /** The numbers that can be dragged. Each has a line of its own in the script, such as `holes = 8`. */
  numbers: Record<string, { min: number; max: number }>;
  /** The lines that matter here. The editor has all of them. */
  lines: RegExp;
  canSave?: boolean;
}

export const STATIONS: readonly Station[] = [
  { id: "engine", title: "Drag a number. The engine follows.", numbers: { cylinders: { min: 3, max: 7 }, throw: { min: 8, max: 20 } }, lines: /^(cylinders|throw|crank =|def (side|up|along|reach))/ },
  { id: "clock", title: "Move an axle. The teeth still meet.", numbers: { to_wheel: { min: 40, max: 80 }, to_escape: { min: 0, max: 40 } }, lines: /^(to_|barrel_(at|to)|wheel_(at|to)|escape_at)|^ {4}(barrel|wheel)_(at|t)\b/ },
  { id: "arm", title: "Move the cup. The arm follows.", numbers: { cup_x: { min: 240, max: 400 }, cup_y: { min: -200, max: 200 } }, lines: /^(cup_[xy]|far|heading|reach\()|^ +(tip|bend)/ },
  { id: "walker", title: "Write walk, turn and wave.", numbers: { height: { min: 150, max: 200 }, wave: { min: 1, max: 5 } }, lines: /^(height|wave|ana)|^ +(height|moves|\()/ },
  { id: "van", title: "Give it bigger wheels. Then download it.", numbers: { wheel_r: { min: 12, max: 19 } }, lines: /^(wheel_r|floor_z|inst)/, canSave: true },
];

export type Numbers = Record<string, number>;

const LINE = /^([a-z_]+) = (-?[\d.]+)$/;

/** What to show of a script: text, and the numbers that can be dragged. One "…" stands for the lines between two that are shown. */
export function pieces(script: string, { numbers, lines }: Station): (string | { name: string; value: number })[] {
  const shown: string[] = [];
  let isGap = false;
  for (const line of script.split("\n")) {
    if (!lines.test(line)) {
      isGap ||= line.trim() !== "";
      continue;
    }
    if (isGap && shown.length) shown.push("…");
    shown.push(line);
    isGap = false;
  }
  return shown.flatMap((line, i) => {
    const start = i ? "\n" : "";
    const [, name, value] = line.match(LINE) ?? [];
    return name in numbers ? [`${start}${name} = `, { name, value: Number(value) }] : [start + line];
  });
}

/** The script with other numbers. */
export const withNumbers = (script: string, numbers: Numbers) =>
  script.replace(new RegExp(LINE, "gm"), (line, name: string) => (name in numbers ? `${name} = ${numbers[name]}` : line));
