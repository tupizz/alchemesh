# CLI reference

Both command lines in 0.4.10 use the same Rust engine.

- `alchemesh`, native: Rust binary compiled from `crates/alchemesh-cli/src/main.rs`.
- `alchemesh` of the npm package: Node.js (`>=18.0.0`) WebAssembly wrapper at `bin/alchemesh.mjs`.

## Subcommands

| Subcommand | Native `alchemesh` | WASM `alchemesh` | Description |
| --- | --- | --- | --- |
| `eval` | Yes | Yes | Evaluate a script from a file path or stdin (`-` or omitted), print observation, and optionally export mesh, PNG, or SVG. |
| `lint` | Yes | Yes | Evaluate a script and run deterministic Layer A craftsmanship lint + pairwise assembly contact graph. |
| `render` | Yes | Yes | Evaluate a script and render a software PNG preview (`--out preview.png` required; pass `--scene` for all parts). |
| `draw` | Yes | Yes | Evaluate a script and draw a blueprint. Both accept SVG. Native also accepts PDF and DXF. Pass `--scene` for all parts. |
| `inspect` | Yes | Yes, without features | Inspect invariants and features of a mesh or 2D profile file (`.glb`, `.gltf`, `.obj`, `.stl`, `.3mf`, `.ply`, `.off`, `.usda`, `.usdz`, `.dae`, `.amf`, `.x3d`, `.wrl`, `.fbx`, `.vox`, `.dxf`, `.svg`). |
| `setup` | No | Yes | Put the MCP server in the settings of an assistant: `claude-desktop`, `codex`, `cursor`, `vscode`, `antigravity`, `grok`, `gemini` or `opencode`. It shows the file and the new lines, and changes nothing until it reads `y`. The old file stays beside it as `<file>.before-alchemesh`. [Every setup](../how-to/connect-ai-agents.md#paste-one-of-these). |
| `convert` | Yes | No | Convert 3D/2D files and `.alchemesh` scripts across 21 formats with unit scaling, axis conversion, 2D↔3D extrude/section, voxelization, ASCII/binary encoding, pivot/smoothing, and multi-part preservation (use `alchemesh-cad convert` when input is `.step`/`.stp`). |
| `doctor` | Yes | No | Check the local installation. |
| `ledger` | Yes | No | Summarize an MCP session journal, including token estimates. |
| `spec` | Yes | Yes | Print the compiled `Alchemesh-Pipe` or `Alchemesh-DSL` specification, a progressive `--topic` spec, or the `--gbnf` grammar. |
| `mcp` | Separate binary (`alchemesh-mcp`) | Yes (`alchemesh mcp` / `alchemesh-mcp`) | Start the stdio JSON-RPC 2.0 MCP server. |
| `version` / `--version` / `-V` | Yes | Yes | Print the CLI version string (`alchemesh 0.4.10`). |
| `help` / `--help` / `-h` | Yes | Yes | Print usage summary. |

Run `alchemesh help <subcommand>` or `alchemesh <subcommand> --help` (also `-h`) for focused usage.
Use `--` before filenames that start with a dash. For example, `alchemesh eval -- --help` reads a file named `--help`.
Run `alchemesh spec` for the language reference.

If the CLI cannot read a file, check the path from the directory where you ran the command, including case and extension.
For an unknown command, run `alchemesh --help`.
For a misspelled operation, check the line number and any suggested correction against `alchemesh spec`.

## `eval` options

| Flag | Default | Native `alchemesh` | WASM `alchemesh` | Behavior |
| --- | --- | --- | --- | --- |
| `--dialect`, `-d <pipe\|compact>` | `pipe` | Yes | Yes | Select `Alchemesh-Pipe` (`pipe`) or `Alchemesh-DSL` (`compact`). |
| `--unit`, `-u <m\|cm\|mm\|um\|in\|ft>` | `m` | Yes | Yes | Set initial scene model unit before evaluating script. |
| `--chord-tol LEN` | Unset | Yes | No | Limit the radial error on circular features in model units. |
| `--no-fs` | Off | Yes | No | Disable filesystem imports. |
| `--allow-import-dir DIR`, `--fs-root DIR` | Unset | Yes | No | Restrict imports to the specified directory. |
| `--raw-box` | Off | Yes | Yes | Report a lone unmodified box during lint. |
| `--contact-tolerance LEN` | Profile | Yes | No | Set the near-gap threshold in model units. |
| `--report-disjoint` | Off | Yes | No | Include disjoint pairs in the contact graph. |
| `--strict` | Enabled | Yes | Yes | Enforce watertightness, zero non-manifold edges, finite vertices, and non-degenerate volume. |
| `--no-strict` | Disabled | Yes | Yes | Disable strict invariant rejection and exit code `3`. |
| `--critique` | Disabled | Yes | Yes | Append deterministic craftsmanship lint & assembly contact diagnostics. |
| `--profile <general\|mechanical\|print>` | `general` | Yes | Yes (`>=0.4.8`) | Select lint threshold profile (`general`, `mechanical`, or `print`) for `lint` and `eval --critique`. |
| `--json` | Disabled | Yes | Yes | Print full `Observation` JSON to stdout instead of compact text. |
| `--pivot <origin\|center\|base>` | `origin` | Yes | Yes | Default glTF node origin for every part (`.glb`/`.blend`): geometry is written relative to the pivot and the node is translated to it, so world placement is unchanged. `base` is the bottom centre engines expect. A script `pivot(...)` statement or `part \| pivot(...)` overrides it. Part pivots disable mesh deduplication. [Group origins](language-and-formats.md#group-origins-in-scene-glbs) are independent. |
| `--smooth <deg>` | `35` | Yes | Yes | Auto-smooth angle for parts that never call `smooth()` / `flat()` (`0` = flat). A script `smooth(...)` / `flat()` statement overrides it. |
| `--editor-link` | Disabled | Yes | Yes | Print `editor: <link>`, which opens a copy of the scene in the online editor. The link has the whole script, with the options of this command, so it works on any computer. `drop in the editor: <names>` follows when the scene uses files. A scene that cannot travel gets a stderr `NOTE:` with the reason. With `--json`, the field `editor` has `link` and `files`, or `why`. |
| `--scene` | Disabled | Yes | Yes | Export/render/draw ALL named parts together (`.glb`/`.blend` nodes, multi-object `.obj`/`.3mf`, multi-solid `.step`, combined `.stl`, and full-scene `.png`/`.svg`). Without `--scene`, only the last-modified part exports (a stderr `NOTE:` warns when `parts > 1`). |
| `--laid-flat` | Disabled | Yes | Yes | For a 3D printer: ALL named parts, each on its best side, beside the others on z = 0. The files, the pictures and the drawings of the command show them there. A stderr `NOTE:` names a part that is larger than a common bed. [What it does with each kind of part](../how-to/units-and-mesh-processing.md#lay-the-parts-flat-for-a-3d-printer). |
| `--out`, `-o <path>` | None | Yes | Yes | Export mesh (`.glb`, `.obj`, `.stl`, `.3mf`, `.step`, `.blend` via Blender bridge). After 0.4.10, a note names parts with faceted round faces in the `.step`. |
| `--render <path.png>` | None | Yes | Yes | Render PNG preview alongside `eval`. |
| `--view <view>` | `quad` | Yes | Yes | Camera view for `--render` / `render`: `quad`, `front`, `back`, `right`, `left`, `top`, `iso`. |
| `--size <px>` | `512` | Yes | Yes | Output PNG dimension in pixels (`quad` renders 4-view preview at `size`). |
| `--draw <path.svg>` | None | Yes | Yes | Draw a three-view blueprint. Native also accepts PDF and DXF. |
| `[file\|-]` | stdin | Yes | Yes | Script file path; reads stdin when omitted or `-`. |

## `render`, `draw`, and `spec` options

### `render`

The default `quad` shows front, right, top and isometric views. When a projected bounding box is more than 8 times as wide as it is tall or vice versa, that panel switches to an alternate isometric view (`ISO-B`, `ISO-L`, then `ISO-F` in panel order). To inspect a thin edge directly, request a single view such as `--view front`.

- Native: `alchemesh render [--dialect pipe|compact] [--unit m|cm|mm|um|in|ft] [--scene] [--view quad|front|back|right|left|top|iso] [--size 512] --out preview.png [file|-]`
- Native explicit camera: `alchemesh render --camera frame.json --out preview.png scene.alchemesh`.
  One file describes one frame, e.g.
  `{"eye":[3,-4,2],"target":[0,0,0],"up":[0,0,1],"width":800,"height":600,"ortho_height":4}`.
  Vectors use Alchemesh scene units and axes (Z up). Supply exactly one vertical projection
  parameter: `ortho_height` in scene units or `fov_y_degrees` between 0 and 180.
  Each image dimension accepts 1 through 2048 pixels. The near plane is 0.0001 times
  the eye-to-target distance. These frames can be stored in a list for a camera path.
- WASM: `alchemesh render [--dialect pipe|compact] [--unit m|cm|mm|um|in|ft] [--scene] [--view quad|front|back|right|left|top|iso] [--size 512] --out preview.png [file|-]`

With the native CLI, `alchemesh render --turntable 36 --out frames scene.alchemesh` writes 36 numbered PNGs to the `frames` directory.
The frame count can be 1 to 3,600.
The 0.4.10 help omits this option and lists only SVG for drawings.

### `draw`

- Native: `alchemesh draw [--dialect pipe|compact] [--unit m|cm|mm|um|in|ft] [--scene] [--callouts] [--fit SPEC] --out blueprint.svg|blueprint.pdf|blueprint.dxf [file|-]`
- WASM: `alchemesh draw [--dialect pipe|compact] [--unit m|cm|mm|um|in|ft] [--scene] --out blueprint.svg [file|-]`

The native CLI accepts `--callouts` and `--fit` with `draw` or `eval --draw`.
For SVG and PDF, `--callouts` writes the diameter and count of the holes.
A view with more than 8 different callouts has a number at each hole, and a table on a second sheet says what each number is.
The second sheet is a second page of the PDF, and in the SVG it is below the first one.

`--fit H7` writes a fit at the largest hole, and `--fit 20=H7` at the Ø20 holes.
The option can be repeated and turns `--callouts` on.
A fit that no hole takes is an error, and the message has the diameters of the part.

### `convert`

Convert 3D/2D assets and `.alchemesh` scripts across 21 formats:
- **Import (`alchemesh convert`):** `.glb`, `.gltf`, `.obj`, `.stl`, `.3mf`, `.ply`, `.off`, `.usda`, `.usdz`, `.dae`, `.amf`, `.x3d`, `.wrl`, `.fbx`, `.vox`, `.dxf` (2D extrude), `.svg` (2D extrude), `.alchemesh` (script), and `.blend` (via local Blender bridge). For `.step`/`.stp` inputs, use `alchemesh-cad convert`.
- **Export:** `.glb`, `.gltf`, `.obj`, `.stl` (binary or `--ascii`), `.3mf`, `.ply` (binary LE or `--ascii`), `.off`, `.usda`, `.usdz`, `.dae`, `.amf`, `.x3d`, `.wrl`, `.vox`, `.dxf` (3D `3DFACE` or 2D `--section`), `.step`/`.stp`, `.svg` (3-view blueprint or 2D `--section`), `.pdf` (3-view blueprint), `.png`, and `.blend`/`.fbx` (via local Blender bridge).

- Positional: `alchemesh convert [OPTIONS] <input> <output>`
- Multi-output single pass: `alchemesh convert [OPTIONS] <input> -o a.glb,b.usdz,c.step,preview.png`
- STEP CAD input: `alchemesh-cad convert [OPTIONS] <input.step> <output> | -o a.glb,b.3mf,cut.dxf`
- Options:
  - `--from <fmt>` / `--to <fmt>`: explicit format override (inferred from file extensions by default; accepts `alchemesh` for scripts).
  - `--dialect <pipe|compact>`: script dialect when converting `.alchemesh` inputs (default `pipe`).
  - `--from-unit <m|cm|mm|um|in|ft>` and `--to-unit` / `--unit` / `-u <m|cm|mm|um|in|ft>`: unit scaling and metadata tagging (defaults to file unit for `.glb`/`.gltf`, `.3mf`, `.usda`/`.usdz`, `.dae`, `.amf`, `.fbx`, and `.step`, and for a `.dxf` or `.svg` that declares it).
  - `--from-up <auto|y|z>` and `--to-up <auto|y|z>`: coordinate up-axis conversion (`auto` follows Y-up for glTF/GLB/USD/X3D/VRML/FBX/Blend and Z-up for CAD/mesh formats).
  - `--merge`: merge multi-part inputs into a single mesh (default preserves named parts and groups).
  - `--repair`: run topology-preserving mesh healing (`repair_mesh` — vertex welding, degenerate/duplicate cleanup, boundary T-junction splitting, non-manifold pruning, winding propagation & hole capping) on imported meshes before exporting.
  - `--ascii` / `--binary`: select ASCII or binary encoding for `.stl` and `.ply` outputs (default binary).
  - `--extrude <depth>`: extrusion height along Z when importing 2D `.dxf` or `.svg` profiles, in the unit of the file (default `1.0`, automatic hole nesting).
  - `--section <z>`: slice 3D mesh at elevation `z` and write 2D cross-section cut paths to `.dxf` (`LWPOLYLINE`) or `.svg`.
  - `--voxel-res <4..=128>`: longest-axis voxel resolution when exporting `.vox` (default `32`).
  - `--pivot <origin|center|base>` and `--smooth <deg>`: glTF/GLB/Blend/FBX node pivot and auto-smooth angle (`0` = flat).
  - `--size <px>` and `--view <quad|front|back|right|left|top|iso>`: preview options when writing `.png`.
  - `--json`: emit a machine-readable JSON conversion report to stdout.

### `spec`

- Both CLIs: `spec [--dialect pipe|compact] [--topic <deform|curves|uv|normals|remesh|scene|stdlib|person|limits>] [--gbnf]` (also accepts topic as a positional argument, e.g. `alchemesh spec stdlib`).
- Native only. Preview render mode on `eval`/`render`/`lint`/`draw`: `--mode shaded|section|wire|scale` (`section` = mid-plane cutaway with hatched cap; `wire` = clay + full mesh edge overlay; `scale` = orthographic ruler ticks + scale bar); pass `--aa` for opt-in 2x supersampled antialiasing on PNG previews.

### `ledger`

Start the server with `alchemesh-mcp --log session.jsonl`.
The journal starts with the first tool call.
Then run `alchemesh ledger session.jsonl`.
Pass `--json` for machine-readable output.
See `alchemesh ledger --help` for the optional inputs to the estimates.

### `doctor`

- Native only: `alchemesh doctor [--json]`: offline environment self-check reporting CLI version/platform, bundled `wasm/alchemesh.wasm` status, optional `node`/`npm` versions, and `ALCHEMESH_MCP_ROOT` validation (using the same root rules as `alchemesh-mcp`). Missing optional tools are informational; an invalid `ALCHEMESH_MCP_ROOT` reports an error and exits `1`.

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Evaluation and all requested exports/renders succeeded. |
| `1` | Script syntax/evaluation error, export error, or file I/O error. |
| `2` | Invalid CLI argument, missing required flag value, or unknown subcommand. |
| `3` | Strict manifold/invariant check failed (`--strict` auto-rollback or `obs.ok == false`, e.g. `WT!=ok`, `NM>0`, self-intersection). |

## Checking an edited GLB

The opt-in native Rust addon [`alchemesh-verify`](https://github.com/tupizz/alchemesh/blob/main/crates/alchemesh-verify/README.md) (`cargo build --release -p alchemesh-verify`, separate from the `alchemesh` npm package) opens a saved GLB and checks one requested node move against the original file.
It reports lost pivots, changed axes and new mesh sharing, which `inspect` and the `eval` diff do not show.
`load_scene` followed by an export currently loses mesh pivots, so expect that route to be rejected when the original parts have their own pivots.

To move one node without that loss, use the opt-in addon [`alchemesh-edit`](https://github.com/tupizz/alchemesh/blob/main/crates/alchemesh-edit/README.md) (`cargo build --release -p alchemesh-edit`).
It changes the translation of the node in a copy of the original GLB and saves the copy only if `alchemesh-verify` approves it.
`list` shows the objects of a file, `prepare`, `review`, `confirm` and `discard` split the edit into steps, and `alchemesh-edit --mcp` offers the same as one tool in an MCP server of its own.
With `--motion` it edits a [recorded character](https://github.com/tupizz/alchemesh/blob/main/crates/alchemesh-edit/README.md#edit-a-recorded-character): the hands and feet follow what you moved.
With `--rig` it [makes a character from a scene](https://github.com/tupizz/alchemesh/blob/main/crates/alchemesh-edit/README.md#make-a-character-from-a-scene): the groups are the bones, and a JSON file has the clips.
See [how to change one object in a GLB you already have](../how-to/edit-existing-glb.md).

## Lint codes

`alchemesh lint`, `eval --critique`, MCP `inspect({ lint: true })` and JS `session.lint()` report these codes.
Thresholds appear in the order `general` (default), `mechanical` and `print`. Select a profile with `--profile`.

Even a clean `alchemesh lint --profile print` report can miss an unsupported shelf.
Use the opt-in native Rust addon [`alchemesh-print`](https://github.com/tupizz/alchemesh/blob/main/contribute/alchemesh-print.md) (`cargo build --release -p alchemesh-print`, separate from the `alchemesh` npm package) — e.g. `alchemesh-print check part.alchemesh` — to check overhangs, bridges, cantilevers and bed adhesion.

| Code | Severity | Reported when |
| --- | --- | --- |
| `INVALID_SOLID` | warn | The part is open or non-manifold, has inconsistent winding or non-finite vertices, or has negligible volume. Lint skips the other per-part checks. |
| `FLOATING_SHELL` | warn | A part has more disconnected bodies than expected. Lint allows one body per placement, including copies in linear and radial patterns with `union=false`. It excludes sealed cavities and exempts parts made entirely of `text3d`. |
| `DEGENERATE_FACES` | warn | More than 0.5% of the part's faces are slivers (all profiles). |
| `THIN_WALL` | warn | The wall thickness estimate `2 * volume / area` is under 0.5% / 0.5% / 1% of the bounding box diagonal. |
| `EXTREME_ASPECT` | warn | The longest bounding box side divided by the shortest exceeds 45 / 25 / 20. For sheets (middle side at least 3 times the shortest), the limits are 200 / 100 / 80. |
| `RAW_BOX` | info | With `--raw-box`, the only object has 8 vertices and 6 faces. |
| `OVERLAPPING_SHELLS` | warn | Shells of one valid part, or of an instance prototype, pass through each other. |
| `SELF_INTERSECTION` | warn | Faces of one shell pass through each other. |
| `PART_INTERSECTION` | warn | Two parts interpenetrate (contact kind `INTERSECTING`). |
| `GRAZING_GAP` | warn | Two parts do not touch but are closer than 0.03% / 0.05% / 0.05% of the diagonal of their joint bbox, or than `--contact-tolerance LEN` when given (contact kind `NEAR_GAP`). |
| `CONTACT_CHECK_INCOMPLETE` | warn | More than 4,096 candidate pairs need contact checks. The warning on `scene` reports how many were checked and skipped. “At least” marks a lower bound when counting stops early. With `--report-disjoint`, every pair counts and the total is exact. |
| `ALCHEMESH_BOOLEAN_APPROXIMATE` | warn | A Boolean operation in the scene history used a shifted tool. The shift distance does not bound the error in the result. Reported on `scene`. |
| `SUBSURF_SEAM_WRINKLE` | warn | Uncreased `subsurf()` created a ring of new sharp convex ridges (`>15°`) along a concave seam (e.g. after `add()`). Pass `crease=true` or `crease=20` to keep boolean seams clean. Reported on `scene`. |
| `EMPTY_SCENE` | warn | The scene has no part or instance to check. `eval --critique` omits this warning because the observation already says `parts=0`. |

## Environment variables

| Variable | Surface | Default | Effect |
| --- | --- | --- | --- |
| `BLENDER_BIN` | Native `alchemesh`/`alchemesh-mcp` and Node `alchemesh`/`alchemesh-mcp` | `blender` on `PATH` (or macOS `/Applications/Blender.app/Contents/MacOS/Blender`) | Path to local Blender binary invoked when exporting `.blend`. |
| `ALCHEMESH_MCP_ROOT` | Every MCP server | The start folder in `alchemesh-mcp`, unrestricted in the others | Folders the server may read and write, separated like `PATH`. Set and empty stops the server with exit code 2. |
| `ALCHEMESH_MCP_LOG` | `alchemesh-mcp`, `alchemesh-print --mcp`, `alchemesh-cad --mcp` | No journal | Path of the JSONL session journal. |
| `ALCHEMESH_PERSON` | Programs that run scripts with `person(...)` | `person/person.bin` beside the program | The file with the body of a person. |
| `ALCHEMESH_LETTERS` | Programs that run scripts with `text3d(..., font="round")` or `font="plain"` | `letters` beside the program | The folder with `round.ttf` and `plain.ttf`. |
| `ALCHEMESH_BIN` | `sandbox/alchemesh.py` | Auto-discovered | Explicit path to static `alchemesh` binary in air-gapped Python sandboxes. |

## Native vs WASM parity matrix

| Capability | Native `alchemesh` | WASM `alchemesh` | Notes |
| --- | --- | --- | --- |
| `Alchemesh-Pipe` and `Alchemesh-DSL` evaluation | Yes | Yes | Identical `alchemesh-lang` and `alchemesh-core` code. |
| In-script `units("mm")` declaration | Yes | Yes | Portable across every runtime surface. |
| CLI `--unit` / `-u` flag | Yes | Yes | Sets initial unit before evaluating the script. |
| CLI `--view` single-angle PNG flag | Yes | Yes | Both CLIs support `quad`, `front`, `back`, `right`, `left`, `top`, `iso`. |
| `.glb`, `.step`, `.3mf`, `.stl`, `.obj`, `.png`, `.svg` | Yes | Yes | Identical exporters and software rasterizer. |
| `.blend` stock-Blender bridge export | Yes | Yes (Node CLI/MCP) | Uses local Blender (`BLENDER_BIN` or `blender` on `PATH`). |
| Built-in `mcp` subcommand | Separate binary (`alchemesh-mcp`) | Yes (`alchemesh mcp`) | Native builds separate `alchemesh` and `alchemesh-mcp` binaries. |
