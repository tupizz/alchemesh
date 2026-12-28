/** The address that opens the scene of a session in the online editor. */

import { randomBytes } from "node:crypto";
import { existsSync, realpathSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { basename } from "node:path";
import { deflateRawSync } from "node:zlib";
import { loadAlchemesh } from "../lib/index.mjs";
import { evalWithFiles, limitImports, readAsset } from "./local-files.mjs";

const EDITOR = "https://editor.alchemesh.dev/";
/** What the editor unpacks at most: `LONGEST` in apps/playground/src/studio/share.ts. */
const LONGEST = 400_000;
/** An answer with a longer link would fill the conversation of the assistant. */
export const LONGEST_IN_ANSWER = 16_000;
/** A scene that took longer than this to build is not built again before the answer. */
const PATIENCE_MS = 500;

/** The first 512 letters are all that some assistants read. */
export const INSTRUCTIONS =
  "After every change of the scene, the answer ends with a line `editor: <address>`. " +
  "Always give the person that address as a link, and say that it opens a copy of the scene in the online editor. " +
  "What they change there does not come back to you, so ask them to paste the script if they want you to go on from it. " +
  "The address works while this conversation is open. If the answer names files to drop in the editor, tell the person which ones.";

/**
 * The scripts that make the scene, since the last reset. It follows `undo` and `rollback` as the engine
 * does, and whoever makes a link of them checks the result, so a wrong guess here gives no wrong link.
 */
class Scripts {
  #now = [];
  #before = [];
  #tags = new Map();

  get now() {
    return this.#now;
  }

  ran(code) {
    this.#before.push(this.#now);
    this.#now = [...this.#now, code];
  }

  /** Only the last ones of `all` are needed, unless there are others by now. */
  keep(all, count) {
    if (this.#now === all) this.#now = all.slice(-count);
  }

  went(action, tag) {
    if (action === "checkpoint") {
      this.#tags.delete(tag || "default"); // the last one saved is the one that a bare rollback takes
      this.#tags.set(tag || "default", this.#now);
    } else if (action === "undo") {
      this.#now = this.#before.pop() ?? [];
    } else if (action === "rollback") {
      this.#before.push(this.#now);
      this.#now = this.#tags.get(tag || [...this.#tags.keys()].at(-1)) ?? [];
    } else {
      this.#now = [];
      this.#before = [];
      this.#tags.clear();
    }
  }
}

/** A number that the script keeps is an edit too, although the scene looks the same. */
const setsSomething = (code) => /^[ \t]*[A-Za-z_]\w*[ \t]*=(?!=)/m.test(code);

/** The address of a script that needs no file. */
export function toLink(script) {
  const bytes = Buffer.from(script);
  if (bytes.length > LONGEST) throw new Error(`its script has ${bytes.length} bytes, and a link takes ${LONGEST}`);
  return `${EDITOR}#s=${deflateRawSync(bytes, { level: 9 }).toString("base64url")}`;
}

/** A comment, a text that is no file, an include, or a text in quotes. */
const TOKENS = /#.*|\btext3d\(\s*(?:"[^"\n]*"|'[^'\n]*')|\binclude\(|"([^"\n]*)"|'([^'\n]*)'/g;

/**
 * The script with only the names of its files, as they are after somebody drops them in the editor.
 * No folder of this computer goes in a link. Fails with why that cannot be.
 */
function withoutFolders(script) {
  const files = new Map();
  const names = new Map();
  let text = script.replace(TOKENS, (token, double, single) => {
    if (token.startsWith("include(")) throw new Error("it includes another script, and the editor opens only one");
    const path = double ?? single;
    if (path === undefined || !/\.\w+$/.test(path) || !statSync(path, { throwIfNoEntry: false })?.isFile()) return token;
    const name = basename(path);
    if (names.has(name) && names.get(name) !== realpathSync(path)) throw new Error(`it uses two files with the name ${name}`);
    names.set(name, realpathSync(path));
    files.set(path, name);
    return token[0] + name + token[0];
  });
  const longestFirst = [...files].sort(([a], [b]) => b.length - a.length);
  text = text.replace(/"[^"\n]*"|'[^'\n]*'|#.*/g, (token) =>
    token[0] === "#" ? longestFirst.reduce((comment, [path, name]) => comment.replaceAll(path, name), token) : token
  );
  return { script: text, files: names };
}

/** What two scenes with the same parts, sizes, colours and places have in common. It marks nothing as rendered. */
function looks(session) {
  const { parts, text } = session.inspect();
  const { instances } = session.syncStatus();
  const picture = instances + Object.keys(parts).length && session.exportViewPngBytes({ scene: true, size: 256, view: "quad", labels: false, markRendered: false });
  return JSON.stringify([parts, instances, /\bunit=(\w+)/.exec(text)?.[1]]) + Buffer.from(picture || []).toString("base64");
}

let engine;

/** Whether the script makes that scene in the editor. A script that fails there fails here, with its reason. */
async function makes(scene, { script, files }, allow) {
  // An engine of its own: one that breaks here must not take the scene of the session with it.
  if (!engine || engine._trapped) {
    engine = await loadAlchemesh(undefined, { fresh: true });
    limitImports(engine);
  }
  const session = engine.createSession();
  try {
    for (const [name, path] of files) {
      allow(path);
      session.insertAsset(name, await readAsset(path));
    }
    const nothingElse = () => {
      throw new Error("the editor does not have it");
    };
    await evalWithFiles(engine, session, script, { strict: false }, { allow: nothingElse });
    return looks(session) === scene;
  } finally {
    if (!engine._trapped) session.free();
  }
}

/**
 * The shortest run of the last scripts that makes the scene of `session`, as one script for the editor.
 * An assistant often sends the whole script again, so the last one is mostly enough.
 */
async function scriptOf(session, scripts, allow = () => {}) {
  const scene = looks(session);
  const { now } = scripts;
  let why = "its steps do not give the same scene again in one script";
  for (let count = 1; ; count *= 2) {
    const last = Math.min(count, now.length);
    try {
      const one = withoutFolders(now.slice(-last).join("\n"));
      if (Buffer.byteLength(one.script) > LONGEST) toLink(one.script);
      if (await makes(scene, one, allow)) {
        scripts.keep(now, last);
        return one;
      }
    } catch (error) {
      if (last === now.length) why = error.message;
    }
    if (last === now.length) throw new Error(why);
  }
}

/** The link of a scene that one script made, and the files to drop there. */
export async function linkOf(session, script) {
  const shared = await scriptOf(session, { now: [script], keep() {} });
  return { link: toLink(shared.script), files: [...shared.files.keys()] };
}

const MODES = ["local", "full", "off"];

/** `--editor-link=MODE` and `--no-editor-link`. The last one wins. */
export function editorLinkMode(argv, env = process.env) {
  let mode;
  for (const arg of argv) {
    if (arg === "--no-editor-link") mode = "off";
    else if (arg.startsWith("--editor-link=")) mode = arg.slice("--editor-link=".length);
    else if (arg === "--editor-link") mode = "";
  }
  if (mode !== undefined && !MODES.includes(mode)) throw new Error(`--editor-link must be local, full or off (got '${mode}')`);
  return mode ?? (isElsewhere(env) ? "full" : "local");
}

/** A browser beside the person cannot reach an address of another computer or of a container. */
const isElsewhere = (env) =>
  ["SSH_CONNECTION", "SSH_TTY", "CODESPACES", "REMOTE_CONTAINERS"].some((name) => env[name]) ||
  ["/.dockerenv", "/run/.containerenv"].some((file) => existsSync(file));

const HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

const escaped = (text) => text.replace(/[&<>"']/g, (letter) => `&#${letter.charCodeAt(0)};`);

/** A page and not a redirect: some programs refuse a header as long as a large script. */
const goTo = (link) => `<!doctype html><meta charset="utf-8"><title>Alchemesh</title><script>location.replace("${link}")</script>`;

const cannotOpen = (why) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Alchemesh</title><style>:root{color-scheme:light dark}body{font:16px/1.5 system-ui,sans-serif;max-width:34rem;margin:20vh auto;padding:0 1.5rem}h1{font-size:1.25rem}</style>
<h1>This scene cannot open in the editor</h1><p>The reason: ${escaped(why)}.</p><p>Ask the assistant to export the scene as a GLB file, and drop that file in <a href="${EDITOR}">the editor</a>.</p></html>`;

/** One address on this computer, and nobody can guess its path. `page` gives its page each time it is opened. */
function openAddress(page) {
  const path = `/${randomBytes(16).toString("base64url")}`;
  return new Promise((done, fail) => {
    const server = createServer(async (request, response) => {
      const { port } = server.address() ?? {};
      if (request.method !== "GET" || request.url !== path || request.headers.host !== `127.0.0.1:${port}`) {
        response.writeHead(404, { connection: "close" }).end();
        return;
      }
      const html = await page();
      response.writeHead(200, { ...HEADERS, connection: "close" }).end(html);
    });
    server.on("error", fail);
    server.listen(0, "127.0.0.1", () => {
      done({
        url: `http://127.0.0.1:${server.address().port}${path}`,
        close() {
          server.close();
          server.closeAllConnections?.();
        },
      });
    });
  });
}

