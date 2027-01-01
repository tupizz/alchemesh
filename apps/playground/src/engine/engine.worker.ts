import { loadAlchemesh } from "../../../../lib/edge.mjs";
import { lettersIn, loadLetters } from "../../../../lib/letters.mjs";
import { loadPeople, personIn } from "../../../../lib/person.mjs";
import { persist } from "../arrival.ts";
import { LARGEST_FILE } from "../files/files.ts";
import { engineModule, personModule } from "./modules.ts";
import { lighten } from "./picture.ts";
import { Session } from "./session.ts";
import { type Gift, NO_MEMORY, type Replies, type Reply, type Request } from "./types.ts";

/** What takes long gives its turn after this, and nobody notices the wait. */
const TURN_MS = 30;

let memory: WebAssembly.Memory | null = null;
/** The engine asks for as much as this at once for the largest parts. In pages of 64 KB. */
const LARGEST_STEP = 2 ** 14;

/** Why the engine broke. Nobody uses its memory again, so this can ask for more of it. */
function whyBroken(error: WebAssembly.RuntimeError): Error {
  try {
    memory?.grow(LARGEST_STEP);
    return error;
  } catch {
    return new RangeError(NO_MEMORY);
  }
}

// The page sends the engine first. Only a running session can ask for the person module.
let receive: (module: WebAssembly.Module | null) => void;
const fromPage = () => new Promise<WebAssembly.Module | null>((resolve) => (receive = resolve));
// Some browsers report that they cannot copy a module only at the receiving end.
self.onmessageerror = () => receive(null);
const session = fromPage()
  .then((module) => persist(async () => loadAlchemesh(module ?? (await engineModule()))))
  .then((engine) => {
    engine.setImportLimits({ maxBytes: LARGEST_FILE });
    memory = engine.memory;
    return new Session(engine as never);
  });
session.then(
  (on) => self.postMessage({ isLoaded: true, reference: on.reference() } satisfies Reply),
  () => self.postMessage({ isLoaded: false } satisfies Reply),
);

async function answer(on: Session, request: Request): Promise<Replies[keyof Replies]> {
  switch (request.kind) {
    case "run":
      return on.run(request.script);
    case "tint":
      return on.tint(request.script);
    case "look":
      return lighten(on.look(request.view, request.part, request.size));
    case "check":
      return on.check(request.part, request.expected, request.before);
    case "effects":
      return on.effects(request.before);
    case "aim":
      return on.aim(request.script, request.joint, request.target);
    case "points":
      return on.points(request.script, request.part);
    case "put":
      return on.put(request.script, request.part, request.limb, request.at);
    case "ready":
      return on.ready(request.script, request.part);
    case "bend":
      return on.bend(request.script, request.part, request.limb, request.at);
    case "origin":
      return on.origin(request.script, request.part, request.spot);
    case "coat":
      return on.coat(request.script, request.part, request.spot, TURN_MS);
    case "rounding":
      return on.rounding(request.script, request.part, request.edge);
    case "extent":
      return on.extent(request.script, request.part, request.fields, TURN_MS);
    case "canPull":
      return on.canPull(request.script, request.part, request.fields, request.spot, TURN_MS);
    case "pull":
      return on.pull(request.script, request.part, request.fields, request.spot, request.by, request.isOnWay);
    case "resize":
      return on.resize(request.script, request.part, request.fields, request.side, request.length, request.isOnWay);
    case "width":
      return on.width(request.script, request.part, request.step, request.width);
    case "shares":
      return on.shares(request.script, request.part, request.from, request.other);
    case "measure":
      return on.measure(request.name, request.bytes, request.unit);
    case "give":
      on.give(request.name, request.bytes);
      return true;
    case "instant":
      return on.instant(request.script, request.second, request.shown);
    case "cameras":
      return on.cameras();
    case "export":
      return on.export(request.format, request.hidden);
    case "print":
      return on.print(request.hidden, request.isFlat);
    case "step":
      return on.step(request.hidden);
  }
}

/** The body of a person comes with the first script that has one, and so do the letters of each font. */
async function answerWithFiles(on: Session, { id, request }: { id: number; request: Request }): Promise<Replies[keyof Replies]> {
  try {
    return await answer(on, request);
  } catch (error) {
    const letters = lettersIn(error);
    if (!letters && (on.people || !personIn(error))) throw error;
    const person = letters ? null : fromPage();
    self.postMessage({ id, isFetching: true, needsPerson: !!person } satisfies Reply);
    try {
      if (letters) on.letters.set(letters, await persist(() => loadLetters(letters)));
      if (person) {
        // Pass the promise so the body still travels in parallel with the module.
        const code = () => person.then((module) => module ?? personModule());
        on.people = await persist(() => loadPeople({ module: code() }));
      }
    } catch {
      const message = `The ${letters ? "letters of this font" : "body of a person"} did not arrive. Check the connection, then change the script to try again.`;
      if (request.kind === "run") return { ok: false, line: null, message, download: true };
      throw new Error(message);
    }
    self.postMessage({ id, isFetching: false } satisfies Reply);
    return answerWithFiles(on, { id, request });
  }
}

function transfers(value: Replies[keyof Replies]): Transferable[] {
  if (value instanceof Uint8Array) return [value.buffer];
  if (typeof value !== "object" || value === null || Array.isArray(value) || "min" in value || "also" in value || "alike" in value || "step" in value || "faces" in value || "by" in value || "length" in value || "refusal" in value || "matrix" in value) return [];
  if ("second" in value) return [value.matrices.buffer];
  if ("normals" in value) return [value.positions.buffer, value.normals.buffer];
  if ("bytes" in value) return [value.bytes.buffer];
  if ("ok" in value && !value.ok) return [];
  const arrays = value.geometries.flatMap(({ positions, normals, indices, colors, uvs, follows, rest, shapes }) => [positions, normals, indices, colors, uvs, follows, rest, shapes]);
  if (!("ok" in value)) return arrays.flatMap((array) => (array ? [array.buffer] : []));
  const moving = value.moving && [value.moving.data.places, ...(value.moving.data.people ?? []).map(({ numbers }) => numbers)];
  return [...arrays, ...value.images.map(({ bytes }) => bytes), ...(moving ?? [])].flatMap((array) => (array ? [array.buffer] : []));
}

/** Each worker gets the files of the last one. Nobody waits for that, so it only says what went wrong. */
function take(on: Session, { name, bytes }: Gift): void {
  try {
    on.give(name, bytes);
  } catch (error) {
    self.postMessage({ lost: name, why: error instanceof Error ? error.message : String(error), isBroken: error instanceof WebAssembly.RuntimeError } satisfies Reply);
  }
}

self.onmessage = async ({ data }: MessageEvent<{ id: number; request: Request } | { gift: Gift } | { module: WebAssembly.Module | null }>) => {
  if ("module" in data) return receive(data.module);
  if ("gift" in data) return void session.then((on) => take(on, data.gift), () => {});
  let reply: Reply;
  try {
    const value = await answerWithFiles(await session, data);
    self.postMessage({ id: data.id, value } satisfies Reply, { transfer: transfers(value) });
    return;
  } catch (error) {
    // After a trap the engine's memory cannot be trusted, so the page replaces this worker.
    // It hears of an error that is reported, and not of one that a promise throws.
    if (error instanceof WebAssembly.RuntimeError) return reportError(whyBroken(error));
    reply = { id: data.id, error: error instanceof Error ? error.message : String(error) };
  }
  self.postMessage(reply);
};
