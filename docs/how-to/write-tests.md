# How to write tests

A test earns its place when it fails because a user would be hurt, and stays quiet otherwise.
Judge it by four questions:

1. Would it catch a real defect?
2. Would it survive a refactoring that changes no behaviour?
3. Is it fast enough to run while you work?
4. Can the next person read it without opening the code?

A test that fails the second question costs more than it gives back.

## Start with the failing test

1. Write the test for the behaviour you want. For a bug, reproduce it the way a user meets it.
2. Run it and read the failure. It has to fail for the reason you expect.
3. Make the smallest change that turns it green.
4. Clean up with the test still green.

Keep the output of step 2, because the pull request asks for it.
A test that you never saw fail may not be testing anything.

When you change old code that has no tests, first pin what it does today, then change it.

## Test what a user can observe

Go through the public API of the crate, or through the program.
Write three parts: arrange, act, assert.

```rust
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

#[test]
fn a_through_hole_leaves_a_closed_plate_with_one_tunnel() {
    let mut scene = Scene::new();
    scene.strict_manifold = true;

    eval_script(&mut scene, Dialect::Pipe, "plate = box(4, 2, 0.4) | cut(cyl(0.5, 1))")
        .expect("valid script");

    let plate = scene.get_invariants("plate").expect("plate exists");
    assert!(plate.watertight);
    assert_eq!(plate.genus, 1);
}
```

The name states the behaviour, and the expected value comes from geometry: a plate with one through hole has genus 1.

- **Take the expected value from outside the code.** Use a formula, a published case, or another reader of the file. The beam test in `alchemesh-fem` compares with Euler-Bernoulli and shows the arithmetic in a comment. Copying the current output into the assertion only proves that the code did not change.
- **Test the refusal as well.** Say what must not happen: no file written, the scene unchanged, exit code 3.
- **Check the part of a message that helps.** Assert the line number and the suggested fix. Do not lock the whole sentence.

## Choose the right level

| Level | Use it for | Where |
| --- | --- | --- |
| Crate API | Geometry, language, files. Most tests live here. | `crates/<crate>/tests/` |
| Program | Flags, exit codes, files written, MCP messages. A few per command. | `crates/alchemesh-cli/tests/`, `crates/alchemesh-mcp/tests/` |
| Every interface | The same request answered by CLI, MCP, HTTP and npm. A case is a row in a table, and so is an interface. | `tests/interfaces.mjs` |
| Printing | The `alchemesh-print` program, used from outside, and the research base. | `tests/e2e/run_e2e.py` |
| npm package | What the JavaScript package does differently from the native one. | `tests/*.mjs` |

Run the program for real, with `env!("CARGO_BIN_EXE_...")`, instead of calling a private function from `main.rs`.

A change that touches a file format needs a round trip: write, read back, compare size, unit, colour and part names.

## What we do not merge

- **A mock of our own code.** Use the real scene, the real parser and a temporary folder. Replace only what we do not control, such as Blender.
- **A function in production that only tests call.** Test through what users have, or move the helper to the test.
- **`if` or `match` that picks what to assert.** Write two tests. A loop over a table of cases is fine when every row is checked in the same way and the failure message names the row.
- **A limit on wall-clock time.** It fails when the machine is busy. Assert the work done, or put the measurement in `bench/`. A generous timeout that only detects a hang is fine.
- **Random input without a seed.** Print the seed when it fails.

Use `expect("why this must work")` or `unwrap()` inside `#[test]` functions.
Clippy refuses them in helper functions of a test file, so return a `Result` or handle the case there.

## A flaky test is a defect

On GitHub, a browser test that fails runs once more, and only that test.
When it passes the second time the job is green, and the run has a warning, "Flaky test", with its file and line.
The trace of the failure is in the artifacts of the run for 14 days.
On your machine nothing runs twice.

The second try saves a wait for the others.
It does not make the result acceptable, because the same failure can be what a visitor on a slow machine sees.

1. Open the trace and find out what happened, before you change a wait or a limit.
2. Reproduce it: slow the page with `SLOW=6 npm run test:e2e -w apps/playground -- panel`, or repeat the test with `--repeat-each`.
3. If the page is wrong, repair the page. If the test looks too early, wait for something that the page shows.

## Run them

```bash
cargo test -p alchemesh-core --test feature_extraction   # one file, while you work
cargo test -p alchemesh-core                             # the crate you changed
node tests/interfaces.mjs target/ci                      # every interface, after cargo build --profile ci --workspace
uv run --no-project --with tiktoken python tests/e2e/run_e2e.py   # printing, after cargo build --release -p alchemesh-cli -p alchemesh-mcp -p alchemesh-print
```

`cargo test` with no arguments covers only the crates in `default-members`.
The commands that CI runs are in `.github/workflows/ci.yml`; run those once before you open the pull request.

On `main`, CI does not repeat a run that proves nothing new.
When a pull request was tested in the last day with exactly the files that `main` has now, and every job passed, the run on `main` gives the address of that run and skips its jobs.
You get this when `main` did not move after the last run of your pull request, so merge `main` into your branch before that run.
In any doubt everything runs: [`scripts/green_run.py`](https://github.com/tupizz/alchemesh/blob/main/scripts/green_run.py) has the conditions.
