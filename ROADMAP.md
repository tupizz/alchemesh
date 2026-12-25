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
3. **One table of language operations.** Names, arguments, suggestions, topics and the [reference page](docs/reference/operations.md) come from it, and a test compares the GBNF grammar with it. A [new operation](docs/how-to/add-an-operation.md) is one file and one line. Five operations have moved to their files, and the others leave the two large matches of `pipeline.rs` next.
4. **One path for every interface.** CLI, MCP, HTTP and WebAssembly call the same evaluate and export code.
5. **Smaller modules inside the core.** File input and output leave the scene module.
6. **One table of material words.** Colour, roughness, coat and the others become rows that the language, the files and the page read. It comes right after the table of operations.

## Where This Is Going

Alchemesh is growing until a script can make what people make today with Blender and three.js.
The order is by waves, and each wave gives a person something new to do:

1. What you write is what you see: a file for each operation, material words, lights and cameras of the script on the page, and projects that stay in the browser.
2. Point at anything and change it: names for faces that survive a change, one selection for faces, edges and corners, and the steps of a part.
3. Real surfaces and rich scenes: patterns such as wood and brick, images in real size, thousands of copies, and labels on curved surfaces.
4. Shapes without corners, and a library of pieces.
5. Things that rest, hang and open: physics for what falls and folds, and joints with limits.
6. Things that move: animation by a formula or by keys, in the GLB and on the page.
7. The final picture, with traced light.
8. People and brushes: bodies, skin on bones, hair, sculpting and painting.
9. Open to others: pieces and operations from other people, and a viewer for other sites.

### What goes in the engine, and what gets a crate of its own

- **In the engine:** animation, joints, physics for things at rest, and baking a pattern into an image. A script needs all of them, and the result goes in the same GLB.
- **In crates of their own:** skinning and bones, and path tracing without a window. They are large, and most scripts do not use them, so they stay out of the [budgets](CONTRIBUTING.md#budgets) of the main program.
