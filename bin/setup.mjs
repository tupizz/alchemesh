/** `alchemesh setup PROGRAM`: puts the MCP server in the settings of an assistant, after the person saw the change and said yes. */
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, sep } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { pasteOf } from "../docs/assistants.mjs";

const setups = JSON.parse(readFileSync(new URL("../docs/assistants.json", import.meta.url), "utf8"));
const { assistants } = setups;
const { name: NAME } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const SERVER = fileURLToPath(new URL("alchemesh-mcp.mjs", import.meta.url));

export const PROGRAMS = assistants.filter(({ setup }) => setup).map(({ id }) => id);

/** Asks on the terminal. An end of the input is a no. */
function ask(question) {
  process.stdout.write(question);
  return new Promise((done) => {
    const lines = createInterface({ input: process.stdin });
    lines.once("line", (line) => {
      done(/^y(es)?$/i.test(line.trim()));
      lines.close();
    });
    lines.once("close", () => done(false));
  });
}

/**
 * The `node` of the PATH when it is this one. The real path of Homebrew and others has the version in it,
 * and the next update takes it away.
 */
function nodePath() {
  const name = process.platform === "win32" ? "node.exe" : "node";
  const found = (process.env.PATH ?? "").split(delimiter).filter(Boolean).map((folder) => join(folder, name));
  return found.find((path) => existsSync(path) && realpathSync(path) === realpathSync(process.execPath)) ?? process.execPath;
}

/**
 * How an assistant starts this server. Whoever came with npx has nothing installed, so the assistant uses npx too,
 * and gets each new version. An app that a person did not open from a terminal does not know where Node is:
 * that is why the paths are whole, and `npx` needs them in PATH once more.
 */
function serverEntry() {
  const command = nodePath();
  if (!SERVER.includes(`${sep}_npx${sep}`)) return { command, args: [SERVER] };
  const npx = join(dirname(process.env.npm_execpath ?? ""), "npx-cli.js");
  if (!existsSync(npx)) throw new Error(`this npx cannot be used by an assistant. Install the program first: npm install -g ${NAME}`);
  const system = process.platform === "win32" ? [join(process.env.SystemRoot ?? "C:\\Windows", "System32")] : ["/usr/local/bin", "/usr/bin", "/bin"];
  return { command, args: [npx, "-y", NAME, "mcp"], env: { PATH: [...new Set([dirname(command), ...system])].join(delimiter) } };
}

function fileOf({ home, ...places }) {
  const file = places.file ?? places[process.platform] ?? places.linux;
  const own = home && process.env[home];
  // The environment names the folder that has this one's last folder, or that one itself.
  if (own) return join(own, file.split("/").slice(home === "XDG_CONFIG_HOME" ? 2 : -1).join(sep));
  return join(...file.replace("%APPDATA%", process.env.APPDATA ?? join(homedir(), "AppData", "Roaming")).replace(/^~/, homedir()).split("/").map((part, i) => (i === 0 ? part || sep : part)));
}

/** TOML with a server of ours, or with a list of servers in a form where one more table would give a key twice. */
const HAS_SERVERS = /^\s*(\[\s*["']?mcp_servers["']?\s*(\]|\.\s*["']?alchemesh["']?\s*[.\]])|["']?mcp_servers["']?\s*[.=])/m;

/** The new text of the file, with the lines that the person sees. `null` when nothing changes, and `byHand` when this program cannot do it safely. */
function change(format, extra, text) {
  const { command, args, env } = serverEntry();
  if (format === "toml") {
    const lines = `[mcp_servers.alchemesh]\ncommand = ${JSON.stringify(command)}\nargs = ${JSON.stringify(args)}\n${env ? `env = { PATH = ${JSON.stringify(env.PATH)} }\n` : ""}`;
    if (text.includes(lines)) return null;
    if (HAS_SERVERS.test(text)) return { lines, byHand: "it already has other settings for MCP servers" };
    return { lines, text: text && text.replace(/\n*$/, "\n\n") + lines || lines };
  }
  const entry = format === "opencode" ? { type: "local", command: [command, ...args], ...(env && { environment: env }) } : { ...extra, command, args, ...(env && { env }) };
  const lines = `"alchemesh": ${JSON.stringify(entry, null, 2)}\n`;
  const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
  let all;
  try {
    all = text.trim() ? JSON.parse(text) : {};
  } catch {
    return { lines, byHand: "it has comments, or it is not valid JSON" };
  }
  let servers = all;
  for (const key of format === "opencode" ? ["mcp", "servers"] : ["mcpServers"]) {
    if (!isObject(servers) || !isObject((servers[key] ??= {}))) return { lines, byHand: `its "${key}" has another form` };
    servers = servers[key];
  }
  const old = servers.alchemesh;
  if (JSON.stringify(old) === JSON.stringify(entry)) return null;
  servers.alchemesh = entry;
  const indent = /^([ \t]+)\S/m.exec(text)?.[1] ?? 2;
  return { lines, old: old && `"alchemesh": ${JSON.stringify(old, null, 2)}\n`, text: JSON.stringify(all, null, indent) + "\n" };
}

const indented = (lines) => lines.trimEnd().replace(/^/gm, "  ");

/** Gives the exit code. Throws when nobody can use this name. */
export async function setup(program) {
  const one = assistants.find(({ id }) => id === program);
  if (!one) throw new Error(`'alchemesh setup' needs one of these: ${PROGRAMS.join(", ")}`);
  if (!one.setup) {
    process.stdout.write(`${one.name} has a command of its own:\n\n${indented(pasteOf(setups, one))}\n`);
    return 1;
  }
  const { format, entry, ...places } = one.setup;
  const named = fileOf(places);
  // Whoever keeps the settings in another folder has a link here, and the link stays.
  const file = existsSync(named) ? realpathSync(named) : named;
  const text = existsSync(file) ? readFileSync(file, "utf8") : "";
  const next = change(format, entry, text);
  const after = `${one.where.replace(/^In a terminal\.\s*/, "")}\n${one.works}`.trim();
  if (!next) {
    process.stdout.write(`${one.name} already has Alchemesh, in ${named}\n${after}\n`);
    return 0;
  }
  if (next.byHand) {
    process.stdout.write(`This command does not change ${named}, because ${next.byHand}.\nPut this there by hand:\n\n${indented(next.lines)}\n`);
    return 1;
  }
  process.stdout.write(`${one.name} starts its MCP servers from this file:\n\n  ${named}\n\n`);
  if (next.old) process.stdout.write(`This goes away:\n\n${indented(next.old)}\n\n`);
  process.stdout.write(`This is new there:\n\n${indented(next.lines)}\n\n`);
  if (!(await ask("Change the file? [y/N] "))) {
    process.stdout.write("\nNothing changed.\n");
    return 1;
  }
  mkdirSync(dirname(file), { recursive: true });
  const isNew = !existsSync(file);
  if (!isNew) copyFileSync(file, `${file}.before-alchemesh`);
  // A stop in the middle leaves the old file whole.
  writeFileSync(`${file}.alchemesh-new`, next.text, { mode: isNew ? 0o600 : statSync(file).mode });
  renameSync(`${file}.alchemesh-new`, file);
  process.stdout.write(`Done.${isNew ? "" : ` The old file is ${named}.before-alchemesh`}\n${after}\n`);
  return 0;
}
