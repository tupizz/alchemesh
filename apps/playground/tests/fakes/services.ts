/** The store and the AI Gateway of the free trial, for a real server that runs in the tests. */
import { createServer } from "node:http";
import { type Answer, toEvents, toServerSentEvent } from "../../src/agent/replay.ts";
import { FakeStore } from "./store.ts";

const store = new FakeStore();
const USAGE = { input_tokens: 1000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1000 };
const STOOL = 'units("mm")\nseat = cyl(150, 20) | move(0, 0, 400)\nleg = cyl(20, 400)\n';

/** The first messages that already found it overloaded. The next try gets an answer. */
const turnedAway = new Set<string>();

/** Builds when the person asks, and says what the server was told when the tool is done. */
function reply(request: { model: string; messages: { content: unknown }[] }): Answer {
  const last = JSON.stringify(request.messages.at(-1)!.content);
  return last.includes("tool_result") ? { blocks: [{ text: `A stool from ${request.model}.` }] } : { blocks: [{ tool: "write_script", input: { script: STOOL } }] };
}

createServer((request, response) => {
  let body = "";
  request.on("data", (chunk) => (body += chunk));
  request.on("end", async () => {
    if (request.url === "/store/pipeline") return void response.end(JSON.stringify(store.pipeline(body)));
    if (request.url !== "/gateway/v1/messages" || request.headers.authorization !== "Bearer site-token") return void response.writeHead(request.url === "/" ? 200 : 401).end("{}");
    if (body.includes("overloaded") && !body.includes("tool_result") && !turnedAway.has(body)) {
      turnedAway.add(body);
      return void response.writeHead(529, { "content-type": "application/json" }).end('{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}');
    }
    response.writeHead(200, { "content-type": "text/event-stream" });
    for (const { wait, event } of toEvents(reply(JSON.parse(body)), crypto.randomUUID().slice(0, 8), { characters: 5, every: 3, pause: 5 }, USAGE)) {
      if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
      response.write(toServerSentEvent(event));
    }
    response.end();
  });
}).listen(Number(process.env.PORT), "127.0.0.1");
