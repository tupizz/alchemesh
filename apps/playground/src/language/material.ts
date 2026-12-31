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
