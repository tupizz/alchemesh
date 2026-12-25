<p align="center">
  <img src="docs/assets/alchemesh-banner.png" alt="Alchemesh" />
</p>

# Alchemesh

**Headless 3D modeling in pure Rust for AI agents, and checked edits to GLB files you already have. CLI, WASM and MCP server.**

## One sentence, one scene

![Three sentences, each turned into a scene by Haiku 5.5, GPT-6.1 Terra, Mistral 5 Flash and Sonnet 5.6: a bakery with two bicycles, an island with a hut and a treasure chest, and a table with four chairs](docs/assets/one-sentence-one-scene.jpg)

Each model got the same instructions and one sentence, and wrote a script in the language of Alchemesh.
The engine turned that script into named parts, which you can move, measure, change and export.

| Model | Score, out of 10 | Price of a scene | Time to write it |
|---|---:|---:|---:|
| Sonnet 5.6 | 8.7 | 18 cents | about 1 minute |
| Mistral 5 Flash (preview) | 7.2 | 1.9 cents | about 2 minutes |
| GPT-6.1 Terra | 6.0 | 2.8 cents | about 40 seconds |
| Haiku 5.5 | 3.3 | 0.5 cents | about 30 seconds |

Measured on 25 December 2026 with five sentences and one or two tries for each.
The score is the mean of two AI judges, who saw only the pictures and did not know the model.
Prices are in US cents, at list price.
The pictures show the first try of each model, and the sentence about the bakery was in Portuguese.

