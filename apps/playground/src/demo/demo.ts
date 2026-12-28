/** What a demo is. The words and the scripts were written in advance; the engine and the pictures are live. */
import type { Answer } from "../agent/replay.ts";

export interface Reply {
  answers: Answer[];
  /** What the answer says in numbers, in the language of the scripts. A test asks the engine for each of them. */
  proof: string[];
  /** How many triangles the scene has after it, with every copy, for an answer that says so. */
  triangles?: number;
  /** The only parts that are different after it, for an answer that says so. */
  changes?: string[];
  /** The view goes with the camera of the script after it, but not for who asks for less motion. */
  camera?: true;
}

/** The first request is in the list of demos. */
export interface Demo {
  /** What the visitor of the demo dropped with the first request: the name of each file, and its text. */
  files?: Record<string, string>;
  /** Its card shows the scene at the end, or that of the first request, or what the camera of the script sees at a second. */
  card?: "first" | { second: number };
  /** From which second to which its film shows what the camera of the script sees, for a card that has one. */
  clip?: [from: number, to: number][];
  first: Reply;
  then: (Reply & { ask: string })[];
}

export const write = (thinking: string, script: string): Answer => ({ blocks: [{ thinking }, { tool: "write_script", input: { script } }] });
export const edit = (old_text: string, new_text: string): Answer => ({ blocks: [{ tool: "edit_script", input: { old_text, new_text } }] });
export const look = (view: "quad" | "iso" = "iso"): Answer => ({ blocks: [{ tool: "look", input: { view } }] });
export const check = (part: string, expect: string[]): Answer => ({ blocks: [{ tool: "check", input: { part, expect } }] });
export const say = (text: string): Answer => ({ blocks: [{ text }] });
