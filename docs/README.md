# Alchemesh Documentation

Alchemesh is a 3D modelling program in Rust that makes models from short scripts.
You can use it from the command line, from an AI agent over MCP, over HTTP, from JavaScript with [the npm package](how-to/embed-wasm-js.md#install-the-package), from Python with [`sandbox/alchemesh.py`](https://github.com/tupizz/alchemesh/blob/main/sandbox/alchemesh.py), and in the browser at [editor.alchemesh.dev](https://editor.alchemesh.dev).
The [README](../README.md) shows how to make a mug and export it.

These pages describe `main`.
Features marked "after 0.4.11" are missing from the published package and binaries.
For the exact list of arguments in 0.4.11, see the [operation table for that release](https://github.com/tupizz/alchemesh/blob/v0.4.11/docs/reference/operations.md).

```mermaid
flowchart LR
  subgraph Callers
    A["AI Agent (MCP / CLI)"]
    B["JS / Edge / Browser App"]
    C["HTTP Client / Sandbox"]
  end
  subgraph Surfaces["Runtime Surfaces"]
    S1["alchemesh-cli / alchemesh-mcp"]
    S2["alchemesh (WASM / workerd / edge)"]
    S3["alchemesh-server (HTTP / scratch)"]
  end
  subgraph Core["Shared Pure-Rust Core"]
    L["alchemesh-lang (Pipe / DSL / GBNF)"]
    K["alchemesh-core (f64 PolyMesh + CoW + Invariants)"]
  end
  subgraph Outputs["Verified Artifacts"]
    O1["GLB / STEP / 3MF / STL / OBJ"]
    O2["4-View PNG / 3-View SVG"]
  end
  A --> S1
  A --> S2
  B --> S2
  C --> S3
  S1 --> L
  S2 --> L
  S3 --> L
  L --> K
  K --> O1
  K --> O2
```

## Choose a starting point

| If you want to... | Start here |
| --- | --- |
| Let a coding agent install and verify Alchemesh for you | [Agent-driven setup runbook (`docs/agent-setup.md`)](agent-setup.md) |
| Build and verify your first 3D part from scratch | [Tutorial: Build your first watertight part](tutorials/first-part.md) |
| Connect Claude Code, Cursor, Codex, ChatGPT VM, or a local LLM | [How to connect AI agents (MCP, CLI, GBNF, and Sandboxes)](how-to/connect-ai-agents.md) |
| Embed `alchemesh` in Node.js, Cloudflare Workers, Edge, or browsers | [How to embed alchemesh in JS, Edge, and Browsers](how-to/embed-wasm-js.md) |
| Deploy to AWS, Cloudflare, Docker, `boat.dev`, or air-gapped VMs | [How to deploy Alchemesh (HTTP, Docker, Cloud, and Sandboxes)](how-to/deploy-http-server.md) |
| Model in millimeters/inches or clean up existing meshes | [How to work with units and process existing meshes](how-to/units-and-mesh-processing.md) |
| Compare alpha blending and light transmission | [Export transparent materials to GLB](how-to/transparent-glb-materials.md) |
| Make a machine, a character or a camera move, and save the animation | [How to make a scene move](how-to/animate-a-scene.md) |
| Move one object in a GLB you already have, with a review before saving | [How to change one object in a GLB you already have](how-to/edit-existing-glb.md) |
| Look up CLI flags, exit codes, and native vs WASM parity | [Reference: CLI](reference/cli.md) |
| Look up `Alchemesh-Pipe`, `Alchemesh-DSL`, spec topics, and formats | [Reference: Language, units, and formats](reference/language-and-formats.md) |
| Look up one operation, with every name and keyword it accepts | [Reference: Operations](reference/operations.md) |
| Look up MCP tool schemas, JS/TS/Edge API, and HTTP endpoints | [Reference: MCP, JS/TS, and HTTP APIs](reference/apis.md) |
| Understand why Alchemesh uses polyhedral invariants and strict budgets | [Explanation: Why Alchemesh exists](explanation/why-alchemesh.md) |
| Understand the workspace and transactional kernel | [Explanation: Architecture](explanation/architecture.md) |
| Decide where a change belongs before you write it | [Explanation: Engineering principles](explanation/engineering-principles.md) |
| Add a word to the language | [How to add an operation](how-to/add-an-operation.md) |
| Write a test that a reviewer will accept | [How to write tests](how-to/write-tests.md) |
| Check a diff before you open or approve a pull request | [How to review a change](how-to/review-a-change.md) |
| Sign the Mac programs and publish a version | [How to publish a release](how-to/publish-a-release.md) |

## Agent entry points

These root files are packaged inside the `alchemesh` npm tarball and tuned for coding agents:

- [`docs/agent-setup.md`](agent-setup.md): Self-contained interactive setup runbook for coding agents (with truncation guard and per-step checks).
- [`skills/alchemesh/SKILL.md`](../skills/alchemesh/SKILL.md): Drop-in agent skill with five smoke-tested `Alchemesh-Pipe` recipes.
- [`AGENTS.md`](../AGENTS.md): Compact agent workflow rules and CLI/MCP invocation guide.
- [`llms.txt`](../llms.txt): Self-contained machine-readable language cheat sheet and repository index.
- [`grammar/alchemesh_pipe.gbnf`](../grammar/alchemesh_pipe.gbnf): Formal GBNF grammar for constrained local-LLM decoding.

## Contributor docs and blueprints

- [`CONTRIBUTING.md`](https://github.com/tupizz/alchemesh/blob/main/CONTRIBUTING.md): Hard budgets for binary size, MCP tokens, strict manifoldness, and opt-in crates.
- [`ROADMAP.md`](https://github.com/tupizz/alchemesh/blob/main/ROADMAP.md): Project roadmap and milestone status.
- [`contribute/README.md`](https://github.com/tupizz/alchemesh/blob/main/contribute/README.md): Design notes for opt-in addons, such as `alchemesh-print`, which exists, and `alchemesh-ue`, which does not yet.

## Archived benchmark and engineering reports

Alchemesh inherited the six reports below from [Sculta](../NOTICE).
The project name changed in the text when the code was forked.
The measurements and comparisons describe those earlier builds.
For current size limits, see the [budgets](https://github.com/tupizz/alchemesh/blob/main/CONTRIBUTING.md#budgets).

- [Extended Benchmark Report (12 models across 9 labs)](https://github.com/tupizz/alchemesh/blob/main/docs/EXTENDED_BENCHMARK_REPORT.md)
- [Independent Automated Verification Report](https://github.com/tupizz/alchemesh/blob/main/docs/VERIFICATION_REPORT.md)
- [Phase 1.1: Blender 5.3 Architecture Audit](https://github.com/tupizz/alchemesh/blob/main/docs/PHASE1_ARCHITECTURE_AUDIT.md)
- [Phase 1.2: Headless Blender Baseline Report](https://github.com/tupizz/alchemesh/blob/main/docs/PHASE1_BASELINE_REPORT.md)
- [Phase 2.4: Command Language Ablation](https://github.com/tupizz/alchemesh/blob/main/docs/PHASE2_LANGUAGE_ABLATION.md)
- [Autoresearch Hill-Climb Log](https://github.com/tupizz/alchemesh/blob/main/docs/AUTORESEARCH_HILLCLIMB.md)
