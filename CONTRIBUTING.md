# Contributing to Alchemesh

Alchemesh wants to be a Blender on steroids, built in Rust, and friendly to developers from day 0.
Pull requests are welcome, and so are issues with a clear example.

## Your first change

You need Git, [rustup](https://rustup.rs) and a C linker, which Rust uses.
rustup installs the Rust version in `rust-toolchain.toml`, which is also the one that CI uses.
A clean Linux may not have the linker: on Debian and Ubuntu, run `sudo apt-get install build-essential`.

```bash
git clone https://github.com/tupizz/alchemesh.git
cd alchemesh
cargo test -p alchemesh-core --test feature_extraction   # your first passing tests
cargo run -p alchemesh-cli -- eval --render part.png - <<'SCRIPT'
part = box(4, 2, 0.4) | cut(cyl(0.5, 1))
SCRIPT
```

Open `part.png` to see the part in four views.

Then read these short guides:

- [Engineering principles](docs/explanation/engineering-principles.md): how we decide what goes in, and where.
- [How to write tests](docs/how-to/write-tests.md): what a test here has to prove.
- [How to add an operation](docs/how-to/add-an-operation.md): one file and one line give the language a new word.
- [How to review a change](docs/how-to/review-a-change.md): the questions we ask of every diff, ours included.

The [architecture](docs/explanation/architecture.md) page describes the crates, and the [roadmap](ROADMAP.md) lists what comes next.
If you are using an AI agent to write code, point it at [`AGENTS.md`](AGENTS.md).

## Issues

Search first, and add your example to an existing issue if there is one.

- **Bug:** the version, the smallest script or command that shows it, what you expected, and the exact output.
- **Feature:** what you want to make, where it falls short today, and an example of the result.

Open an issue before you write a large feature, a new operation or a new crate, so that we agree on the shape first.
A contained fix can go straight to a pull request.
Report security problems privately, as [`SECURITY.md`](SECURITY.md) explains.

## Pull requests

1. Branch from `main`. Keep one subject per pull request, and leave the program working.
2. Write the failing test first, then the change.
3. Use [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/), one logical change per commit: `fix(core): keep the declared unit when loading USD`.
4. Run the commands in [`.github/workflows/ci.yml`](.github/workflows/ci.yml) once before you push. `cargo test` alone covers only the crates in `default-members` in [Cargo.toml](Cargo.toml).
   Two jobs need more than Rust and Node.js 18: the WebAssembly one uses [Binaryen](https://github.com/WebAssembly/binaryen), and the STEP one uses [uv](https://docs.astral.sh/uv/).
   `npm run build:wasm` rewrites `wasm/alchemesh.wasm`, `npm run build:rig` rewrites `wasm/alchemesh-rig.wasm`, and `npm run build:person` rewrites `wasm/alchemesh-person.wasm`. Commit it only if you changed a crate that it contains.
   When the module stops with `RuntimeError: unreachable`, build it with `ALCHEMESH_WASM_DEBUG=1 npm run build:wasm`: with `node --stack-trace-limit=50`, the `stack` of that error then names the Rust functions. That module is for your computer, so do not commit it. The text of the panic comes from the native program, `cargo run -p alchemesh-cli -- eval <script>`.
5. Answer the questions in [How to review a change](docs/how-to/review-a-change.md) that match your diff.
6. Fill in the template. It asks for proof that the change works in the running program and for the test failing before and passing after.

## Budgets

CI enforces these through `scripts/check_budgets.py`, which is where the numbers live.
The static Linux programs have their numbers in `.github/workflows/server-release.yml`, which checks them when it builds a release.

| Budget | Ceiling |
| --- | --- |
| Native `alchemesh` binary, built with `--profile cli` | 4,500,000 bytes |
| Static Linux release builds of `alchemesh`, `alchemesh-mcp` and `alchemesh-server`, per executable before compression | 5,600,000 bytes on x86_64, 4,500,000 on arm64 |
| WebAssembly module after `wasm-opt` | 3,200,000 bytes |
| WebAssembly module for joints, which a page loads at the first drag | 120,000 bytes |
| WebAssembly module for people, which a page loads with its first person | 141,000 bytes |
| Body of a person, which a page loads with its first person | 600,000 bytes |
| Compact JSON of the `tools` array for the native and npm MCP servers | 4,200 bytes, for exactly four tools: `eval`, `inspect`, `tx`, `export` |
| Compact JSON of the `tools` array for `alchemesh-print --mcp` | 1,900 bytes, for exactly four tools |

Two more promises have no number:

- **Closed solids by default.** Strict mode rejects open, inverted, non-manifold, `NaN` or zero-volume results and restores the previous scene.
- **Large domains stay optional.** 3D printing, sheet metal or a game engine pipeline goes in its own crate, outside `default-members`. Details of niche operations go in `inspect({ topic })`, not in the tool descriptions.

## Release checklist

Review changes on Mondays while development is active. Skip the release if there are no user-facing changes or the candidate fails verification.

1. Keep `main` on the next development version (for example, `0.4.12-dev`). For the release commit, set the stable version in the Cargo workspace, npm package and both lockfiles. Update the version examples in the documentation.
2. Run `npm run build:wasm && npm run build:person && npm test` and commit the rebuilt `wasm/alchemesh.wasm` and `wasm/alchemesh-person.wasm`. The packed-package tests check the CLI, the version embedded in GLB exports and the examples in `SKILL.md`.
3. Wait for CI, then follow [How to publish a release](docs/how-to/publish-a-release.md): tag the verified commit on `main`, build, publish on npm, sign the Mac programs, check the draft and publish it.
4. Verify the public npm package using `npx -y alchemesh@latest --version`, run the documented examples against the registry tarball using `ALCHEMESH_TARBALL=/path/to/package.tgz node tests/npm_docs_examples.mjs` from the tag, and check the native downloads and SHA-256 files.
5. Immediately advance both manifests and lockfiles to the next `-dev` version. Rebuild the WASM file and commit it with the version changes. Keep the published examples on the stable version. Put the version that npm now has in both places of `.claude-plugin/marketplace.json`: the plugin of Claude Code installs that package, and people with the plugin get an update only when this number changes.

## License

Alchemesh is licensed under [`GPL-3.0-or-later`](LICENSE), and contributions are accepted under the same terms.
