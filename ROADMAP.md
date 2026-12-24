# Alchemesh Roadmap

A quick look at what works today, what's up next, and where to jump in. See [`CONTRIBUTING.md`](CONTRIBUTING.md) to get started.

## Works Today (`v0.4.7`)

- **Watertight pure-Rust mesh kernel:** booleans (with multi-hole batching), bevels, shell, crease-aware Catmull-Clark `subsurf`, voxel `remesh`, QEM `decimate`, `pipe`, `loft`, `sweep`, `thread`, `text3d`, and linear/radial patterns.
- **`Alchemesh-Pipe` & strict safety:** semantic selectors, relational placement (`on`, `align`), `clearance()` / `section()` queries, transactional rollback, strict-by-default manifold checks, and GBNF grammar.
- **Zero-GPU visuals & I/O:** ~4 ms 4-view studio PNG renderer, vector SVG blueprints, `.glb`/`.obj`/`.stl` import, and `.glb`/`.step`/`.3mf`/`.stl`/`.obj`/`.svg`/`.blend` export.
- **3D Printing Addon (`alchemesh-print` Tier 1):** Opt-in workspace crate (`crates/alchemesh-print`, excluded from `default-members` — `0 bytes` core impact) with 18 printer profiles, 9 materials, 6 heat-set insert specs, 9 pure-Rust DFM checks, 4-view DFM heatmap PNGs, auto-orientation, Deflate AMS/MMU `.3mf` + mm `.step` export, opt-in `--mcp` server, offline research RAG KB (`research/`), and a 222-test E2E suite (`tests/e2e/`).
- **Distribution:** native CLI/MCP, WASM npm package (`alchemesh`), and opt-in `alchemesh-server`.

## Up Next

| Track | Focus | Notes / Blueprint | Milestone |
|---|---|---|---|
| **Core & Craftsmanship** | Curved-tool fuzzing, bevel clamping, `--critique` lint, `assert` spatial contracts, `def` macros, cutaway/wire previews | [`contribute/craftsmanship.md`](contribute/craftsmanship.md) | [Milestone #1](https://github.com/wrong-nebula/sculta/milestone/1) |
| **3D Printing (`alchemesh-print` Tier 2/3)** | Tier 1 shipped (`crates/alchemesh-print`); next: SLA suction-cup/hollowing, 2D plate nesting, auto-split dovetails, PIP hinges/joints, `@alchemesh/print` WASM, optional slicer CLI & LAN dispatch | [`contribute/alchemesh-print.md`](contribute/alchemesh-print.md) | [Milestone #2](https://github.com/wrong-nebula/sculta/milestone/2) |
| **Unreal Engine (`alchemesh-ue`)** | Opt-in crate: `UCX_`/`UBX_` collision hulls, lightmap UV2, auto-LODs, pure-Rust `.usda` (OpenUSD) | [`contribute/alchemesh-ue.md`](contribute/alchemesh-ue.md) | [Milestone #3](https://github.com/wrong-nebula/sculta/milestone/3) |

*Cross-Engine Retopology:* Curvature-aligned & loop-simple quad retopology lives in [`Hullyeah`](https://github.com/wrong-nebula/hullyeah) (`quadrify(retopo=true, all_quads=true)`), fed by Alchemesh's `.glb` analytic-surface & quad-pair `extras` handshake — see [`contribute/retopo.md`](contribute/retopo.md).

## Restructuring

Alchemesh is being moved, in small pull requests, to the shape described in [Engineering principles](docs/explanation/engineering-principles.md).
Each step leaves the program working.

1. **A trustworthy CI.** Fix the tests that went stale, and test every crate.
2. **One table of file formats.** Adding a format becomes one new file and one line. Output stays byte for byte the same. The core has the table, and the command line, MCP, HTTP and npm interfaces come next.
3. **One table of language operations.** Names, arguments, suggestions, topics and the [reference page](docs/reference/operations.md) come from it, and a test compares the GBNF grammar with it. The functions still live in two large matches, which come next.
4. **One path for every interface.** CLI, MCP, HTTP and WebAssembly call the same evaluate and export code.
5. **Smaller modules inside the core.** File input and output leave the scene module.

## Separate Companion Apps (Out of Core Scope)

To keep Alchemesh's modeling kernel fast and tiny, these are planned as separate companion apps/addons that consume Alchemesh's `.glb` output rather than living in core:

- **Headless PBR / EEVEE-style renderer** (a dedicated headless rendering app inspired by Blender's renderer and EEVEE).
- **Character rigging, skinning, shape keys, animation retargeting, and map baking.**
