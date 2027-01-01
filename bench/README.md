# Alchemesh Benchmarks & Verification Suite

Independent geometric verification, LLM benchmark harnesses, and archived evaluation logs for Alchemesh.

## Requirements

- Python 3.10+ with `trimesh`, `scipy`, `numpy`, `tiktoken` (and `matplotlib` for chart generation).
- Compiled Alchemesh binaries (`cargo build --release`).
- Optional: local Blender executable for `bpy` comparison / `.blend` import checks. Set `BLENDER_BIN=/path/to/blender` if `blender` is not on `PATH`.
- Optional: `OPENROUTER_API_KEY` for running LLM evaluation matrices (`eval_baseline.py`, `eval_ablation.py`, `eval_matrix.py`).

## Key Scripts

| Script | Purpose |
|---|---|
| `verify.py` | Independent mesh verifier (`trimesh` + `scipy` Chamfer, Hausdorff-99, Generalized Winding Number IoU, watertight/non-manifold checks, 16-layer slicing, Blender import check). |
| `tasks.py` | Canonical 12-task exact-dimension benchmark definitions and Blender reference generators (`ref_meshes/*.glb`). |
| `gate_verify.py` | End-to-end automated verification gate across all 12 canonical geometries, MCP token budget, binary footprint, and fuzz suite. |
| `verify_tier1_parity.py` | Parity checks for deformers, curves, LSCM UV packing, QEM decimation, and Surface Nets remeshing against Blender. |
| `eval_baseline.py` / `eval_ablation.py` / `eval_matrix.py` | Multi-model LLM evaluation harnesses (`bpy` vs `Alchemesh-Pipe` / `Alchemesh-DSL`). |
| `csg_bench.py` | CSG wall-time benchmark over `bench/csg/*.alchemesh` (multi-hole plates, sequential milling cuts, boss unions, an agent-style bracket); median of `--reps` runs, every part checked for `WT=ok NM=0 B=0`, optional `--baseline <alchemesh binary>` comparison of time and per-part genus/volume. |
| `csg_parity.py` | Result parity of two `alchemesh` binaries over every script corpus in the repository (`bench/csg`, `tests/e2e/fixtures`, `examples`, the stress matrices): status, WT/NM/B, genus, volume and bbox per part, plus `.glb` determinism. |
| `speed_promises.py` | CPU time of the operations that promise to be fast (overlap check on thousands of shells, preview, lexing, cached scene reports, CNC access), with an optional `--baseline-dir`. The test suite has no time limits; measure here before and after a change to one of them. |
| `move_drawing.mjs` | Processor time of the engine to move a drawing of 156,816 triangles, with any two published npm versions. |
| `compare/compare.py` | The same four parts made by Alchemesh (native and WebAssembly), Manifold, OpenSCAD, CadQuery and Blender, from the start of the program to the STL. Every file is read back and has to be closed, with the volume the part has on paper. Tools that are not installed are left out. |

Run scripts directly from the repository root (e.g. `python3 bench/gate_verify.py`).

## One sentence, one scene

[`one-sentence/`](one-sentence/README.md) has the scripts that four AI models wrote from the same five sentences, with their scores and prices.

## CSG Booleans: Before / After

Localized booleans, the exact (constrained-triangulation) split step, the incremental self-intersection and manifold certificates, and Delaunay re-triangulation of rebuilt planar regions (see [`docs/explanation/architecture.md`](../docs/explanation/architecture.md#localized-booleans-on-a-growing-part)), measured with `python3 bench/csg_bench.py --baseline <main build> --reps 7` on an 8-core Apple Silicon host; median wall time of `alchemesh eval --strict`. Raw numbers: [`results/csg_bench_localized.json`](results/csg_bench_localized.json).

| workload | faces | volume | this branch (ms) | main (ms) | speed-up |
|---|---|---|---|---|---|
| bracket_agent | 3258 | 71038.1 | 134.6 | 200.3 | 1.5x |
| chain40_holes | 5578 | 91.006 | 90.1 | 328.7 | 3.6x |
| flange72_batch | 10152 | 60.783 | 139.9 | 417.6 | 3.0x |
| mill_slots_bores | 1688 | 103.503 | 16.6 | 88.5 | 5.3x |
| plate100_batch | 13386 | 46.488 | 184.8 | 1499.5 | 8.1x |
| plate20_batch | 2710 | 29.298 | 27.3 | 50.1 | 1.8x |
| seq24_bosses_union | 3140 | 35.057 | 27.7 | 190.0 | 6.9x |
| seq30_holes | 4192 | 29.326 | 47.8 | 548.1 | 11.5x |

**Total:** 3322.8 ms -> 668.9 ms (5.0x)

Every workload gives the same genus and volume as `main`, and `bench/csg_parity.py` matches `main` on all 172 scripts in the repository. The batch workloads (`plate20`, `flange72`, `bracket`) start from a few-face primitive, so most of their time is the subdivision and cleanup pipeline itself rather than re-processing an already large part.

## Archived Optimization Scripts & Results

- The [Sculta](../NOTICE) studies predate the fork.
  `results/` stores the raw JSON/JSONL trial logs referenced by [`docs/EXTENDED_BENCHMARK_REPORT.md`](../docs/EXTENDED_BENCHMARK_REPORT.md) and the archived reports in `docs/`.
- `colab_autoresearch.py`, `colab_autoresearch_w2.py`, `colab_autoresearch_w3.py`, and [`notebooks/alchemesh_autoresearch_colab.ipynb`](../notebooks/alchemesh_autoresearch_colab.ipynb) are **historical optimization scripts** written against earlier intermediate commits (their embedded source patches have already been integrated into `crates/alchemesh-core` and are not intended to be re-applied on `main`).
