import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";

// The page forbids eval. Firefox reports even the caught attempt Zod makes when it builds its first schema.
if (typeof window !== "undefined") z.config({ jitless: true });

export const VIEWS = ["quad", "iso", "front", "back", "left", "right", "top"] as const;

/** One entry per tool: what Claude reads, and the schema that its input must match before it runs. */
export const TOOLS = {
  write_script: {
    description:
      "Replace the whole script. Use it for a new model, or when most of the script changes. Returns the size, volume and state of every part, or the error with its line.",
    input: z.object({ script: z.string().describe("The complete Alchemesh-Pipe script.") }),
  },
  edit_script: {
    description:
      "Replace one piece of the script and keep the rest, comments included. Returns the same report as write_script. If the engine refuses the result, your text is in the script all the same: correct that text, do not send it again.",
    input: z.object({
      old_text: z.string().describe("Text to replace, copied exactly. It must appear once in the script."),
      new_text: z.string().describe("The text that takes its place."),
    }),
  },
  look: {
    description:
      "See the scene as an image, in the light in which the person sees it. `quad` shows front, right, top and iso at once. With a part name you see that part from near.",
    input: z.object({
      view: z.enum(VIEWS),
      part: z.string().optional().describe("The name of the part to see from near. Leave it out for the whole scene."),
    }),
  },
  check: {
    description:
      "Measure a part (size, holes, flat faces, thinnest walls), or for an empty name what floats, collides or barely touches. `expect` says whether the numbers of a request came true.",
    input: z.object({
      part: z.string().optional().describe("The name of a part, or empty for the scene."),
      expect: z
        .array(z.string())
        .max(8)
        .optional()
        .describe(
          "Comparisons in the language, with the names of the script: abs(size_x(lid) - 40) < 0.1, clearance(lid, box) > 0.2, sum([1 if p[2] < 0 else 0 for p in spots]) == 0. Leave a tolerance, except for a count.",
        ),
    }),
  },
} as const;

export type ToolName = keyof typeof TOOLS;
export type ToolInput<T extends ToolName> = z.infer<(typeof TOOLS)[T]["input"]>;

export const isTool = (name: string): name is ToolName => Object.hasOwn(TOOLS, name);

export const TOOL_DEFINITIONS: Anthropic.Tool[] = Object.entries(TOOLS).map(([name, { description, input }]) => {
  const { $schema, ...schema } = z.toJSONSchema(input);
  return { name, description, input_schema: schema as Anthropic.Tool.InputSchema, eager_input_streaming: true };
});

/** The tools that change the script. */
export const isEdit = (name: string) => name === "write_script" || name === "edit_script";
