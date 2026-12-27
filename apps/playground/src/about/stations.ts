/** The objects that a reader takes in hand, one after the other. Each one is a script in `objects`. */
export interface Station {
  id: string;
  title: string;
  /** The numbers that can be dragged. Each has a line of its own in the script, such as `holes = 8`. */
  numbers: Record<string, { min: number; max: number }>;
  /** The lines that matter here. The editor has all of them. */
  lines: RegExp;
  /** Around the vertical, in radians. */
  turn: number;
  canSave?: boolean;
}

export const STATIONS: readonly Station[] = [
  { id: "flange", title: "Drag a number. The part follows.", numbers: { holes: { min: 3, max: 16 }, bore: { min: 8, max: 26 }, collar: { min: 16, max: 80 } }, lines: /^(holes|bore|collar|flange)|add|cut|at=around|bevel/, turn: 0.2 },
  { id: "gear", title: "One word makes a gear.", numbers: { teeth: { min: 16, max: 34 }, helix: { min: -30, max: 30 } }, lines: /^(teeth|helix|gear)|module/, turn: 0.3 },
  { id: "vase", title: "A formula can be a shape.", numbers: { waves: { min: 0, max: 11 }, twist: { min: -180, max: 180 } }, lines: /^(waves|twist|def (belly|wave)|vase| +for)/, turn: 0 },
  { id: "duck", title: "Round shapes melt into each other.", numbers: { soft: { min: 6, max: 18 } }, lines: /^(soft|_)|^ +at=|smooth_add\(_/, turn: -0.5 },
  { id: "lamp", title: "Move the head. The arm bends to reach it.", numbers: { left: { min: -60, max: 220 }, height: { min: 300, max: 480 } }, lines: /^(left|height|goal|joint\("(sh|el)|reach)|^ +(at|tip)=/, turn: 0.15 },
  { id: "person", title: "People come with ten poses.", numbers: { pose: { min: 0, max: 9 }, height: { min: 150, max: 200 } }, lines: /^(pose|height|ana)|^ +("|poses|shoes)/, turn: 0.35 },
  { id: "mug", title: "Save it for Blender, a 3D printer or CAD.", numbers: {}, lines: /^(_|mug|coaster)|shell|rx=|add/, turn: 0.5, canSave: true },
];

export type Numbers = Record<string, number>;

const LINE = /^([a-z]+) = (-?[\d.]+)$/;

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
