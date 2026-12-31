# Architecture

Alchemesh is organized as a single pure-Rust geometry and language core surrounded by four thin runtime surfaces: a native CLI, a stdio MCP server, a universal WebAssembly npm package (`alchemesh` for Node, Cloudflare Workers, Edge, and browsers), and an opt-in HTTP microservice (`alchemesh-server`). Every surface delegates parsing, execution, invariant verification, rendering, and export to the same underlying crates so a modeling script produces identical geometry regardless of where it runs.

## Two tiers of crates

The Cargo workspace splits its crates into two explicit tiers to protect compile times, binary size, and zero-dependency portability.
The diagram shows the core and the crates that ship it in another form; the domain crates are in the table below it.

```mermaid
flowchart LR
  subgraph OptIn["Opt-In Workspace Crates (excluded from default-members)"]
    W["alchemesh-wasm (wasm32 + wasm-opt)"]
    RW["alchemesh-rig-wasm (wasm32 + wasm-opt)"]
    PW["alchemesh-person-wasm (wasm32 + wasm-opt)"]
    SRV["alchemesh-server (HTTP/1.1)"]
    IMG["FROM scratch (static musl)"]
    SRV --> IMG
  end
  subgraph Core["default-members (Core)"]
    CLI["alchemesh-cli (alchemesh)"]
    MCP["alchemesh-mcp (stdio MCP)"]
    APP["alchemesh-app (requests, exports, transactions, inspection)"]
    LANG["alchemesh-lang (Pipe / DSL / GBNF)"]
    CORE["alchemesh-core (scene, files, drawings)"]
    MODEL["alchemesh-modeling (shapes, bevels, sketches, repair)"]
    SURF["alchemesh-surface (subdivision, remeshing, UV)"]
    RAST["alchemesh-raster (pixels, PNG)"]
    RIG["alchemesh-rig (joints, poses)"]
    PERSON["alchemesh-person (a body, its face and its bends)"]
    GEO["alchemesh-geometry (f64 PolyMesh, booleans, invariants)"]
    CLI --> LANG
    CLI --> APP
    MCP --> LANG
    MCP --> APP
    LANG --> CORE
    APP --> LANG
    APP --> CORE
    APP --> PERSON
    CORE --> MODEL
    CORE --> RAST
    CORE --> RIG
    MODEL --> SURF
    SURF --> GEO
    RAST --> GEO
    RIG --> GEO
    PERSON --> RIG
    PERSON --> RAST
  end
  RW -. "wasm-release" .-> RIG
  PW -. "person-release" .-> PERSON
  W -. "wasm-release" .-> LANG
  W -. "wasm-release" .-> APP
  SRV -. "static-release" .-> LANG
  SRV -. "static-release" .-> APP
```

### Default core (`default-members`)

