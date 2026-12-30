<p align="center">
  <img src="https://raw.githubusercontent.com/tupizz/alchemesh/main/docs/assets/alchemesh-banner.png" alt="Alchemesh" />
</p>

# Alchemesh

Alchemesh is a 3D modelling program in Rust that makes models from short scripts, written by you or by an AI agent.
It wants to be a Blender on steroids, friendly to developers from day 0.

[Try it in the browser](https://editor.alchemesh.dev), or [make your first part](#your-first-part-in-one-minute).

## One sentence, one scene

![Twelve scenes: each row is one of the sentences below, and each column is an AI model, from Sonnet 5.6 to Mistral 5 Flash, GPT-6.1 Terra and Haiku 5.5](https://raw.githubusercontent.com/tupizz/alchemesh/main/docs/assets/one-sentence-one-scene.jpg)

Each row is one sentence, and each column is the first try of one AI model:

1. "A corner bakery with a shop window, an awning and two bicycles", asked in Portuguese
2. "A low poly island with palm trees, a hut and a treasure chest"
3. "A round table with four chairs and a teapot"

The AI model wrote a script, and Alchemesh turned it into named parts, which you can move, measure, change and export.

| AI model | Score, out of 10 | Price of a scene | Time to write it |
|---|---:|---:|---:|
| Sonnet 5.6 | 8.7 | 18 cents | about 1 minute |
| Mistral 5 Flash (preview) | 7.2 | 1.9 cents | about 2 minutes |
| GPT-6.1 Terra | 6.0 | 2.8 cents | about 40 seconds |
| Haiku 5.5 | 3.3 | 0.5 cents | about 30 seconds |

The score is from two AI judges, who saw only the pictures.
[The scripts, the instructions and every score](https://github.com/tupizz/alchemesh/blob/main/bench/one-sentence/README.md) are in the repository.

## Try it in the browser

[![The playground: the script of a desk lamp on the left, the lamp in the middle with its red shade selected, and the parts and numbers of the shade on the right](https://raw.githubusercontent.com/tupizz/alchemesh/main/docs/assets/playground.jpg)](https://editor.alchemesh.dev)

Open [editor.alchemesh.dev](https://editor.alchemesh.dev).
There is nothing to install.
Change a number in the script and the lamp changes.
Click a part to move, turn or resize it, and the script changes.
Click it again to choose a hole, a face or an edge, and change the numbers that made it.
A chosen edge can also be rounded or chamfered, without changing the others.
**Download** saves the scene as GLB, 3MF, STL or STEP.

Or type a sentence, and an AI model writes the script.
A few messages a day are free.
For more, connect an OpenRouter account or an Anthropic API key.

## Your first part, in one minute

You need Node.js 18 or newer, and there is nothing to install or compile.
Save this as `mug.alchemesh`:

```alchemesh
units("mm")

_body = cyl(40, 90, segs=96, z0=6)
  | shell(4, open_top=true)
_handle = arc_tube(center=(38, 0, 51), rx=26, rz=28, r=5)
mug = _body
  | add(_handle)
  | mat("glaze", color=(0.15, 0.5, 0.52), roughness=0.2)

coaster = cyl(55, 6, segs=96, z0=0)
  | mat("cork", color=(0.8, 0.62, 0.42), roughness=0.9)
```

Run it:

```bash
npx -y alchemesh eval mug.alchemesh --scene --render mug.png --view iso --out mug.glb
```

<p>
  <img src="https://raw.githubusercontent.com/tupizz/alchemesh/main/docs/assets/first-part.png" alt="A green mug with a handle on a cork coaster, drawn by the command above" width="420" />
</p>

That picture is `mug.png`.
With `--scene`, `mug.glb` has both parts, the mug and the coaster, and it opens in Blender.
The command also prints the size of each part, and `WT=ok` when it is a closed solid.

Now change `90` to `140` and run it again, or [open the same script in the playground](https://editor.alchemesh.dev/#s=Xc_NrsIgEAXgPU8x6QoS0iDXNnbBszRIJ62RguEn0eY-_J2qC68LZkGG73BquJTMm3VtBGPjOU4PMOAenh-VhIFOxjmboZewKdMLBvALeUFPCxLiDcNY4s2UVFGwcbFh8kiATW4s9YzcYSiYDP85SSCsOwgJ6W40eWkzmm6T6QRb60yvnvHPBDtN_K29IldbeDN7u2EjwUUfyVTtoSO1fQ29y7HOS8CcjWo19XHRZop_N-posf9fSH3oLqbrJ77_uO31Po_f-CD-AA).
The [tutorial](docs/tutorials/first-part.md) goes further, with holes, a section and a file for 3D printing.

### Download it

The native program runs the same scripts, converts files from one format to another, and takes a camera of your own.
It needs no Node.js.
On macOS and Linux:

```bash
curl -fsSL https://raw.githubusercontent.com/tupizz/alchemesh/main/scripts/install.sh | sh
```

On Windows, in PowerShell:

```powershell
irm https://raw.githubusercontent.com/tupizz/alchemesh/main/scripts/install.ps1 | iex
```

Or take the file for your computer from the [latest release](https://github.com/tupizz/alchemesh/releases/latest).
Windows can show a warning the first time, because the program for it is not signed.

### Compile it

You need Git, [rustup](https://rustup.rs) and a C linker.
Run this in the folder that has `mug.alchemesh`:

```bash
git clone https://github.com/tupizz/alchemesh.git
cargo build --release --manifest-path alchemesh/Cargo.toml
alchemesh/target/release/alchemesh eval mug.alchemesh --scene --render mug.png --view iso --out mug.glb
```

## Give it to your agent

Alchemesh has an MCP server with four tools: run a script, inspect the scene, go back, and export.
For Claude Code, paste this in a terminal:

<!-- assistants:claude-code -->

```bash
claude plugin install alchemesh --marketplace tupizz/alchemesh
```

<!-- end of assistants -->

Then start `claude` in your project, and ask for a mug on a coaster, saved as `mug.glb`.
After each change Claude offers an address that [opens a copy of the scene in the online editor](docs/how-to/connect-ai-agents.md#open-each-change-in-the-online-editor).

[ChatGPT, Codex, Cursor, VS Code, Antigravity, Grok, Gemini CLI and others](docs/how-to/connect-ai-agents.md#paste-one-of-these) have one paste each too.
An agent can also do the whole setup: give it [`docs/agent-setup.md`](docs/agent-setup.md).

## What it can do

| You want to | Read |
|---|---|
| Make shapes, and cut, join, round or hollow them | [Operations](docs/reference/operations.md) |
| Know that a part is a closed solid, and that parts do not collide | [Lint codes](docs/reference/cli.md#lint-codes) |
| Open 17 file formats, such as GLB, FBX and USDZ, and save 19, such as GLB, 3MF and STEP | [Formats](docs/reference/language-and-formats.md#export-and-import-formats) |
| Get a drawing with dimensions | [`draw`](docs/reference/cli.md#draw) |
| Edit a scene together with other people | [Shared scenes](https://github.com/tupizz/alchemesh/blob/main/apps/playground/README.md#shared-scenes) |
| Move one object in a GLB that you have, and leave the rest as it was | [Edit a GLB](docs/how-to/edit-existing-glb.md) |
| Open a STEP file | [`alchemesh-cad`](https://github.com/tupizz/alchemesh/blob/main/crates/alchemesh-cad/README.md#build--run) |
| Check a part for printing, bending or load | [Optional crates](docs/explanation/architecture.md#opt-in-domain-crates-excluded-from-default-members) |

The last three are separate programs, and each one needs Rust and its own build.

It does not sculpt or trace light yet.
The [roadmap](https://github.com/tupizz/alchemesh/blob/main/ROADMAP.md#where-this-is-going) says in what order that comes.

## Build with it

### JavaScript

Run this in the folder of your own project:

```bash
npm install alchemesh
```

Save this as `cup.mjs`, and run it with `node cup.mjs`:

```js
import { writeFile } from "node:fs/promises";
import { exportMesh } from "alchemesh";

const script = `
units("mm")
cup = cyl(40, 90) | shell(4, open_top=true)
`;
await writeFile("cup.glb", await exportMesh(script, "glb"));
```

The same package runs in [browsers, Cloudflare Workers and other edge runtimes](docs/how-to/embed-wasm-js.md).

### HTTP

The server needs Rust, like [the native program](#compile-it).
Start it in your clone, and ask it for a file from another terminal:

```bash
cargo run --release -p alchemesh-server
```

```bash
curl http://127.0.0.1:8080/v1/eval -o cup.glb \
  -d '{"code": "cup = cyl(40, 90) | shell(4, open_top=true)", "unit": "mm", "format": "glb"}'
```

The [deployment guide](docs/how-to/deploy-http-server.md) has Docker, limits and what to do before you expose it.

## Documentation

[`docs/README.md`](docs/README.md) lists every page by what you want to do.
The references are the [language](docs/reference/language-and-formats.md), the [command line](docs/reference/cli.md) and the [MCP, JavaScript and HTTP interfaces](docs/reference/apis.md).

## Contribute

[`CONTRIBUTING.md`](https://github.com/tupizz/alchemesh/blob/main/CONTRIBUTING.md) takes you from the clone to your first passing test and your first pull request.
[Five principles](docs/explanation/engineering-principles.md) decide what goes in: KISS, DRY, single responsibility, open/closed, and plugins.
Bugs and ideas go in the [issues](https://github.com/tupizz/alchemesh/issues), and [security problems](https://github.com/tupizz/alchemesh/blob/main/SECURITY.md) go in private.

## Licence

Alchemesh is free software under the [GNU GPL, version 3 or later](LICENSE).
It is built on [Sculta](https://github.com/wrong-nebula/sculta), by wrong-nebula and its contributors, and [`NOTICE`](NOTICE) says what changed.
