# Contributing to Sculta

**Sculta accepts contributions through [GitHub Issues](https://github.com/wrong-nebula/sculta/issues) only.** Pull requests are disabled. Maintainers implement changes to keep the architecture consistent and maintain code quality.

## What to include in an issue

Search for an existing issue first. If you find a match, add your example or feedback there. Otherwise, [open a new issue](https://github.com/wrong-nebula/sculta/issues/new).

- **Bug reports** — Include your Sculta version, the smallest script or command that reproduces the problem, what you expected, and what happened. Include the exact error message if there is one.
- **Feature requests and design proposals** — Describe what you want to do, where the current workflow falls short, and an example of the result you want. For design discussions, link to any relevant [roadmap item](ROADMAP.md) or [blueprint](contribute/README.md).

*(If you're an AI agent, see [`AGENTS.md`](AGENTS.md) and [`skills/alchemesh/SKILL.md`](skills/alchemesh/SKILL.md).)*

## Build & Test

```bash
cargo test                # core unit, integration & fuzz-invariant tests
cargo build --release     # native CLI + MCP binaries
npm run build:wasm && npm test   # WASM bundle + npm smoke tests
```

Optional crates (excluded from `default-members`): `cargo build --release -p alchemesh-server`.

## Release checklist

Review changes on Mondays while development is active. Skip the release if there are no user-facing changes or the candidate fails verification.

1. Keep `main` on the next development version (for example, `0.4.8-dev`). For the release commit, set the stable version in the Cargo workspace, npm package and both lockfiles. Update the version examples in the documentation.
2. Run `npm run build:wasm && npm test` and commit the rebuilt `wasm/alchemesh.wasm`. The packed-package tests check the CLI, the version embedded in GLB exports and the examples in `SKILL.md`.
3. Wait for CI and test native packaging with the Linux and macOS/Windows workflows. Publish the GitHub release at the verified release commit on `main` with a matching tag such as `v0.4.8`. This triggers the npm and native release workflows. To retry npm publication manually, select the same tag.
4. Verify the public npm package using `npx -y alchemesh@latest --version`, run the documented examples against the registry tarball using `ALCHEMESH_TARBALL=/path/to/package.tgz node tests/npm_docs_examples.mjs` from the tag, and check the native downloads and SHA-256 files.
5. Immediately advance both manifests and lockfiles to the next `-dev` version. Rebuild the WASM file and commit it with the version changes. Keep the published examples on the stable version.

## Repo Layout

- `crates/alchemesh-core` — mesh kernel, booleans, ops, UVs, spatial queries, preview renderer, import/export
- `crates/alchemesh-lang` — `Alchemesh-Pipe` DSL, parser, evaluator, GBNF grammar
- `crates/alchemesh-cli` / `alchemesh-mcp` / `alchemesh-wasm` — CLI, stdio MCP server, and `alchemesh` WASM package
- `crates/alchemesh-server` — opt-in headless HTTP worker
- `contribute/` — blueprints and notes for upcoming features and addons

## Four Rules to Keep in Mind

1. **Keep core small:** Core `alchemesh` stays pure Rust with minimal deps and is guarded by `scripts/check_budgets.py` in CI (re-baselined ceilings: `<= 4.5 MB` native release binary, `<= 3.2 MB` `wasm/alchemesh.wasm` after `wasm-opt`, measured ~2.76 MB WASM on `0.4.8-dev`).
2. **Keep MCP compact:** Core `alchemesh-mcp` stays at exactly **4 tools** (`eval`, `inspect`, `tx`, `export`) under `4,200 B` compact JSON (baseline `3,767 B` / `1,241 o200k` tokens, guarded in CI by `scripts/check_budgets.py`); move niche operator docs to on-demand `inspect({ topic })` queries.
3. **Strict watertightness by default:** `--strict` must reject non-manifold, open-boundary, inverted-winding, `NaN`, or zero-volume results and roll back cleanly.
4. **Domain pipelines live in opt-in crates:** Big domain workflows (3D printing, UE5, etc.) go in their own workspace crate excluded from `default-members` (`0` bytes / `0` tokens added to core). Rigging, animation, map baking, and full PBR/EEVEE-class rendering are separate companion apps, not part of core Sculta.

## License

Sculta is licensed under [`GPL-3.0-or-later`](LICENSE).
