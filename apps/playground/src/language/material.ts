import { type Argument, tuple } from "./reading.ts";

/** The materials that the engine knows by name, for the list in the panel. Each has the name in the list first, and then its others. */
export const KINDS: Record<string, readonly (readonly string[])[]> = {
  Metal: [["Aluminium", "aluminum"], ["Brass"], ["Bronze"], ["Chrome"], ["Copper"], ["Gold"], ["Iron", "cast iron", "wrought iron"], ["Silver"], ["Steel", "stainless steel"], ["Brushed steel"], ["Titanium"]],
  Wood: [["Oak", "wood"], ["Pine"], ["Walnut"]],
  "Stone and building": [["Brick", "bricks"], ["Concrete", "cement"], ["Granite"], ["Marble"], ["Stone"], ["Tile", "tiles"]],
  Other: [["Ceramic", "porcelain"], ["Fabric", "cloth"], ["Glass"], ["Leather"], ["Paper"], ["Plastic"], ["Rubber"]],
};

const LISTED = new Map(Object.values(KINDS).flat().flatMap((names) => names.map((name) => [name.toLowerCase(), names[0]])));

/** What the list calls the material that has this name in a script. `null` for a name that is only a label. */
export const materialNamed = (name: string): string | null => LISTED.get(name.toLowerCase().replace(/[_-]/g, " ").trim()) ?? null;

/** How rough each of them is. A test asks the engine for the same. */
const ROUGHNESS: Record<string, number> = {
  Aluminium: 0.4, Brass: 0.3, Bronze: 0.4, Chrome: 0.06, Copper: 0.3, Gold: 0.22, Iron: 0.6, Silver: 0.2, Steel: 0.35, "Brushed steel": 0.45, Titanium: 0.4,
  Oak: 0.6, Pine: 0.65, Walnut: 0.55,
  Brick: 0.9, Concrete: 0.9, Granite: 0.35, Marble: 0.2, Stone: 0.85, Tile: 0.2,
  Ceramic: 0.15, Fabric: 0.95, Glass: 0.05, Leather: 0.6, Paper: 0.9, Plastic: 0.4, Rubber: 0.85,
};
const PATTERNED = new Set([...["Brushed steel", "Leather", "Fabric"], ...[...KINDS.Wood, ...KINDS["Stone and building"]].map(([name]) => name)]);
/** These change nothing about what the name gives. */
const ASIDE = new Set([null, "name", "double_sided", "faces", "tag"]);
const GLASS_TRANSMISSION = "0.9";
/** A part that glows, or has two sides, still does under a label. */
const KEPT = new Set(["emissive", "emissive_strength", "emissive_texture", "emissive_map", "ior", "double_sided"]);
type Value = Pick<Argument, "name" | "text">;
const knownIn = (args: readonly Value[]) => materialNamed((args.find(({ name }) => name === null || name === "name")?.text ?? "").replace(/^["']|["']$/g, ""));

/** A label replaces a pattern, but must glow and let as much light through as the material it covers. `paper` is how rough it is on an opaque one. */
export function underLabel(script: string, args: Argument[], paper: number) {
  const places = args.filter(({ name }) => name === null);
  const field = (...names: string[]) => args.find(({ name }) => name && names.includes(name));
  const color = field("color") ?? places[1];
  // With a colour and more settings the name is only a label, even if it says "glass".
  const described = color && (places.length > 2 || args.some(({ name }) => name !== "color" && !ASIDE.has(name)));
  const known = described ? null : knownIn(args);
  // A name from a variable can be a pattern. Then the label needs coordinates of its own, or it does not show.
  const name = field("name") ?? places[0];
  const isUnread = !!name && !/^["']/.test(name.text);
  const fourth = color && tuple(script, color)?.[3];
  const alpha = field("alpha", "opacity", "a")?.text ?? places[4]?.text ?? (fourth && script.slice(fourth.from, fourth.to));
  const transmission = field("transmission")?.text ?? (known === "Glass" ? GLASS_TRANSMISSION : undefined);
  const roughness = field("roughness", "r")?.text ?? places[3]?.text ?? (known ? ROUGHNESS[known] : 0.5);
  return {
    patterned: known ? PATTERNED.has(known) : !described && isUnread,
    finish: [
      `roughness=${alpha || transmission ? roughness : paper}`,
      alpha && `alpha=${alpha}`,
      transmission && `transmission=${transmission}`,
      ...args.filter(({ name }) => name && KEPT.has(name)).map(({ name, text }) => `${name}=${text}`),
    ].filter(Boolean).join(", "),
  };
}

/**
 * What a known name gives a step that has more values but no colour, as the step would write it. With a
 * colour the name becomes a label, and the step has to say all of this itself.
 */
export function givenBy(args: readonly Value[]): string[] {
  const words = new Set(args.map(({ name }) => name));
  const known = knownIn(args);
  if (!known || [...words].every((word) => ASIDE.has(word)) || ["texture", "map", "base_color_texture"].some((word) => words.has(word))) return [];
  const has = (...names: string[]) => names.some((name) => words.has(name));
  return [
    ...(KINDS.Metal.some(([name]) => name === known) && !has("metallic", "m") ? ["metallic=1"] : []),
    ...(has("roughness", "r") ? [] : [`roughness=${ROUGHNESS[known]}`]),
    ...(known === "Glass" && !has("transmission") ? [`transmission=${GLASS_TRANSMISSION}`] : []),
    ...(PATTERNED.has(known) ? [`texture="${known.toLowerCase()}"`] : []),
  ];
}