/** What the answer of a change says about the editor. */
export class EditorLink {
  #mode;
  #allow;
  #scripts = new Scripts();
  #address = null;
  #revision = 0;
  #ms = 0;
  #session = null;

  /** `allow(path)` throws when the session may not read that path. */
  constructor(mode, allow) {
    this.#mode = mode;
    this.#allow = allow;
  }

  /** After each tool. `undefined` when the scene is as it was, also when an export failed after its script worked. */
  async after(session, name, args, { failed, ms }) {
    if (this.#mode === "off") return undefined;
    this.#session = session;
    const { rev, parts, instances } = session.syncStatus();
    const changed = rev !== this.#revision;
    this.#revision = rev;
    if (failed && !changed) return undefined;
    if (name === "tx") this.#scripts.went(args.action, args.tag?.trim());
    else if (name === "eval" && (changed || setsSomething(args.code))) this.#scripts.ran(args.code);
    if (name === "eval") this.#ms = ms;
    if (!changed || !(parts + instances)) return undefined;
    return this.#line();
  }

  /** The engine broke, and the session starts again with nothing. */
  forget() {
    this.#scripts = new Scripts();
    this.#revision = 0;
  }

  async #line() {
    try {
      if (this.#mode === "local") {
        this.#address ??= await openAddress(() => this.#page()).catch(() => null);
        if (this.#address) return this.#say(this.#address.url, await this.#filesNow());
        this.#mode = "full"; // no port to listen on
      }
      const isQuick = this.#ms <= PATIENCE_MS;
      const { script, files } = isQuick
        ? await scriptOf(this.#session, this.#scripts, this.#allow)
        : withoutFolders(this.#scripts.now.join("\n"));
      const link = toLink(script);
      if (link.length > LONGEST_IN_ANSWER) throw new Error(`its link has ${link.length} letters. \`alchemesh eval --editor-link\` prints it`);
      return this.#say(link, files, isQuick ? "" : ", not checked because the scene is slow to build");
    } catch (error) {
      return `editor: no link for this scene: ${error.message}`;
    }
  }

  #say(address, files, more = "") {
    const drop = files.size ? `\ndrop in the editor: ${[...files.keys()].join(", ")}` : "";
    return `editor: ${address} (offer it: opens a copy of this scene, changes there do not come back${more})${drop}`;
  }

  /** The files that the person has to drop. An earlier script can name one that the scene no longer has. */
  async #filesNow() {
    const { now } = this.#scripts;
    const all = withoutFolders(now.join("\n")).files;
    if (all.size === withoutFolders(now.at(-1) ?? "").files.size || this.#ms > PATIENCE_MS) return all;
    return (await scriptOf(this.#session, this.#scripts, this.#allow)).files;
  }

  async #page() {
    try {
      const { script } = await scriptOf(this.#session, this.#scripts, this.#allow);
      return goTo(toLink(script));
    } catch (error) {
      return cannotOpen(error.message);
    }
  }

  close() {
    this.#address?.close();
  }
}