- **`alchemesh-geometry`**: The double-precision (`f64`) geometry kernel. It owns `PolyMesh` storage, semantic face/edge selectors, BVH-localized tolerance-guided CSG booleans with coplanar tie-breaking and perturbation retry, distance queries, `MeshInvariants` and the `Unit` model.
- **`alchemesh-surface`**: Algorithms that go through a whole surface many times: subdivision, simplification, remeshing, smooth blends and texture coordinates.
- **`alchemesh-modeling`**: Primitive shapes, sketches, curves, text, extrusions, bevels, shells, deformations, feature detection and repair.
- **`alchemesh-raster`**: Draws triangles, lines and labels into an image and writes it as PNG. It finds the nearest triangle of each pixel first, and then gives the pixel its colour once, from the material, its PNG or JPEG image and the studio light. It also packs and unpacks the DEFLATE data of images, 3MF files and links to the editor. It knows no mesh, camera or scene.
- **`alchemesh-rig`**: The joints of a scene and where they take its parts. It has the one solver, which the engine uses for a file and a page uses for a drag, and it never sees a triangle.
- **`alchemesh-person`**: A person to put in a scene. It reads `assets/person/person.bin`, gives the body a height, proportions, a face and a mix of expressions, and bends it with 64 joints. It knows no scene, language or file format. `person(...)` of the language only names a person: the host makes the mesh, with `alchemesh-app` in the programs and with `alchemesh-person-wasm` in a page.
- **`alchemesh-core`**: The `Scene` transaction manager, all native exporters and importers, and the previews and SVG drawings. It also gives the geometry, surface, modeling, raster and rig crates their public names, so a crate that uses the engine names only this one for them.
- **`alchemesh-lang`**: The language front end. It implements the `Alchemesh-Pipe` pipeline dialect, the line-oriented `Alchemesh-DSL` compact dialect, the embedded GBNF grammar (`grammar/alchemesh_pipe.gbnf`), and the compiled core and on-demand topic specifications.
- **`alchemesh-app`**: What the interfaces do between a request and its answer. It draws and exports a part or the whole scene, names the parts an export leaves out, and runs `tx` and `inspect`. It also reads the options of a JSON request, for HTTP and MCP, and has the list of MCP tools, for the native and the npm server. Flags, status codes and the words of each answer stay in the interfaces, and `tests/interfaces.mjs` sends the same requests through all of them.
- **`alchemesh-cli`**: The native command-line binary (`alchemesh`). It wires terminal flags and exit codes onto `alchemesh-lang` and `alchemesh-core` (including the `.blend` Blender bridge in `alchemesh-core::export`).
- **`alchemesh-mcp`**: The native stdio JSON-RPC 2.0 MCP server (`alchemesh-mcp`). It exposes exactly four tools (`eval`, `inspect`, `tx`, `export`) within the [MCP budget](https://github.com/tupizz/alchemesh/blob/main/CONTRIBUTING.md#budgets).

### Opt-in domain crates (excluded from `default-members`)

| Crate | What it does | Builds on |
| --- | --- | --- |
| `alchemesh-cad` | STEP and NURBS import, machining checks, tolerances | `alchemesh-lang`, `alchemesh-core` |
| `alchemesh-print` | 3D printing checks, orientation, slicer-ready files | `alchemesh-lang`, `alchemesh-core` |
| `alchemesh-sheet` | Sheet metal bends and flat patterns | `alchemesh-core` |
| `alchemesh-fem` | Static stress and deflection | `alchemesh-core` |
| `alchemesh-edit` | Moves one node of an existing GLB, gives a still scene clips, or edits a recorded character | `alchemesh-core`, `alchemesh-verify`, `alchemesh-character` |
| `alchemesh-character` | Gives a still scene clips, edits a recorded GLB character, keeps its hands and feet on what they hold, and saves it again | `alchemesh-geometry`, `alchemesh-rig` |
| `alchemesh-verify` | Checks a saved GLB against the file it came from | nothing here, on purpose |

Each one is a program of its own, except `alchemesh-character`, which is the library that `alchemesh-edit` uses.
To build one, name it: `cargo build --release -p alchemesh-print`.
It goes to `target/release`, and its `--help` lists the commands.

The rules behind these boundaries are in [Engineering principles](engineering-principles.md).

### Speed where it is spent

`[profile.release]` compiles for size (`opt-level = "z"`), and three crates override it in `Cargo.toml`.
A boolean or a preview spends its time in loops over triangles and pixels, so `alchemesh-geometry` (`opt-level = 2`) and `alchemesh-raster` (`opt-level = 3`) are compiled for speed.
`alchemesh-surface` stops halfway (`"s"`), which keeps most of the speed.
Code that runs once per statement or per file, like the parser and the file formats, stays small.
A loop that shows up in a profile belongs in one of the three.

`[profile.wasm-release]` goes further, because a visitor downloads the module: `alchemesh-geometry` stops at `"s"`, `alchemesh-raster` at `2`, and `alchemesh-surface` is at `"z"` with the rest.
A browser compiles a WebAssembly function twice, quickly at first and well once it proves busy, and it changes to the good version when the function is called again, never in the middle of a loop.
So a loop that runs for long calls a function for each turn, marked `#[inline(never)]`, and `wasm-opt` gets `--one-caller-inline-max-function-size=1` so that it does not paste that function back.
A panic in the module has nowhere to write, so the caller only gets `RuntimeError: unreachable`.
Before `wasm-opt`, `scripts/quiet_panics.mjs` makes the functions that start a panic stop at once and clears the file, line and column of each place that can panic, which takes 180 KB off the module.
The modules of people and of the rig go through it too.
The build stops when it does not know a panic of the standard library or misses one, as can happen with a new version of Rust.

`[profile.cli]` is the same with `panic = "abort"`, for the `alchemesh` program alone: it does one job and ends, so it does not unwind the stack.
The compiler writes the tables for unwinding all the same, so on Linux `crates/alchemesh-cli/build.rs` asks the linker to leave them out.
After a panic, `RUST_BACKTRACE=full` then gives one address at most instead of the whole list, which has no names in a program without symbols.
A linker that does not take the request, such as mold, keeps the tables and the program works the same, 6% larger.
CI measures this program and the release workflows package it.
The MCP and HTTP servers keep unwinding, because they answer after a panic.

### Opt-in surfaces (excluded from `default-members`)

- **`alchemesh-wasm`**: Compiles `alchemesh-lang` and `alchemesh-core` to `wasm32-unknown-unknown` using `[profile.wasm-release]` (`opt-level = "z"` except for the geometry kernel and the rasterizer, full LTO, single codegen unit, panics without messages, then `wasm-opt`, without which the build fails). The zero-dependency npm package `alchemesh` wraps this module across three conditional entry points: `lib/workerd.mjs` (zero-boilerplate Cloudflare Workers), `lib/edge.mjs` (pure Web-standard Edge/browser loader with automatic trap-recovery cache eviction), and `lib/index.mjs` (Node.js/Bun/Deno with lazy local file loading).
- **`alchemesh-server`**: A zero-dependency, multi-threaded HTTP/1.1 worker microservice built with `[profile.static-release]` (`lto = true`, `codegen-units = 1`, `strip = "symbols"`, `panic = "unwind"` preserved for per-request `catch_unwind`). While `Scene::new()` defaults to `allow_fs_import = true` and `max_statements = 4,096` for local CLI use, `alchemesh-server` hardens every request with `allow_fs_import = false`, `max_statements = 1,024`, a `16 MiB` request cap, a bounded worker queue (`workers * 8`), and 15-second socket timeouts.

## Inside the transactional kernel

Every script evaluation flows through the same deterministic lifecycle inside `alchemesh-lang` and `alchemesh-core`:

```mermaid
flowchart LR
  P["Pipe / DSL Script"] --> PARSE["alchemesh-lang: read every line"]
  PARSE --> SNAP["Scene: Push O(1) Arc CoW Snapshot"]
  SNAP --> EXEC["PolyMesh Ops & BVH CSG"]
  EXEC --> GATE{"MeshInvariants Gate (WT=ok, NM=0)"}
  GATE -- "strict fail / error" --> RB["Auto-Rollback (Restore Arc + Unit)"]
  RB --> SNAP
  GATE -- "pass" --> OBS["~100-tok Spatial Diff"]
  GATE -- "export" --> EXP["Unit-Aware GLB / STEP / 3MF / PNG / SVG"]
```

1. **Reading**: `alchemesh-lang` reads a whole `Alchemesh-Pipe` script into a syntax tree (`syntax/`), and stops at the first mistake of writing. The tree knows no scene, names or values, and each of its nodes knows where it starts and ends in the text. The evaluator (`evaluate.rs`) then walks the tree and calculates, with the operations, which have a file each in `ops/` or are still in `pipeline.rs`. `Alchemesh-DSL` is still parsed one line at a time, as it runs. Because the GBNF grammar is compiled directly into the crate, local LLM samplers and the parser stay aligned. In an editor the same script runs again after each change: `live::Session` keeps the value of each statement with everything that it read, and only calculates the statements that read something else. The answer is always the one of a new scene.
2. **Copy-on-write snapshotting**: Before executing statements, `Scene` pushes a lightweight `SceneSnapshot` onto its undo stack. Because every named part is held in a `BTreeMap<String, Arc<PolyMesh>>`, snapshotting shares immutable mesh buffers in `O(1)` time without copying vertex or face arrays. The snapshot also records `op_counter`, `last_modified`, and the active `Unit`.
3. **Polyhedral execution**: Operations create a new `PolyMesh` for the mutated part and replace only its `Arc<PolyMesh>` entry in the map while unmodified parts stay shared across snapshots, applying double-precision geometric transformations or BVH-localized booleans and propagating semantic face tags (`top`, `bottom`, `hole`, `bevel`, `side`).
4. **Post-evaluation invariant gate**: `MeshInvariants::compute` performs a single-pass half-edge grouping (a counting sort by vertex) and Union-Find component analysis to verify watertightness, non-manifold edge count, boundary edges, winding consistency, finite vertices, degenerate face count, signed volume, surface area, and compactness.
5. **Commit or automatic rollback**: If an operator errors or strict mode rejects any invariant, `Scene` pops the pre-evaluation snapshot and restores both geometry and unit state cleanly. Otherwise, it computes a concise delta against the previous state and returns the `~100`-token observation text alongside structured invariants.

## Localized booleans on a growing part

Agent-written parts are mostly long chains of small edits to one large mesh: 20–100 drilled holes, milled slots and pockets, bosses unioned onto a plate. Re-processing the whole part on every edit made each cut cost `O(part)`, so a chain of `n` cuts cost `O(n²)`. Two changes make the cost of a boolean scale with the edit rather than with the part:

- **Localized CSG** (`LocalPatch` in `boolean.rs` of `alchemesh-geometry`): the faces of `A` whose triangles meet a padded window around each connected component of the tool (an exact triangle/box SAT test), plus their edge neighbours, form the *patch*; everything else is kept verbatim. Only the patch runs through subdivision, classification and cleanup, with the patch boundary frozen so no cleanup pass may move or split it. The tool is classified against the patch and the kept faces in its ray corridor, and the run falls back if a ray would leave that corridor. The rebuilt patch is spliced back only after its seam is proven closed edge by edge and every seam vertex fan is a single disk. If cleanup next to that seam needed to move a frozen vertex, the boolean retries with the whole vertex one-ring of the touched faces, so no seam vertex is a corner of a split face. Otherwise it falls back to the whole-mesh path (exact, then the existing perturbation retries), so results are never less robust than before. Unchanged patch vertices are mapped back to their original vertices bit for bit.
- **Compact rebuilt faces**: a localized rebuild ends with Delaunay edge flips between coplanar triangles of one planar region (positions never move, so geometry and volume are exact). Fan triangulation otherwise leaves long slivers whose bounding boxes span the part, and every later cut, BVH query and certificate pays for them. Whole-mesh booleans keep their established triangulation.
- **Exact split step** (`split_tri_arrangement`, `cdt.rs`): each cut triangle is split by a constrained Delaunay triangulation of its exact intersection segments, and each region it bounds is classified once (including coplanar tie-break classification against overlapping coplanar faces of the other operand). Plane splitting instead carried every cut across the whole triangle to its edges, which left T-junctions in the neighbours, and repairing those dominated sequential cuts. Edge-crossing points are computed from the edge's lexicographically smaller endpoint, so neighbours and the tool get bit-identical points. Long edges near the tool are split into equal pieces by a rule that depends only on the edge, so the mesh stays graded to the tool size without new T-junctions. Anything the split cannot prove correct (planes meeting at a grazing angle, sub-weld intersection segments, dangling or crossing segments, failed constraint recovery, non-uniform coplanar coverage with no boundary cuts) falls back to the plane splitter for that triangle. If the mix of the two methods ever leaves a whole-mesh result open, the boolean reruns with the plane splitter alone before any perturbation retry, and it does the same when the incremental self-intersection check finds faces of the result passing through each other. On perturbation retries of a union, a tool nudge that detaches touching operands into an extra connected component is held only as a last-resort fallback so nudges that keep the operands merged are tried first.
- **Incremental self-intersection certificate** (`certify_from_operand`): strict mode proves every result free of self-intersections. A result now carries a certificate keyed to a fingerprint of its exact geometry. A boolean of a certified operand only tests pairs that involve its new faces, with the same predicate as the full check, and any change to the mesh invalidates the certificate.
- **Proofs that stay with a solid** (`room.rs`, `proofs.rs`): the two strict checks measure in the box of the shape, and a turn changes that box, so a very thin gap can pass at one angle and fail at another. A proof therefore comes with the list of the faces that are close to each other. After a move, a turn or an equal `scale`, strict mode asks only about those faces again. Paint, `smooth()` and `flat()` change no corner and no face, so the proof is found again by the fingerprint of the geometry. Any other step makes a new shape, which needs its own proof. Without strict, as the page runs, only the parts are checked, for the warnings: a part that passed is remembered with the shape that it was placed from, and a part with a defect is checked from zero at each place.
- **Manifold certificate**: a localized splice proves its seam edges and the vertex fans it touches. Given a closed-manifold operand, the result is a closed manifold too, and it carries a second fingerprint-keyed certificate saying so. Whole-mesh results get it from the edge and fan checks that accept them. Recomputing invariants for a certified part skips the whole-mesh edge sort and vertex-fan pass; every other number is computed the same way.
- **No per-statement copies**: script values hold meshes behind a shared pointer, so `p = p | cut(...)` reads the part without copying it and stores the result without a second copy.

`bench/csg_bench.py` times eight multi-hole and sequential-cut workloads in `bench/csg/` against a baseline binary. `bench/csg_parity.py` checks that every script corpus in the repository gives the same topology, volume and bounding box as the baseline, and that `.glb` exports are deterministic. Results are in `bench/results/csg_bench_localized.json`.

## Progressive disclosure in the MCP agent loop

The MCP surface decouples everyday modeling from specialized geometry domains so coding agents do not pay prompt-token overhead for operators they rarely use:

```mermaid
flowchart LR
  AGENT["Coding Agent"] --> EVAL["eval(code, strict=true)"]
  AGENT --> INSP["inspect(topic?)"]
  AGENT --> TX["tx(checkpoint | rollback | undo | reset)"]
  INSP -. "0-tok preload" .-> TOPICS["Topic Specs (deform, curves, uv, remesh, scene)"]
  EVAL --> STATE["In-Memory Scene (Arc CoW)"]
  INSP --> STATE
  TX --> STATE
  STATE --> EXP["export(path, scene?) -> GLB / STEP / 3MF / BLEND / PNG / SVG"]
```

- The base tool catalog (`eval`, `inspect`, `tx`, `export`) carries only the compact `Alchemesh-Pipe` core grammar inside `eval`'s description.
- Specialized domain capabilities (deformers and solidify, Bezier/NURBS curves, LSCM UV unwrapping and QEM decimation, Surface Nets remeshing and bisect, and multi-object glTF/Blender scene graphs) remain compiled inside `alchemesh-lang` at zero base-prompt cost and are fetched on demand through `inspect(topic)`.
- Explicit checkpoints (`tx` with `checkpoint`, `rollback`, `undo`, `reset`) complement per-evaluation auto-rollback, letting an agent branch a design safely before exporting meshes or 4-view visual renders.

## Unit-agnostic core with unit-aware boundaries

Internally, `alchemesh-core` treats all coordinates as unitless `f64` model units in a right-handed Z-up frame. `Scene.unit` defaults to meters and travels alongside the geometry inside snapshots. Conversion happens strictly at export boundaries: `.3mf` and `.step` declare the active unit in file metadata, `.glb` scales vertices by `meters_per_unit()` and converts Z-up to glTF Y-up, and unitless formats (`.stl`, `.obj`) emit raw model coordinates.
