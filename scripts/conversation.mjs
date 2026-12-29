#!/usr/bin/env node
/**
 * Shows a conversation that somebody downloaded from the editor: what happened when, what failed and
 * why, and where the time and the tokens went.
 *
 *   node scripts/conversation.mjs alchemesh.conversation.json
 *   node scripts/conversation.mjs alchemesh.conversation.json --replay answers.json
 *
 * The second one writes each message with the answers of the model, as `apps/playground/src/agent/replay.ts`
 * plays them, so that a test can repeat the problem without a model. A request that the service refused
 * becomes its status, which `willAnswer` of `tests/e2e/fake-claude.ts` plays too.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

/** The same as in `apps/playground/src/agent/record.ts`. */
const FORMAT = "alchemesh-conversation";
const VERSION = 1;

/** What a person waits for. */
const PHASES = { first: "waiting for the first word", think: "thinking", write: "writing the steps", run: "running them on the page", rest: "everything else" };

function fail(words) {
  console.error(words);
  process.exit(1);
}

function read(path) {
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    fail(`${path} cannot be read: ${error.message}`);
  }
  let file = null;
  try {
    file = JSON.parse(text);
  } catch {}
  if (file?.format !== FORMAT) fail(`${path} is not a conversation of the editor.`);
  if (file.version !== VERSION) fail(`${path} has version ${file.version} of the format, and this command reads version ${VERSION}. Take the one from the main branch.`);
  return file;
}

const sum = (list, of) => list.reduce((total, one) => total + (of(one) ?? 0), 0);
const seconds = (ms) => (ms === null ? "not over" : `${(ms / 1000).toFixed(1)} s`);
const short = (n) => (n < 1000 ? `${n}` : `${(n / 1000).toFixed(1)}k`);
const dollars = (n) => `$${n.toFixed(4)}`;
/** One line, whatever is in it. */
const line = (text, most = 110) => {
  const flat = String(text).replace(/\s+/g, " ").trim();
  return flat.length > most ? `${flat.slice(0, most - 1)}…` : flat;
};
const steps = (request) => request.blocks.filter((block) => "tool" in block);
const readTokens = ({ input_tokens = 0, cache_creation_input_tokens: made, cache_read_input_tokens: kept }) => input_tokens + (made ?? 0) + (kept ?? 0);
const tokens = ({ usage }) => (usage ? `${short(readTokens(usage))} in (${short(usage.cache_read_input_tokens ?? 0)} cached), ${short(usage.output_tokens)} out` : "no tokens known");

/** Where the time of a message went. */
function phases({ requests, ms }) {
  const spent = {
    first: sum(requests, ({ firstMs, ms }) => firstMs ?? ms),
    think: sum(requests, ({ blocks }) => sum(blocks, (block) => ("thinking" in block ? block.ms : 0))),
    write: sum(requests, (request) => sum(steps(request), ({ writingMs }) => writingMs)),
    run: sum(requests, (request) => sum(steps(request), ({ runMs }) => runMs)),
  };
  return { ...spent, rest: Math.max(0, (ms ?? 0) - sum(Object.values(spent), (ms) => ms)) };
}

