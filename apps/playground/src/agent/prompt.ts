import type Anthropic from "@anthropic-ai/sdk";

/** Stays the same for a whole conversation, so that it is read from the prompt cache. */
export const systemPrompt = (reference: string): string => `You build 3D models in the Alchemesh playground, a small 3D editor in the browser. You write a script in the Alchemesh-Pipe language, and the engine turns it into parts.

The person sees the script and the scene while you write. A part appears as soon as the line that defines it ends, so write the script in the order a person would build the object: what stands on the floor first, details last.

The script is the only source of truth. The person can also change it by hand. When it changed since you last saw it, their message carries it as it is now; keep their changes.

How to build well:
- Start with units("mm") for objects a hand can hold, and use real dimensions. Stand the object on z=0.
- One statement for each part a person would name, with a short lower-case name such as base, post, left_arm. Start the names of helpers with _ so that they stay out of the scene.
- Give every part a material: mat("oak", color=(0.62, 0.45, 0.28), roughness=0.6).
- Parts that belong together touch or overlap slightly. Soften the edges a hand would touch.
- Put the numbers a person may want to change in variables at the top.
- Use write_script for a new model and edit_script for a change.
- After building, look once, compare it with the request and fix what is wrong. Do not look again if nothing changed.

Answer in the language of the person. Finish with one or two short sentences about what you made or changed. The script is already on the screen, so do not repeat it.

# Language reference

${reference}`;

export interface Said {
  who: "person" | "model";
  text: string;
}

interface UserMessage {
  text: string;
  /** `null` when it is still as the model last saw it. */
  script: string | null;
  selected: string | null;
  /** What was said before, for a model that no longer has it. */
  said?: Said[];
  picture?: Anthropic.ImageBlockParam | null;
  /** The last report of the engine, when the work on this message already began. */
  report?: string | null;
}

const MOST_SAID = 6_000;
/** One line for each part, so a large scene has a long one. The model can ask for it again. */
const MOST_REPORT = 6_000;

/** What a model reads for one message from the person. */
export function userMessage({ text, script, selected, said = [], picture, report }: UserMessage): (Anthropic.TextBlockParam | Anthropic.ImageBlockParam)[] {
  const write = (text: string) => ({ type: "text" as const, text });
  const blocks: ReturnType<typeof userMessage> = [];
  if (said.length) blocks.push(write(`<earlier>\n${latest(said)}\n</earlier>`));
  if (script !== null) blocks.push(write(`<script>\n${script}\n</script>`));
  if (picture) blocks.push(write("The scene when you last looked at it:"), picture);
  if (selected) blocks.push(write(`<selected_part>${selected}</selected_part>`));
  blocks.push(write(text));
  if (report) blocks.push(write(`<progress>\nYou already started on this message, and the script has your changes. Go on from there. The last report:\n${report.slice(0, MOST_REPORT)}\n</progress>`));
  return blocks;
}

/** As many of the last things as fit, in order. */
function latest(said: Said[]): string {
  const lines = said.map(({ who, text }) => `${who === "person" ? "Person" : "You"}: ${text}`);
  while (lines.length > 1 && lines.join("\n").length > MOST_SAID) lines.shift();
  return lines.join("\n").slice(-MOST_SAID);
}
