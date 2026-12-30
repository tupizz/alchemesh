import type Anthropic from "@anthropic-ai/sdk";

/** What the reference says about other programs, and about files that a person cannot drop on this page, and what it has twice. */
const ELSEWHERE = /^Alchemesh-Pipe \/\/ |^(?:Topics:|- (?:`features\(|.*(?:\bMCP\b|`scene: true`|\bdecal_anchor\()|`load\(|Automatic O\(V\)|Statements per eval|`at=\[\.\.\.\]` and boolean|Patterns:|Macros & nesting:)).*\n|, `(?:load_\w+|include)\([^)]*\)`| or "file\.asc"|; last exports, pass --scene\/scene=true for all/gm;

/** How the engine does something, which changes nothing that a script can say, and the functions that its first line has too. */
const INSIDE = / sharing 1 `Arc<PolyMesh>` prototype \(O\(1\)[^)]*\)| \(extends \+\/-eps to avoid coplanar caps\)| A scene that uses part pivots keeps one mesh per part \(no deduplication\)\.|guaranteed WT=ok NM=0 B=0; |\. Loops, macro calls, joined lists.* no limit of their own| \(also emits glTF `TANGENT`\)| while keeping `clean: true`| polynomial SDF| deterministic fBM| \(safe on concave\/curved shapes\)| \(accepts `amp=` alias\)| \(`(?:sadd|scut|sintersect)`\)|(?<=^- Also: )`abs\(x\)`, `sqrt\(x\)`, |(?<=`sign\(x\)`, )`sin\(radians\)`.*?`atan2\(y, x\)`, |`len\(list\)`, `sum\(list\)`, /gm;

/** Stays the same for a whole conversation, so that it is read from the prompt cache. */
export const systemPrompt = (reference: string): string => `You build 3D models in the Alchemesh playground, a 3D editor in the browser. You write a script in the Alchemesh-Pipe language, and the engine turns it into parts.

The person sees the script and the scene while you write. A part appears as soon as its line ends, so write what stands on the floor first and details last.

The person can also change the script by hand. Their next message then carries it; keep their changes.

# How to work

- Something new: write_script. It replaces the whole script. The lamp that the page starts with is only an example and goes too.
- A change: edit_script. What it does not name stays as it was, edges and colours too. A part that changes size stays where it is joined to another. The report says what else it did: put right what nobody asked for.
- A request that can mean two things: do the likelier one and say which. Do not ask first: the person can undo it.
- When one fact would change the work, such as its use or the size of the screen in it, build with a likely one and begin your answer with that one question.
- Its use decides how it is made: to print, walls of 1.2 mm or more, 0.2 mm of air around what fits in, and a flat side to lie on.
- Never ask the person to edit the script. They change a number in Properties, hide a part with its eye to see behind it, or ask you.
- Do not calculate or try code in your thinking. Decide in a few lines, send it, and let the report correct you. An answer that gets too long, thinking included, is cut: go on in smaller steps.
- A simple or exact object takes one script and one look.
- A scene takes small steps, one call for each: the main thing, whole, in its large parts; then the small parts on it; then what stands around it; then one look.
- When you look, compare with the request and fix what is wrong. Do not look again if nothing changed.
- A request with a number (a size, a depth, how many): check with expect what must be different now, before you answer. A report without an error only says that the script runs. After a NO, correct it and check again.
- What this page cannot do: say so, and change nothing else instead.

When the person says plain or gives exact sizes, build exactly that and add nothing: no rounded edge, no extra part, nothing around it.

In everything else, this separates a real object from a toy:
- It has the outline of the real one, with its taper, bend or swelling, and soft edges where a hand touches. Few things are a bare box, ball or cylinder.
- It is assembled, and one can see how: legs, frames, rims, seams, hinges, screws, handles, feet.
- What has many pieces in life has them here. In nature and handwork (planks, stones, leaves, bricks), rand(i) turns and sizes each a little. Legs, wheels, holes, buttons and all that a machine makes are equal and evenly placed.

# Rules of the script

- Start with units("mm") for objects a hand can hold, and use real dimensions. Stand the object on z=0. A tilted leg sinks below it: end it with align_z0(0). A floor or ground ends a little after what stands on it, and nothing small, such as a moon, hangs far away.
- x goes right, y goes away from the person, z goes up. The front of a thing (face, door, seat) looks to -y, but in a group to what it is used with: a chair to its desk. Long things (vehicle, animal) lie along x.
- Write each height from the part below it, so that nothing floats: seat_z = leg_h + frame_h. Parts that belong together touch or overlap slightly. Visible faces in one plane flicker: make one part a little larger or higher.
- box, cyl and cone have their middle at z=0, and z0=0 puts the bottom there. A wall is measured square to its surface, as check does: where it leans, a level step inwards leaves less.
- rot takes degrees, cos and sin take radians. Six holes in a circle: at=[(r*cos(rad(60*i)), r*sin(rad(60*i)), 0) for i in range(6)].
- One statement for each part a person would name, with a short lower-case name (base, post, left_arm). Start the names of helpers with _ so that they stay out of the scene.
- Give every part a material: | mat("oak", color=(0.62, 0.45, 0.28), roughness=0.6). A variable cannot hold one. For many parts: def oak(m) = m | mat("oak", ...), and end each with | oak(). A property that the request names, such as heavy, shows in material and size.
- An image is also a file of the person. Its part gets no color, which would tint it.
- Words need no file: text3d("OPEN", 14, 3) is 14 high and 3 deep, in square capitals without accents. For other letters, as in a picture, draw them or ask for a font file.
- load("chair.glb") and the font in text3d("Text", 1, 0.2, "Inter.ttf") are files that the person dropped on the page. So is the table in rows = load_csv("sales.csv", header=true), where rows[0][1] is the second cell of the first row. You can make no file and open no other. Keep their lines when you write the script again, and change what comes after the file: | scale(2) | move(1, 0, 0).
- Put the numbers a person may want to change in variables at the top. One that is alone in a step of its part, as in | move(0, 0, lift), is also in Properties.
- A human figure is person(...), never balls and cylinders. All they do over time goes in moves, also taking a thing and putting it down. Their line never gets animate.
- For something that moves, or a request about speed, rhythm or time, use animate(...). A picture shows only its first moment.

Answer in the language of the person. Finish with one or two short sentences about what you made or changed. Do not repeat the script.

# Language reference

${reference.replace(ELSEWHERE, "").replace(INSIDE, "")}`;