function show({ page, saved, earlier, turns }) {
  const requests = turns.flatMap((turn) => turn.requests);
  const failed = requests.flatMap(steps).filter(({ ok }) => ok === false);
  const out = [];
  out.push(`Saved ${saved}`, ...Object.entries(page).map(([name, value]) => `${name}: ${value}`));
  out.push(`${turns.length} messages, ${requests.length} requests, ${failed.length} failed steps, ${seconds(sum(turns, ({ ms }) => ms))}, ${dollars(sum(requests, (request) => request.dollars))}`);
  if (earlier.length) out.push(`${earlier.length} messages of an earlier visit, without their steps`);

  for (const [i, turn] of turns.entries()) {
    out.push("", `${i + 1}. ${turn.at.slice(11, 19)}  “${line(turn.asked, 80)}”${turn.pictures?.length ? `  with ${turn.pictures.length} ${turn.pictures.length === 1 ? "picture" : "pictures"}` : ""}${turn.about.length ? `  about ${turn.about.join(", ")}` : ""}`);
    out.push(`   ${turn.model} through ${turn.through}, ${seconds(turn.ms)}, ${turn.end?.how ?? "not over"}${turn.startsAnew ? ", without the messages before it" : ""}`);
    let before = Infinity;
    for (const request of turn.requests) {
      const after = Date.parse(request.at) - Date.parse(turn.at);
      out.push(`   +${seconds(after)}  first word ${request.firstMs === null ? "never" : seconds(request.firstMs)}, whole ${seconds(request.ms)}, ${tokens(request)}, ${dollars(request.dollars ?? 0)}${request.stop && !["tool_use", "end_turn"].includes(request.stop) ? `, stopped by ${request.stop}` : ""}`);
      if (request.sent.messages < before && before !== Infinity) out.push("      The conversation was too long and started again.");
      before = request.sent.messages;
      for (const block of request.blocks) {
        if ("thinking" in block) out.push(`      · thought ${seconds(block.ms)}`);
        else if ("text" in block) out.push(`      · “${line(block.text, 90)}”`);
        else {
          const mark = block.ok ? "✓" : block.ok === false ? "✗" : "–";
          const times = `${seconds(block.writingMs)} to write, ${block.ranAt ? `${seconds(block.runMs)} to run` : "never ran"}`;
          out.push(`      ${mark} ${block.tool}  ${times}${block.ok === false ? `: ${line(block.result)}` : ""}`);
        }
      }
      if (request.error) out.push(`      ✗ ${[request.error.status, request.error.type, line(request.error.message)].filter(Boolean).join(" ")}`);
    }
    if (turn.end?.words) out.push(`   The person read: ${line(turn.end.words)}`);
    if (turn.end?.error && !turn.requests.some(({ error }) => error)) out.push(`   ✗ ${line(turn.end.error.message)}`);
  }

  // The same mistake at another line or with another number is the same mistake.
  const alike = Map.groupBy(failed, ({ tool, result }) => `${tool} ${result.replace(/-?\d+(\.\d+)?/g, "#")}`);
  const again = [...alike.values()].filter(({ length }) => length > 1).sort((a, b) => b.length - a.length);
  if (again.length) out.push("", "The same error more than once", ...again.map((all) => `   ${all.length} × ${all[0].tool}: ${line(all[0].result)}`));

  const spent = turns.map(phases);
  const all = sum(spent, (one) => sum(Object.values(one), (ms) => ms));
  if (all) out.push("", "Where the time went", ...Object.entries(PHASES).map(([name, words]) => {
    const ms = sum(spent, (one) => one[name]);
    return `   ${`${Math.round((100 * ms) / all)}%`.padStart(4)}  ${seconds(ms).padStart(8)}  ${words}`;
  }));
  return out.join("\n");
}

/** What the model sent, in the words of `replay.ts`. */
function answers({ turns }) {
  let cut = 0;
  const played = turns.map(({ asked, requests }) => ({
    ask: asked,
    answers: requests.filter(({ ms }) => ms !== null).map(({ blocks, stop, error }) => {
      if (error?.status) return { status: error.status, type: error.type ?? "api_error", message: error.message };
      if (!stop) cut++;
      return {
        blocks: blocks.map((block) => ("tool" in block ? { tool: block.tool, input: block.input } : "thinking" in block ? { thinking: block.thinking } : { text: block.text })),
        // For the page it is the same: a text that ends before its time.
        stop: stop ?? "max_tokens",
      };
    }),
  }));
  if (cut) console.error(`${cut} ${cut === 1 ? "answer was" : "answers were"} cut or stopped, and will end as if ${cut === 1 ? "it was" : "they were"} too long.`);
  return played;
}

const { values, positionals } = parseArgs({ options: { replay: { type: "string" } }, allowPositionals: true });
if (positionals.length !== 1) fail("Usage: node scripts/conversation.mjs <file> [--replay <answers.json>]");
const file = read(positionals[0]);
if (values.replay) writeFileSync(values.replay, `${JSON.stringify(answers(file), null, 2)}\n`);
else console.log(show(file));