Try your own sentence at [alchemesh.dev](https://alchemesh.dev).

---

**Coming from Sculta?** The programs, crates, npm package and language are now named `alchemesh*`. `.sculta` scripts, `SCULTA_*` settings and files exported by Sculta still work ([what still works](docs/reference/cli.md#names-from-sculta)).

**Build from source for now.** Alchemesh has no packaged release yet. The `sculta-3d` npm package, `npx` commands, install scripts and GitHub Releases mentioned below are Sculta's own and do not include the changes listed here. To get those, [build this repository](#option-2--build-from-this-repository).

Alchemesh replaces headless Blender's 3D mesh modeling, boolean, and studio-preview workflow for AI agents with a single pure-Rust binary, trading the 953 MB desktop stack and brittle `bpy` scripting for a compact declarative pipe language (`Alchemesh-Pipe`), semantic edge/face selectors, strict-by-default manifold CSG booleans, transactional snapshots, and a built-in zero-GPU studio renderer.

| Metric | Stock Headless Blender 5.3 (`bpy`) | **Sculta engine** | Improvement |
|---|---:|---:|---:|
| **Cold-Start Eval + GLB Export** | 1,306.8 ms | **15.3 ms** 8-model suite (`3.9 ms` batch flange) | **~77×–89× faster** |
| **Completion Tokens (12-model avg)** | 294,661 total | **84,551 total** | **3.49× fewer** (up to **15.5×**) |
| **Pass Rate (12 models / 9 labs)** | 79.1% (`bpy`) | **95.5% – 100%** | **+16.4 pp** |
| **Binary / Install Footprint** | 953 MB | **4.28 MB** native on macOS arm64 (**2.46 MB** WASM) | **~220× smaller** |
| **Peak Memory RSS** | 223 MB | **~6–14 MB** (`6.1 MB` macOS / `13.5 MB` Linux) | **~16×–36× less RAM** |
| **MCP Tool Schema Budget** | — | **1,241 `o200k` tokens** (4 tools, Native = WASM) | Fused 1-turn `eval+out[]` |

The sizes and the token budget were measured on this version. The other figures come from Sculta's benchmarks on earlier versions and were not run again for this release.

---

## Edit a GLB you already have

You received a `.glb` and one object has to move, with nothing else disturbed.
`alchemesh-edit` changes that one position, copies the rest of the file as it was, and shows you the result before it saves a new file.
The original is only read.

Build it once from a clone of this repository:

```bash
cargo build --locked --release -p alchemesh-edit -p alchemesh-verify
export PATH="$PWD/target/release:$PATH"
```

Then move a bottle 45 mm to the right:

```bash
alchemesh-edit list --input display.glb --up y              # paths, pivots and sizes
alchemesh-edit prepare --input display.glb --output display-2.glb \
  --node Display/BottleA --move 45,0,0 --unit mm --up y  # nothing saved yet
alchemesh-edit confirm --proposal <folder> --id <id>        # creates display-2.glb
alchemesh-edit discard --proposal <folder>                  # or drops the proposal
```

`prepare` prints the folder, the id, and what the finished file moves:

```text
moves Display/BottleA from (281.239, 60, 302.876) to (326.239, 60, 302.876) mm
with it: LabelA, CapA
stays: 6 other objects
```

Read those lines before you confirm.
The check proves that the file does what you typed, and it cannot know that you meant another object or another unit.

`alchemesh-verify` runs the same check on a file that somebody else edited, and `alchemesh-edit --mcp --root <dir>` offers the same steps to an agent ([details](crates/alchemesh-edit/README.md#as-an-mcp-server)).
The [step-by-step guide](docs/how-to/edit-existing-glb.md) also explains how to go back to an earlier version and what to do when an edit is refused.

What it does not do:

- It moves one object per run. It does not rotate, scale or change geometry.
- It does not look for collisions between objects.
- It refuses files with lights, animation, skins, morph targets, compression or unnamed objects, because it cannot check them.
- Far from the origin it can refuse a move that Blender would show correctly.
- It has no undo for a confirmed file. The file you started from is untouched, so go back to that one.
- It has only been tested on macOS with Apple Silicon.

---

## Features

- **Declarative `Alchemesh-Pipe` Language:** Chain primitives and ops cleanly (`box | bevel | shell | cut`) with semantic selectors (`vertical`, `top_rim`, `bottom_rim`, `outer_rim`, `top`, `sides`)—zero fragile integer vertex indices.
- **Fast, Watertight Pure-Rust Kernel:** Double-precision polyhedral mesh kernel (watertight manifold polygons/triangles), BVH-localized booleans with automatic batch chunking & fallback for multi-hole patterns, **2D parametric sketch primitives & planar-arrangement 2D booleans** (`rect2d`, `circle2d`, `ellipse2d`, `slot2d`, `regpoly2d`, `fillet2d`, `chamfer2d`, `offset2d`, `union2d`, `cut2d`, `intersect2d` → `extrude2d`), **C¹ smooth SDF boolean blending** (`smooth_add`, `smooth_cut`, `smooth_intersect` — "fillet any boolean" with guaranteed `WT=ok NM=0 B=0` and material preservation), **topology-preserving mesh healing** (`| repair()` & `alchemesh convert --repair` welding, T-junction splitting, non-manifold pruning, winding fix & hole capping without destroying sharp CAD edges), Link-Condition coplanar mesh simplification, ring-preserving bevels, shell/solidify, crease-aware Catmull-Clark subsurf, `pipe`, `loft` (`segs` 8..128), helical `thread`, `sweep`, `text3d`, and `pattern_linear`/`pattern_radial`.
- **Declarative `assert` Spatial & Kinematic Contracts, Feature Queries & Deterministic Lint:** Relational placement (`| on(base)`, `| align(axis, min|center|max, val)`), inline **`assert <expr> [, "msg"]`** contracts (`== != < <= > >=`, auto-rolling back with exact delta diagnostics and CLI exit code `3`), BVH-accelerated 3D `clearance(a, b)`, stateless articulation sweeps (**`swing_clear`**, **`slide_clear`**), **`grounded(part, z=0)`**, **`connected([part])`**, 2D `section(part, z)` / `section_loops` / `section_area`, `volume` / `size_x/y/z`, deterministic `features(part)` geometric fact extraction (planes, bores/bosses, symmetry, `min`/`p01`/`med` wall thickness — cached lazily per part and available via `alchemesh inspect <mesh>` or MCP `inspect(part=...)`), Euler genus (`g`) diagnostics, and `alchemesh lint` / `--critique` / MCP `inspect({ lint: true })` (zero-ML-weight craftsmanship checks + pairwise assembly contact graph: `INTERSECTING`, `CONTACT`, `NEAR_GAP`, `DISJOINT`; emits 0 extra tokens on clean builds).
- **Zero-GPU Rendering & Blueprints:** Built-in 4-view (`quad`) or single-view (`front|back|right|left|top|iso`) studio PNG renderer with branchless SSAO-lite + depth silhouettes + L1-streaming pure-Rust Deflate compression (`~20–75 KB` PNG in ~2.8 ms), **diagnostic render modes** (`--mode shaded|section|wire|scale` — mid-plane hatched cutaway, matte clay wireframe overlay, and orthographic ruler ticks + scale bar), plus dimensioned 1200×900 vector SVG technical blueprints (`alchemesh draw`).
- **Universal 3D & 2D↔3D Format Converter, Import & Export:** Pure-Rust, zero-new-dependency import and conversion across **21 formats**: `.glb`, `.gltf` (embedded data URIs & external `.bin`), `.obj` (multi-part `o`/`g`), `.stl` (binary & ASCII), `.3mf` (OPC ZIP with Store & DEFLATE, `model/@unit`, components, transforms & materials), `.ply` (ASCII, binary LE/BE & colors), `.off` (`OFF`/`COFF`/`NOFF`/`4OFF`), `.usda` (OpenUSD ASCII with Xform hierarchy & `metersPerUnit`), `.usdz` (Apple AR / Quick Look 64-byte-aligned uncompressed ZIP), `.dae` (Collada 1.4/1.5), `.amf` (plain XML & ZIP), `.x3d`, `.wrl` (VRML 2.0/97), `.fbx` (pure-Rust Binary v7100–v7700+ & ASCII importer; optional Blender bridge for `.fbx` export & `.blend` import), `.vox` (MagicaVoxel v150 import & voxelizer export via `--voxel-res`), `.dxf` & `.svg` (2D profile → watertight 3D extrusion with hole nesting via `--extrude`, 3D → 2D cross-section cut paths via `--section`, plus 3D `.dxf` `3DFACE` and orthographic `.svg` blueprints), `.alchemesh` scripts as converter inputs, `.step`/`.stp` (analytic B-Rep AP214 export in core + STEP import/convert via `alchemesh-cad convert`), `.png` studio previews, and `.blend` via local Blender bridge (see the [format matrix](docs/reference/language-and-formats.md#export-and-import-formats)). Includes automatic unit scaling (`--from-unit`/`--to-unit`), Y-up ↔ Z-up axis conversion (`--from-up`/`--to-up`), `--ascii` STL/PLY output, pivot/smoothing defaults, multi-part preservation (`--merge` to combine), and topology-preserving QEM decimation (`| decimate(0.5)`). Declare your model unit with `units("mm")` (or `alchemesh eval --unit mm`; default metres) and unit-bearing formats carry it automatically (see [what survives a `.glb` round trip](docs/reference/language-and-formats.md#what-survives-a-glb-import--export-round-trip)).
- **Optional Headless Server (`alchemesh-server`):** Separate opt-in HTTP/1.1 worker crate (`cargo build --release -p alchemesh-server`, compact static binary, scratch `Dockerfile`) with zero impact on the core `alchemesh` CLI, `alchemesh-mcp`, or `alchemesh` npm/WASM bundle.

---

## Quickstart

### Option 1 — Sculta from npm, without the Alchemesh changes (WASM)

```bash
npx -y sculta-3d eval --strict --out flange.glb --render flange.png --draw flange.svg <<'EOF'
flange = box(4, 2, 0.4)
  | mat("brushed_steel", color=(0.55, 0.68, 0.85), metallic=0.9, roughness=0.25)
  | cut(cyl(0.5, 1))
  | cut(cyl(0.25, 1), at=[(-1.4,-0.5,0), (-1.4,0.5,0), (1.4,-0.5,0), (1.4,0.5,0)])
section(flange, 0.0)
EOF
```

### Option 2 — Build from this repository

Requires Rust 1.82+ and a C linker, which on Debian and Ubuntu comes with `sudo apt-get install build-essential`:

```bash
git clone https://github.com/tupizz/alchemesh.git
cd alchemesh
cargo build --release
./target/release/alchemesh eval --strict --out flange.glb --render flange.png --draw flange.svg <<'EOF'
flange = box(4, 2, 0.4)
  | mat("brushed_steel", color=(0.55, 0.68, 0.85), metallic=0.9, roughness=0.25)
  | cut(cyl(0.5, 1))
  | cut(cyl(0.25, 1), at=[(-1.4,-0.5,0), (-1.4,0.5,0), (1.4,-0.5,0), (1.4,0.5,0)])
section(flange, 0.0)
EOF
```

<p align="center">
  <img src="assets/readme_quad_views.png" alt="Built-In Pure-Rust 4-View Studio Renders" width="100%" />
</p>

---

## For AI Agents

Alchemesh is designed for drop-in agent use via **MCP**, **CLI**, **Agent Skills**, or **GBNF constrained decoding**. The setup prompt, `npx` commands and downloads in this section install Sculta; point your agent at your own build to use Alchemesh:

- **Let your coding agent set Sculta up:** paste into Claude Code, Codex, Cursor, or Antigravity:
  ```text
  Run `curl -fsSL https://raw.githubusercontent.com/wrong-nebula/sculta/main/docs/agent-setup.md`, read all of it, and set up Sculta for me.
  ```
- **Agent setup runbook:** [`docs/agent-setup.md`](docs/agent-setup.md)
- **LLM Agent Skill:** [`skills/alchemesh/SKILL.md`](skills/alchemesh/SKILL.md) (`npx skills add wrong-nebula/sculta`)
- **Machine-readable index:** [`llms.txt`](llms.txt)
- **Full agent integration guide:** [`AGENTS.md`](AGENTS.md)
- **Export an assembly:** [Keep two named parts in one GLB with the CLI or MCP](AGENTS.md#export-two-named-parts-in-one-glb).
- **Constrained-decoding grammar:** [`grammar/alchemesh_pipe.gbnf`](grammar/alchemesh_pipe.gbnf) (`alchemesh spec --gbnf`)

### Cross-engine goal planner

Use a single Sculta producer for a CAD export, or pass its mesh directly to a conditioner or renderer. The standalone [Goal Planner (`wrong-nebula/planner`)](https://github.com/wrong-nebula/planner) works backward from requested outputs across all six engines with parallel waves, persistent MCP worker pools, and early-cutoff SHA-256 caching. Rigid assembly is one available recipe. [Goal planner guide](https://github.com/wrong-nebula/sculta/blob/main/examples/goal-planner/README.md)

Available engines include [Clipen](https://github.com/wrong-nebula/clipen) for 2D vector CAD, Sculta for 3D geometry and CAD export, [Hullyeah](https://github.com/wrong-nebula/hullyeah) for pure-quad retopology, UV/PBR baking, mesh conditioning and collision hulls, [BoneDry](https://github.com/wrong-nebula/bonedry) for rigging and animation, [Jolteon](https://github.com/wrong-nebula/jolteon) for lighting and rendering, and [RootCause](https://github.com/wrong-nebula/sculta/blob/main/examples/goal-planner/README.md#rootcause-environments) for procedural terrain and flora.

### MCP Server Setup (`alchemesh-mcp`)

Add the `alchemesh-mcp` server (4 tools: `eval`, `inspect`, `tx`, `export` — **1,241 `o200k` tokens** total, with fused `eval(out=[])`, batched `export(paths=[])`, named `view`, `inspect(part/lint)`, delta-first `observe()`, staleness `sync:`, and opt-in `--log` JSONL session journaling across native & WASM) to any MCP client:

```json
{
  "mcpServers": {
    "alchemesh": {
      "command": "/path/to/alchemesh/target/release/alchemesh-mcp",
      "args": ["--root", "/path/to/project"]
    }
  }
}
```
> `--root` (repeatable, or `ALCHEMESH_MCP_ROOT`) confines `eval.out`, `export`, and `load()` to your project folder — recommended whenever an agent reads untrusted content.

Or invoke directly from any shell-capable agent:
```bash
alchemesh spec                                                # ~485-token language reference
alchemesh eval --strict --critique --out out.glb script.alchemesh # transactional eval + 0-tok clean critique
alchemesh inspect part.usdz                                   # invariants + compiled CAD facts (17 mesh/2D formats)
alchemesh convert in.fbx -o out.glb,out.usdz,out.step,preview.png # universal 21-format converter (units, Y/Z-up, 2D↔3D, voxel)
alchemesh convert logo.svg --extrude 5 -o sign.3mf            # 2D SVG/DXF → watertight 3D extrusion (with holes)
alchemesh-cad convert part.step -o part.glb,part.usdz,cut.dxf --section 0 # STEP AP214 → any format or 2D cut path
alchemesh lint --json script.alchemesh                            # Layer A geometric lint + contact graph
alchemesh render --mode section --out cutaway.png script.alchemesh # diagnostic modes: shaded|section|wire|scale
alchemesh spec --topic stdlib                                  # lazy mechanical macro catalog (0 base-schema tokens)
alchemesh draw --out blueprint.svg script.alchemesh               # dimensioned vector engineering blueprint
```

When a Boolean result depends on shifting the tool, strict evaluation rolls back
with `ALCHEMESH_BOOLEAN_APPROXIMATE`. The CLI defaults to strict mode, exits with
code 3 and writes no output for that operation.

Use `--no-strict` or a session with `strict: false` to inspect the result. The
warning reports the largest measured movement of a tool vertex in model units.
Output error can be larger. Check `boolean_approximate` in eval or lint JSON,
or `asset.extras.boolean_approximate` in a GLB. The flag covers the entire
scene, including exports of unaffected parts. To resume strict evaluation and
export, undo the shifted operation, restore a clean checkpoint or reset the scene.

HTTP binary responses and the JavaScript one-shot helpers `exportMesh`,
`renderPng` and `drawSvg` reject known approximations even in permissive mode.
Request HTTP `format=json` to read the warning. In JavaScript, review the
observation from `session.eval(code, { strict: false })` before calling
`session.exportBytes(...)` or `session.exportSceneBytes(...)`.

---

## Universal 3D & 2D↔3D Converter (`alchemesh convert` & `alchemesh-cad convert`)

Alchemesh doubles as a **pure-Rust, zero-new-dependency universal 3D & 2D↔3D converter** across **21 formats** with automatic unit scaling (`--from-unit`/`--to-unit`), Y-up ↔ Z-up axis conversion (`--from-up`/`--to-up`), multi-part scene & group preservation (`--merge` to combine), topology-preserving mesh healing (`--repair`), ASCII/binary selection (`--ascii`/`--binary`), single-pass multi-output (`-o a,b,c`), and automatic parent-directory creation.

| Category | Formats | Notes |
|---|---|---|
| **Web, Engines & Apple AR** | `.glb`, `.gltf`, `.usda`, `.usdz`, `.x3d`, `.wrl` | PBR materials, node/Xform hierarchies, 64-byte-aligned uncompressed Apple USDZ |
| **3D Printing & Meshes** | `.3mf`, `.stl`, `.obj`, `.ply`, `.off`, `.amf` | Multi-object OPC ZIP `.3mf`, binary/ASCII `.stl` & `.ply`, plain/ZIP `.amf` |
| **DCC & Voxels** | `.fbx`, `.dae`, `.vox`, `.blend` | Pure-Rust Binary (v7100–7700+, zlib, `PreRotation`, materials) & ASCII `.fbx` import; Collada 1.4/1.5; full-color MagicaVoxel `.vox` (`--voxel-res 4..=128`); optional local Blender bridge (`BLENDER_BIN`) for `.blend` ↔ `.fbx` |
| **CAD, 2D Vector & Previews** | `.step`/`.stp`, `.dxf`, `.svg`, `.pdf`, `.png`, `.alchemesh` | Analytic B-Rep `.step` export + `alchemesh-cad convert` STEP import; 2D `.dxf` (with bulge arcs) & `.svg` (with `A`/`S`/`T` & `<g transform>`) → watertight 3D extrusion (`--extrude`); 3D → 2D cross-sections (`--section <z>`); 3D `.dxf` `3DFACE`, `.svg` & `.pdf` blueprints & `.png` studio renders |

```bash
# Multi-output single pass (convert once to web, Apple AR, CAD, and studio PNG)
alchemesh convert model.fbx -o web/model.glb,ar/model.usdz,cad/model.step,preview.png

# Unit + axis conversion with ASCII STL/PLY output
alchemesh convert --from-unit in --to-unit mm --from-up y --ascii part.obj part_mm.stl

# 2D SVG / DXF profile -> watertight 3D solid (automatic hole nesting)
alchemesh convert logo.svg --extrude 5 -o sign.3mf,sign.glb

# 3D CAD STEP AP214 -> any format + 2D laser/CNC DXF cross-section at Z=0
alchemesh-cad convert flange.step -o flange.glb,flange.usdz,cut_z0.dxf --section 0

# Convert an Alchemesh-Pipe script or voxelize any mesh into full-color MagicaVoxel .vox
alchemesh convert part.alchemesh -o part.usdz,part.vox --voxel-res 48
```

See the full [CLI reference](docs/reference/cli.md#convert) and [format matrix](docs/reference/language-and-formats.md#export-and-import-formats).

---

## npm Package (`sculta-3d`)

[![npm version](https://img.shields.io/npm/v/sculta-3d?color=7ae08c&label=npm%20sculta-3d)](https://www.npmjs.com/package/sculta-3d)

This package is published by the Sculta project and does not include the Alchemesh changes. Install or run its zero-dependency WebAssembly engine directly from npm ([**npmjs.com/package/sculta-3d**](https://www.npmjs.com/package/sculta-3d)) on macOS, Linux, Windows, or in JavaScript/TypeScript:

```bash
npm install sculta-3d          # JS/TS ESM + WASM library + CLI + MCP server
npx -y sculta-3d eval --strict --out part.glb script.sculta
npx -y -p sculta-3d sculta-mcp  # stdio MCP server
```

```js
import { evalPipe, exportMesh, renderPng } from "sculta-3d";

const obs = await evalPipe(`flange = box(4, 2, 0.4) | cut(cyl(0.5, 1))`, { strict: true });
const glb = await exportMesh(`flange = box(4, 2, 0.4) | cut(cyl(0.5, 1))`, "glb");
const png = await renderPng(`flange = box(4, 2, 0.4) | cut(cyl(0.5, 1))`, 512);
```

To place a preview over another image, use
`session.exportViewPngBytes({ view: "top", transparent: true, labels: false })`.
`transparent` writes an RGBA PNG. Setting `labels` to `false` centres the model
and removes view names and quad dividers. Both options work independently
on a single part or the full scene (`scene: true`).

### Sculta Native Binaries (Linux, macOS, Windows)

These are Sculta's own downloads. Starting with v0.4.7, the installers verify the archive’s SHA-256 checksum and install `sculta` and `sculta-mcp` without Rust or Node.

```bash
# Linux (x86_64/aarch64, static musl) and macOS (Apple Silicon/Intel) → ~/.local/bin
curl -fsSL https://raw.githubusercontent.com/wrong-nebula/sculta/main/scripts/install.sh | sh
```

```powershell
# Windows x64 → %LOCALAPPDATA%\sculta\bin
irm https://raw.githubusercontent.com/wrong-nebula/sculta/main/scripts/install.ps1 | iex
```

Or download the archive yourself from [Releases](https://github.com/wrong-nebula/sculta/releases/latest): `sculta-linux-{x86_64,aarch64}-musl.tar.gz`, `sculta-macos-{aarch64,x86_64}.tar.gz`, `sculta-windows-x86_64.zip` (plus matching `sculta-server-*` archives).

> [!WARNING]
> **Official downloads only:** Sculta is distributed **exclusively** via [GitHub Releases (`wrong-nebula/sculta`)](https://github.com/wrong-nebula/sculta/releases), [`sculta-3d` on npm](https://www.npmjs.com/package/sculta-3d), and building from its repository. Alchemesh is a separate project with no downloads of its own yet. Unofficial third-party download sites (such as `sculta.cc`) are **not affiliated** with Sculta — do not run executables from them. Always verify archive SHA-256 checksums against GitHub Releases. See [`SECURITY.md`](SECURITY.md) for security reporting and verification details.

---

## Where It Runs (Edge, Cloud, Agent VMs & Air-Gapped Sandboxes)

Because `wasm/sculta.wasm` is a **~2.8 MB zero-import WebAssembly module** (zero WASI, zero top-level `node:*` imports) and the static Linux builds are **~5.6 MB LTO `musl` binaries** that need no GPU, the engine runs almost anywhere. "GitHub Releases" and `sculta-3d` in this section mean Sculta's:

| Environment | Providers / Runtimes | How to Run |
|---|---|---|
| **Edge & Browsers** | Cloudflare Workers, Vercel Edge, Netlify Edge, Deno Deploy, Supabase Edge Functions, Fastly Compute, Chrome/Safari/Firefox | Zero-boilerplate on Cloudflare Workers (`workerd` auto-imports `sculta.wasm`); `sculta-3d/edge` + `sculta-3d/sculta.wasm` (or `fetch()`) everywhere else |
| **Serverless & Containers** | AWS Lambda (`x86_64` & Graviton `aarch64`), ECS/Fargate, App Runner, Cloudflare Containers, Google Cloud Run, Fly.io, Azure, Railway, Render | `npm install sculta-3d` on Node runtimes, static `musl` binary, or the `FROM scratch` [`Dockerfile`](Dockerfile) (`sculta-server`) |
| **Agent VMs & Notebooks** | `boat.dev`, Modal, E2B, Daytona, Google Colab, Kaggle, Codespaces, Gitpod | `npx -y sculta-3d`, `cargo build --release`, or static Linux binary |
| **No-Network Sandboxes** | ChatGPT VM (Code Interpreter / Custom GPTs), air-gapped AWS Lambda & containers | Upload `sculta-sandbox-linux-x86_64.zip` from GitHub Releases (static `sculta` + zero-dep [`sandbox/alchemesh.py`](sandbox/alchemesh.py) + `SKILL.md`) |

### Cloudflare Workers / Edge / Browsers

`sculta` has zero top-level `node:*` imports. On Cloudflare Workers, the `workerd` export condition automatically selects [`lib/workerd.mjs`](lib/workerd.mjs) (which statically imports `../wasm/sculta.wasm` for Wrangler's built-in `CompiledWasm` rule and auto-recovers the cached WASM instance if an isolate ever traps):

```js
// Cloudflare Worker (zero boilerplate, no nodejs_compat required)
import { exportMesh } from "sculta-3d";

export default {
  async fetch(req) {
    const glb = await exportMesh(await req.text(), "glb", { strict: true });
    return new Response(glb, { headers: { "content-type": "model/gltf-binary" } });
  },
};
```

```js
// Vercel Edge / Netlify Edge / Fastly (import ends in .wasm to match bundler rules)
import scultaWasm from "sculta-3d/sculta.wasm";
import { exportMesh } from "sculta-3d";
const glb = await exportMesh("a = box(1, 1, 1)", "glb", { wasm: scultaWasm });

// Browser / Web Worker
import { loadSculta } from "sculta-3d/edge";
const engine = await loadSculta(fetch("/sculta.wasm"));
```

### No-Network Sandboxes (ChatGPT VM & AWS Lambda Python)

GitHub Releases include static `x86_64-unknown-linux-musl` and `aarch64-unknown-linux-musl` binaries (`sculta` CLI, `sculta-mcp`, and `sculta-server`) plus a single-file offline kit (`sculta-sandbox-linux-x86_64.zip` containing `sculta`, [`sandbox/alchemesh.py`](sandbox/alchemesh.py), and `SKILL.md`). `sandbox/sculta.py` automatically copies the binary to `/tmp/sculta` with `chmod +x` when mounted on a `noexec` volume (such as `/mnt/data` in ChatGPT's VM):

```python
import sys, zipfile
zipfile.ZipFile("/mnt/data/sculta-sandbox-linux-x86_64.zip").extractall("/tmp/sculta_kit")
sys.path.insert(0, "/tmp/sculta_kit")
import sculta

print(sculta.eval_pipe(
    "flange = box(4, 2, 0.4) | cut(cyl(0.5, 1))",
    out="/mnt/data/flange.glb",
    render="/mnt/data/flange.png",
))
```

---

## Documentation

Start from the [**Documentation Hub (`docs/README.md`)**](docs/README.md) or jump straight to a guide:

| Goal | Guide |
|---|---|
| Build your first watertight 3D part step by step | [Tutorial: Build your first watertight 3D part](docs/tutorials/first-part.md) |
| Connect Claude Code, Cursor, Codex, ChatGPT VM, or local LLMs | [How to connect AI agents (MCP, CLI, GBNF & Sandboxes)](docs/how-to/connect-ai-agents.md) |
| Embed `alchemesh` in Node.js, Cloudflare Workers, Edge, or browsers | [How to embed alchemesh in JS, Edge, and Browsers](docs/how-to/embed-wasm-js.md) |
| Deploy `alchemesh-server`, Docker, AWS Lambda, or offline sandboxes | [How to deploy the engine (HTTP, Docker, Cloud & Sandboxes)](docs/how-to/deploy-http-server.md) |
| Author in `mm`/`in` or heal & decimate existing meshes | [How to work with units and process existing meshes](docs/how-to/units-and-mesh-processing.md) |
| Move one object in a `.glb` you already have, with a review before saving | [How to change one object in a GLB you already have](docs/how-to/edit-existing-glb.md) |
| CLI flags, exit codes, and native vs WASM parity | [Reference: CLI](docs/reference/cli.md) |
| `Alchemesh-Pipe`, `Alchemesh-DSL`, units, and format matrix | [Reference: Language, units, and formats](docs/reference/language-and-formats.md) |
| MCP schemas, JS/TS/Edge API, and HTTP endpoints & limits | [Reference: MCP, JS/TS/Edge, and HTTP APIs](docs/reference/apis.md) |
| Design rationale, 6-crate workspace, and transactional kernel | [Why Alchemesh exists](docs/explanation/why-alchemesh.md) · [Architecture](docs/explanation/architecture.md) |

---

## Benchmarks

These are the Sculta project's results on earlier versions, kept for reference. All models were evaluated head-to-head on stock headless **Blender 5.3.0 (`bpy`)** vs **Sculta (`Sculta-Pipe`)** across 6 cross-category exact-dimension tasks (`flange_plate`, `pipe_tee`, `beveled_enclosure`, `hex_nut`, `subdiv_mug`, `pedestal_bowl`), verified independently with `trimesh` + `scipy` (Chamfer distance, Hausdorff-99, Generalized Winding Number Volumetric IoU, watertight/0-non-manifold checks, and 16-layer planar sliceability).

<p align="center">
  <img src="assets/readme_benchmarks.png" alt="12-Model Benchmark Results: Sculta vs Stock Blender 5.3" width="100%" />
</p>

### 1. Cross-Lab Results — 12 Models Across 9 Labs (`low` reasoning)

| Model | `bpy` Pass (P@1 / P@3) | **Sculta Pass (P@1 / P@3)** | `bpy` Tokens (API / Comp) | **Sculta Tokens (API / Comp)** | `bpy` Mean IoU | **Sculta Mean IoU** | Comp Token Reduction |
|---|---:|---:|---:|---:|---:|---:|---:|
| `anthropic/claude-opus-5.5` | 4/6 · 6/6 | **6/6 · 6/6** | 15,139 / 9,333 | **6,140 / 731** | 0.973 | **0.980** | **12.77×** |
| `anthropic/claude-haiku-5.5` | 4/6 · 5/6 | **3/6 · 6/6**\* | 36,296 / 25,815 | **18,159 / 8,474** | 0.807 | **0.978** | **3.05×** |
| `google/gemini-4-neon` | 4/6 · 6/6 | **5/6 · 6/6** | 28,447 / 20,867 | **12,938 / 7,388** | 0.970 | **0.974** | **2.82×** |
| `google/gemini-4-hydrogen` | 3/6 · 5/6 | **5/6 · 6/6** | 27,794 / 18,297 | **10,157 / 5,020** | 0.818 | **0.989** | **3.64×** |
| `openai/gpt-6.2-astra` | 4/6 · 6/6 | **4/6 · 6/6** | 9,914 / 5,787 | **6,798 / 950** | 0.970 | **0.978** | **6.09×** |
| `openai/gpt-6.2-sol` | 4/6 · 6/6 | **4/6 · 6/6** | 10,333 / 6,239 | **7,126 / 1,243** | 0.968 | **0.972** | **5.02×** |
| `qwen/qwen4-max` | 2/6 · 4/6 | **4/6 · 6/6** | 43,265 / 36,827 | **19,161 / 12,133** | 0.651 | **0.965** | **3.04×** |
| `z-ai/glm-5.4` | 5/6 · 6/6 | **3/6 · 6/6** | 9,380 / 6,151 | **11,632 / 2,696** | 0.960 | **0.985** | **2.28×** |
| `x-ai/grok-4.7` | 5/6 · 6/6 | **4/6 · 6/6** | 88,001 / 76,397 | **30,024 / 14,558** | 0.966 | **0.972** | **5.25×** |
| `deepseek/deepseek-v4.1-flash` | 1/6 · 1/6 | **3/6 · 4/6** | 61,812 / 56,599 | **37,825 / 29,120** | 0.167 | **0.661** | **1.94×** |
| `tencent/hy4-flash` (`none`) | 1/6 · 1/6 | **3/6 · 5/6** | 52,799 / 22,079 | **10,497 / 1,574** | 0.159 | **0.924** | **14.03×** |
| `mistralai/mistral-large-4-0`† | 0/1 · 1/1 | **1/1 · 1/1** | 12,666 / 10,270 | **1,331 / 664** | 1.000 | **1.000** | **15.47×** |
| **Aggregate (67 paired trials)** | **55.2% · 79.1%** | **67.2% · 95.5%** | **395,846 / 294,661** | **171,788 / 84,551** | **0.768** | **0.944** | **3.49×** |

*\*On subsequent v0.2+ ring-preserving bevel fixes, `claude-haiku-5.5` improved to **6/6 (100%) Pass@1** (10,920 API tokens) and all 4 re-tested models hit **24/24 (100%) Pass@2** (`0.980` Mean IoU).*  
*†Completed 1 paired task (`flange_plate`: 1-shot Sculta vs 3-turn `bpy`) before upstream provider returned HTTP 400.*

### 2. Reasoning-Effort Scaling (`claude-haiku-5.5`, `gpt-6.2-sol`, `gemini-4-hydrogen`, `qwen4-max`)

| Reasoning Level | Paired Tasks | `bpy` Pass@3 | **Sculta Pass@3** | `bpy` API / Cost | **Sculta API / Cost** | `bpy` IoU | **Sculta IoU** | Cost Reduction |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **`none`** | 12 | 83.3% | **91.7%** | 53,812 / \$0.100 | **22,453 / \$0.012** | 0.792 | **0.925** | **8.57×** |
| **`low`** | 24 | 83.3% | **100.0%** | 117,688 / \$0.402 | **54,603 / \$0.132** | 0.811 | **0.976** | **3.05×** |
| **`medium`** | 24 | 83.3% | **100.0%** | 178,275 / \$0.693 | **56,488 / \$0.202** | 0.834 | **0.975** | **3.44×** |
| **`high`** | 24 | 83.3% | **95.8%** | 269,423 / \$1.285 | **80,107 / \$0.326** | 0.864 | **0.941** | **3.95×** |

### 3. Full 12-Task Suite Summary (4 Model Families, 144 Trials)

| Metric | Stock Blender 5.3 (`bpy`) | **Sculta (`Sculta-Pipe`)** | Gain |
|---|---:|---:|---:|
| **Pass@1 / Pass@3** | 68.8% / 85.4% | **81.2% / 97.9%** | **+12.5 pp** |
| **Median Code Tokens (`o200k`)** | 644 | **115** | **5.60× shorter** |
| **Mean Volumetric IoU** | 0.8421 | **0.9814** | **+0.1393** |
| **All 12 Canonical Meshes (build + `.glb`)** | ~15,600 ms | **61.2 ms total (`5.1 ms/mesh`)** | **12/12 `WT=ok NM=0`** |
| **Fuzz & Determinism** | — | **11,000 ops in `2.46 s` (`0.22 ms/op`)** | **0 panics · 0 NaNs · byte-identical `.glb`** |

### 4. Agent Workflow & 100-Scene Diverse Stress Matrix (Native + WASM + `trimesh`)

Verified across **100 diverse 3D models & assemblies** spanning `um`/`mm`/`cm`/`in`/`m`/`ft` scales, 1–30 parts, 7 export formats, and 7 render views ([`bench/stress_matrix_100.py`](bench/stress_matrix_100.py)):

| Metric | Baseline (`main`) | **Optimized** | Gain |
|---|---:|---:|---:|
| **Pass & Cross-ISA Parity (Native = WASM = `trimesh`)** | — | **100 / 100 PASS** | `0` failures, `WT=ok NM=0` |
| **Median MCP Tool Turns (100 scenes)** | 6.0 | **1.0** | **5.0× fewer** (fused `eval(out=[])`) |
| **Total MCP Response Tokens (100 scenes)** | 172,711 | **82,510** | **-52.2%** |
| **Large Scenes (`>=10` parts, median tokens)** | 5,531 | **1,922** | **-64.9%** |
| **Incremental Edit (delta-first `observe()`, median)** | 609 tok | **166 tok** | **-77.8%** |
| **Single-Part `inspect(part=...)` (median)** | 637 tok | **110 tok** | **-82.4%** |
| **8-Model CSG Kernel Suite (`perf_bench`, 5-run median)** | 24.11 ms | **15.25 ms** | **1.58× faster** (`subdiv_mug` **2.45×**) |
| **512×512 4-View Studio Render (`render_512px`)** | 4.67 ms | **2.81 ms** | **1.66× faster** (`-39.8%`) |
| **Layer A `sculta lint` (28-model Track D suite)** | — | **0% FPR · 100% Recall** | **0 extra tokens** on clean `--critique` |

Full logs and methodology: [`docs/EXTENDED_BENCHMARK_REPORT.md`](docs/EXTENDED_BENCHMARK_REPORT.md) · [`docs/VERIFICATION_REPORT.md`](docs/VERIFICATION_REPORT.md) · [`bench/results/stress_matrix_100.json`](bench/results/stress_matrix_100.json).

---

## Changes from Sculta

Everything here was changed on 2026-12-23, on top of Sculta `88c2e18c`:

| Change | Where | Measured result |
|---|---|---|
| Checked edits to an existing GLB, with review before saving, in the terminal and over MCP | new opt-in crates [`alchemesh-verify`](crates/alchemesh-verify/README.md) and [`alchemesh-edit`](crates/alchemesh-edit/README.md) | One object moves, and a change in anything else the check covers is reported |
| Release profile tuned for size, with the geometry kernel still built for speed, and more `wasm-opt` passes | `Cargo.toml`, `package.json` | `alchemesh` on macOS arm64: 4,796,720 B to 4,275,360 B. Rebuilt WASM: 2,481,568 B to 2,465,637 B |
| Compact preview triangles (`RenderTri`), 184 B to 88 B each | `crates/alchemesh-core/src/render.rs` | 13% less peak memory when rendering a dense scene |
| Cheaper BVH4 median splits and self-overlap box tests | `crates/alchemesh-geometry/src/bvh4.rs` | 16.6% fewer instructions in the self-intersection pass |

The two engine changes and the new profile gave byte-identical GLB and PNG files in every comparison with `88c2e18c`.

---

## Contributing & Roadmap

Report bugs and propose changes to Alchemesh in [its issues](https://github.com/tupizz/alchemesh/issues). Please do not send Alchemesh problems to the Sculta maintainers unless they also happen in Sculta.

[`CONTRIBUTING.md`](CONTRIBUTING.md), [`SECURITY.md`](SECURITY.md), [`ROADMAP.md`](ROADMAP.md) and [`contribute/`](contribute/README.md) are inherited from Sculta. Their build steps, budgets and design rules apply here, but their contact links lead to the Sculta project.

---

## License and Attribution

Alchemesh is free software under the GNU General Public License v3.0 or later (`GPL-3.0-or-later`), the same license as Sculta. It comes with no warranty. The full text is in [`LICENSE`](LICENSE).

The engine is the work of [wrong-nebula](https://github.com/wrong-nebula/sculta) and the other Sculta contributors, whose commits and authorship are in the history of that repository. [`NOTICE`](NOTICE) records the origin, the modifications and their date.

"Sculta" is the name of the original project. It appears here to credit it, and in the names that Alchemesh still reads for compatibility.
