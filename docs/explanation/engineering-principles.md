# Engineering principles

Alchemesh wants to be a Blender on steroids, built in Rust, and friendly to developers from day 0.
That means two things for the code.
It has to be fast and correct on hard geometry, and a person who arrives today has to be able to add something useful this week.

Five principles decide what we merge.
Each one comes with an example from this repository and with the point where it stops helping.

## KISS: the simplest thing that keeps the promise

Prefer the design a reader can predict.
If two behaviours are possible, choose the one that is easier to explain in an error message.

**Example.**
A rejected operation restores the scene that existed before it.
There is no partial result to describe and no cleanup to ask for, so `strict` can be the default.

**Where it stops.**
Simple is measured against the problem.
`crates/alchemesh-geometry/src/boolean.rs` has more than 9,000 lines because cutting solids with floating-point numbers is hard, and each fallback in it covers a real failure.
Splitting that file to make it look simple would make it harder to follow.

## DRY: one place for each fact

A rule, a limit or a list has one home.
Everything else reads it from there: help text, error messages, documentation checks and the other interfaces.

**Example of the cost.**
The list of file formats was written by hand in 15 source files.
They drifted: `eval --out part.pdf` was refused by an error that listed `.pdf` as supported.
The core now reads one table, and the command line, MCP, HTTP, npm and the STEP crate take names, MIME types and units from it.
TypeScript cannot read it, so `scripts/format_types.mjs` writes the type and `npm test` fails when it falls behind.

**Where it stops.**
Two pieces of code that look alike and change for different reasons are not a repetition.
The glTF and USD writers both walk faces and materials, and they should stay separate, because the formats evolve apart.
Wait for the third copy before you extract a helper, unless the copies hold a security rule or a limit.
Those get one home at once.

## Single responsibility: one reason to change

Ask who would request a change to this module.
If two unrelated people would, it holds two responsibilities.

**Example.**
`crates/alchemesh-verify` compares two GLB files and does nothing else.
It depends on no other crate here, so a bug in the kernel cannot hide itself from the check.

**Where it stops.**
Size alone is no reason to split a file.
Nor is a function with one caller, if reading it in place is easier.

## Open/closed: add by adding

When something keeps growing in the same direction, adding one more should mean a new file and one line in a table.
It should not mean editing a `match` in every interface.

**Example.**
3D printing, sheet metal and stress analysis each live in an optional crate.
None of them is linked into the main binary.
Skinning with bones and path tracing will follow them.
Animation, joints, physics for things at rest and baking belong in the engine, because a script needs them and their result goes in the same file.

**Where it stops.**
Open a point of extension when there are several real cases, and preferably after a change that hurt.
Material words are the next one: a coat or a brushed metal has to reach the language, the files and the page, and today each new word changes all of them.

## Plugins: a table the compiler checks

Here a plugin means an entry in a table built at compile time.
It carries its name, its data and its functions, and a Cargo feature can leave it out.
Nothing is loaded while the program runs.
This keeps the binaries inside their budgets, works the same in WebAssembly and lets the compiler check every plugin.

Three subjects get a table:

| Subject | State |
| --- | --- |
| File formats | [`formats/table.rs`](https://github.com/tupizz/alchemesh/blob/main/crates/alchemesh-core/src/formats/table.rs), used by the core and by every interface. [`formats/off.rs`](https://github.com/tupizz/alchemesh/blob/main/crates/alchemesh-core/src/formats/off.rs) shows a complete format. No Cargo feature leaves one out yet. |
| Language operations | [`ops/`](https://github.com/tupizz/alchemesh/blob/main/crates/alchemesh-lang/src/ops/mod.rs) has one file per operation, with its row and its code. [How to add an operation](../how-to/add-an-operation.md) shows a complete one. Most rows are still in [`operations.rs`](https://github.com/tupizz/alchemesh/blob/main/crates/alchemesh-lang/src/operations.rs), with their code in the matches of `pipeline.rs`, and a test fails when a match and the table disagree. |
| Material words | Planned, in `look.rs`: one row per word, with its limits and its name in each file format. |

**Where it stops.**
A trait with one implementation is a cost with no return.
Renderers and verifiers stay plain code until a second real one exists.
Loading plugins at run time becomes worth discussing when people ask to extend Alchemesh without rebuilding it.

## Which way dependencies point

```mermaid
flowchart TB
  I["Interfaces: CLI, MCP, HTTP, WebAssembly"] --> L["alchemesh-lang: syntax, names, evaluation"]
  I --> A["alchemesh-app: requests, exports, transactions, inspection"]
  D["Optional crates: print, cad"] --> L
  L --> C["alchemesh-core: scene, files, drawings"]
  A --> L
  A --> C
  E["Optional crates: sheet, fem, edit"] --> C
  C --> M["alchemesh-modeling: shapes and operations"]
  M --> S["alchemesh-surface: subdivision, remeshing, UV"]
  C --> R["alchemesh-raster: pixels, PNG"]
  C --> J["alchemesh-rig: joints and poses"]
  P["alchemesh-person: a body and its bends"] --> J
  P --> R
  S --> G["alchemesh-geometry: meshes, booleans, checks"]
  R --> G
  J --> G
```

- Arrows only point down. The core knows nothing about an interface.
- An interface translates a request and a response. A rule about geometry, units or formats that you are about to write in an interface belongs lower down. What two interfaces do with a scene, such as choosing a part and exporting it, belongs in `alchemesh-app`.
- A new dependency needs a reason in the pull request. The core stays pure Rust.

## Names from Sculta that stay

Alchemesh started from Sculta, and people have files and setups that use the old names.
These are read on purpose, so do not clean them up:

- Scripts that end in `.sculta`, and the environment variables `SCULTA_*` that users set, such as `SCULTA_MCP_ROOT`.
- Names inside exported files, such as `sculta_yup` in a GLB. Old and new programs read each other's files because of them.

New names start with `alchemesh`.

## When principles disagree

Correct geometry wins over everything.
After that, prefer in this order: behaviour users can predict, the [budgets](https://github.com/tupizz/alchemesh/blob/main/CONTRIBUTING.md#budgets), code that reads well, code that is short.

Say in the pull request which one you gave up and why.