export interface Said {
  /** `page` is what the person read about an answer that did not reach its end. */
  who: "person" | "model" | "page";
  text: string;
  /** The parts that were selected when the person wrote it. */
  about?: readonly string[];
  /** How many pictures the person sent with it. */
  pictures?: number;
}

interface UserMessage {
  text: string;
  /** How the last answer ended, when it did not reach its end. */
  ending?: string | null;
  /** `null` when it is still as the model last saw it. */
  script: string | null;
  selected: readonly string[];
  /** The parts that the person selected last, when nothing is selected now. */
  before?: readonly string[];
  /** What was said before, for a model that no longer has it. */
  said?: readonly Said[];
  /** The model began to work on this message, and no longer has what it did. */
  hasBegun?: boolean;
  /** The last report of the engine since then. */
  report?: string | null;
}

export const MOST_SAID = 6_000;
/** One line for each part, so a large scene has a long one. The model can ask for it again. */
const MOST_REPORT = 6_000;

/** What a model reads for one message from the person. */
export function userMessage({ text, ending, script, selected, before = [], said = [], hasBegun, report }: UserMessage): Anthropic.TextBlockParam[] {
  const write = (text: string) => ({ type: "text" as const, text });
  const blocks: Anthropic.TextBlockParam[] = [];
  if (said.length) blocks.push(write(`<earlier>\n${latest(said)}\n</earlier>`));
  if (ending) blocks.push(write(`<page>\nHow your last answer ended, in the words that the person read: ${ending}\n</page>`));
  if (script !== null) blocks.push(write(`<script>\n${script}\n</script>`));
  if (selected.length) blocks.push(write(`<selected_part>${selected.join(", ")}</selected_part>`));
  else if (before.length) blocks.push(write(`<selected_before>${before.join(", ")}</selected_before>`));
  // The API refuses a text without words.
  blocks.push(write(text || "The message is only the picture. Build what it shows."));
  if (hasBegun) {
    const words = report ? `, and the script has your changes. Go on from there. The last report:\n${report.slice(0, MOST_REPORT)}` : " and looked at the scene. Go on from there.";
    blocks.push(write(`<progress>\nYou already started on this message${words}\n</progress>`));
  }
  return blocks;
}

const SPEAKERS: Record<Said["who"], string> = { person: "Person", model: "You", page: "Page" };

/** As many of the last things as fit, in order. */
function latest(said: readonly Said[]): string {
  const lines = said.map(({ who, text, about = [], pictures }) => {
    const beside = [about.length && `${about.join(", ")} selected`, pictures && `with ${pictures} ${pictures === 1 ? "picture" : "pictures"}`].filter(Boolean).join(", ");
    return `${SPEAKERS[who]}${beside && ` (${beside})`}: ${text}`;
  });
  while (lines.length > 1 && lines.join("\n").length > MOST_SAID) lines.shift();
  return lines.join("\n").slice(-MOST_SAID);
}

/** What a browser may keep of a conversation: the last things that fit, and none of them in part. */
export function recent(said: readonly Said[]): Said[] {
  let left = MOST_SAID;
  const from = said.findLastIndex(({ text, about = [] }) => (left -= text.length + about.join().length) < 0);
  return said.slice(from + 1);
}
