# How to add an operation

An operation is a word of Alchemesh-Pipe, such as `box(...)` or `| mirror(...)`.
You add one with a file in [`crates/alchemesh-lang/src/ops/`](https://github.com/tupizz/alchemesh/tree/main/crates/alchemesh-lang/src/ops) and a line in the list of [`ops/mod.rs`](https://github.com/tupizz/alchemesh/blob/main/crates/alchemesh-lang/src/ops/mod.rs).
Suggestions, argument checks, usage hints and the [reference page](../reference/operations.md) come from that file.

This guide adds `| stretch(z, 2)`, which makes a part longer along one axis.
Open an issue before you write a real one, so that we agree on the name and the arguments first.

## 1. Write the failing test

Put it in `crates/alchemesh-lang/tests/`, and take the expected values from geometry.

```rust
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

#[test]
fn a_stretched_part_is_longer_along_one_axis_only() {
    let mut scene = Scene::new();

    eval_script(&mut scene, Dialect::Pipe, "p = box(1, 2, 3) | stretch(z, 2)").expect("valid script");

    let part = scene.get_invariants("p").expect("the part exists");
    assert_eq!(part.bbox_max, [0.5, 1.0, 3.0]);
    assert!((part.volume - 12.0).abs() < 1e-9);
}
```

It fails with `unknown pipeline op 'stretch'`.

## 2. Write the file

`crates/alchemesh-lang/src/ops/stretch.rs` has the row of the operation and the code that runs it:

```rust
//! `| stretch(z, 2)`: the part, longer along one axis. A number below 1 makes it shorter.

use crate::operations::{args, step, Operation};
use alchemesh_core::math::Vec3;

const ARGUMENTS: &[&str] = &["axis: axis", "by factor: 0.001..1000"];

pub(super) const ROW: Operation = step(&["stretch"], args(2, ARGUMENTS))
    .topic("deform")
    .usage("stretch(axis, by)")
    .change(|_, mut part, given| {
        let by = given.get("by");
        part.scale(match given.get("axis") {
            'x' => Vec3::new(by, 1.0, 1.0),
            'y' => Vec3::new(1.0, by, 1.0),
            _ => Vec3::new(1.0, 1.0, by),
        });
        Ok(part)
    });
```

- `step(...)` with `.change(...)` is for `| name(...)`, which gets a part and gives a part. The function form `stretch(part, z, 2)` comes with it.
- `call(...)` with `.make(...)` is for `name(...)`, which makes a shape. [`cyl.rs`](https://github.com/tupizz/alchemesh/blob/main/crates/alchemesh-lang/src/ops/cyl.rs) is an example. End its arguments with `"rot rotate"`, `"at center"` and `"z0"`, which place every shape.
- The number in `args(2, ...)` says how many arguments can come without a name.
- The first name in the row, and the first one of each argument, is the one that we teach. The others are different spellings.
- Return an error as a text that says what is wrong. The line and the name of the operation are added for you.

### Describe the arguments

Each text has the names, then the kind, then the value when the script gives none:

| Text | Means |
| --- | --- |
| `"by factor: number"` | `by`, also written `factor`. The script has to give it. |
| `"union: yes = true"` | It is `true` unless the script says something else. |
| `"sy: number = sx"` | It is the same as `sx`, an earlier argument. |
| `"side: left/center/right = center"` | One of three words. |
| `"soft: 0..1 = 0"` | A number inside of these limits. Any other is refused. |

The kinds are in the comment of `Given`, in [`arguments.rs`](https://github.com/tupizz/alchemesh/blob/main/crates/alchemesh-lang/src/arguments.rs), with the Rust type that `given.get("name")` returns for each one.
By the time your code runs, a missing argument, an unknown name, a wrong type and a number out of its limits were already refused, with a message that names the argument.

### Say what else is true

| Add | When |
| --- | --- |
| `.cached()` | It is slow, and the same input always gives the same result. A live session then keeps the result. |
| `.refines()` | It changes a part in place. A script that gives the result a new name hears that two parts are now in the same place. |

## 3. Put it in the list

In `ops/mod.rs`, one word:

```rust
operations! {
    array,
    r#box,
    cyl,
    inset,
    mirror,
    person,
    pull,
    stretch,
}
```

## 4. Update the page and the grammar

Add the name of a step to the rule `pipe-op` of [`grammar/alchemesh_pipe.gbnf`](../../grammar/alchemesh_pipe.gbnf), which small models use to write only valid scripts.
Then run the tests of the language:

```bash
cargo test -p alchemesh-lang
```

They fail when the grammar does not have the step, and when the reference page is out of date.
For the page, the message has the `cp` command that updates it.

## 5. Check the size

The program and the WebAssembly module have [budgets](https://github.com/tupizz/alchemesh/blob/main/CONTRIBUTING.md#budgets).
Write in the pull request how many bytes the operation costs.

## An operation that is still in `pipeline.rs`

Most operations are still in the two large matches of [`pipeline.rs`](https://github.com/tupizz/alchemesh/blob/main/crates/alchemesh-lang/src/pipeline.rs), and their rows are in [`operations.rs`](https://github.com/tupizz/alchemesh/blob/main/crates/alchemesh-lang/src/operations.rs).
To move one, write its file with the same names and arguments, then delete its row and its arm of the match.
Every script has to give the same file as before, byte for byte.
