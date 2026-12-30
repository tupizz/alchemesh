/**
 * The address for assistants in a browser, which cannot start a program. It has one tool and keeps nothing:
 * the script is in the memory while its scene is made, and the scene goes back inside the link.
 */
import { readFile } from "node:fs/promises";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { LONGEST_IN_ANSWER, toLink } from "../../../bin/editor-link.mjs";
import { loadAlchemesh } from "../../../lib/index.mjs";
import { make, module } from "./make.mjs";

const LARGEST_REQUEST = 100_000;
const PAGE = "ui://alchemesh/open-in-the-editor.html";
/** `_meta` is what a client gives to the page and not to the model. */
const FOR_THE_PAGE = "alchemesh/editor";

const { version } = JSON.parse(await readFile(new URL("../../../package.json", import.meta.url), "utf-8"));
const page = await readFile(new URL("./button.html", import.meta.url), "utf-8");
const engine = await loadAlchemesh(module, { fresh: true });
engine.useServerLimits();
const language = engine.spec({ dialect: "pipe", gbnf: false });

const INSTRUCTIONS =
  "`make` builds a 3D scene from a script and keeps nothing: send the whole script each time, also for a small change. " +
  "Every named part shows, so start the name of a part that goes into another one with `_`. " +
  "The answer ends with a line `editor: <address>`. Always give the person that address as a link, and say that it opens a copy of the scene in the online editor. " +
  "What they change there does not come back to you, so ask them to paste the script if they want you to go on from it.";

const answer = (text, more) => ({ content: [{ type: "text", text }], ...more });

function sayLink(link) {
  if (link.length <= LONGEST_IN_ANSWER) return `editor: ${link} (offer it: opens a copy of this scene, changes there do not come back)`;
  return `editor: the link has ${link.length} letters, too many to repeat. The button of this answer has it. Without a button, the person can paste the script in https://editor.alchemesh.dev`;
}

/** Never the script, the link or an error of a library: those can have words of the person. */
const note = (entry) => console.log(JSON.stringify(entry));

function server() {
  const mcp = new McpServer(
    { name: "alchemesh", title: "Alchemesh", version, websiteUrl: "https://alchemesh.dev" },
    // The library says by default that the lists can change, and then a client keeps a request open to hear about it.
    { instructions: INSTRUCTIONS, capabilities: { tools: { listChanged: false }, resources: { listChanged: false } } }
  );
  mcp.registerTool(
    "make",
    {
      title: "Make a 3D scene",
      description:
        "Builds a 3D scene from a script. Answers with the size of each part, what looks wrong, and a link that opens the scene in the online editor. " +
        "Send the whole script each time. With `topic` it explains one part of the language instead.",
      inputSchema: z.strictObject({
        script: z.string().optional().describe(language),
        topic: z.string().optional().describe("One of the Topics of the language, instead of a script"),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: PAGE } },
    },
    async ({ script, topic }, { mcpReq }) => {
      if ((script === undefined) === (topic === undefined)) return answer("ERR: send a script, or a topic", { isError: true });
      if (topic !== undefined) {
        try {
          return answer(engine.specTopic(topic));
        } catch (error) {
          return answer(`ERR: ${error.message}`, { isError: true });
        }
      }
      const start = performance.now();
      const { outcome, text, error } = await make(script, mcpReq.signal);
      note({ outcome, error, ms: Math.round(performance.now() - start), bytes: Buffer.byteLength(script) });
      if (outcome !== "made") return answer(text, { isError: true });
      const link = toLink(script);
      return answer(`${text}\n${sayLink(link)}`, { _meta: { [FOR_THE_PAGE]: link } });
    }
  );
  mcp.registerResource("open-in-the-editor", PAGE, { mimeType: "text/html;profile=mcp-app" }, () => ({
    contents: [{ uri: PAGE, mimeType: "text/html;profile=mcp-app", text: page }],
  }));
  return mcp;
}

const quiet = () => {};

const protocol = createMcpHandler(server, {
  maxRequestBodySize: LARGEST_REQUEST,
  responseMode: "json",
  onerror: (error) => note({ outcome: "refused", error: error.name }),
  logger: { debug: quiet, info: quiet, warn: quiet, error: quiet },
});

/** Whether the body is a list. It reads up to the first letter, as the parser does: without a byte order mark. */
async function isList(request) {
  const letters = new TextDecoder();
  const reader = request.clone().body?.getReader();
  for (;;) {
    const { done, value } = (await reader?.read()) ?? { done: true };
    if (done) return false;
    const first = /[^ \t\r\n]/.exec(letters.decode(value, { stream: true }))?.[0];
    if (!first) continue;
    reader.cancel().catch(quiet);
    return first === "[";
  }
}

export async function fetch(request) {
  // Old versions of the protocol have lists, and one list could take every place and the whole queue.
  if (await isList(request)) {
    note({ outcome: "refused", error: "list" });
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Send one request in each body, not a list" } }, { status: 400 });
  }
  return protocol.fetch(request);
}
