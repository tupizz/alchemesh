//! The limits that the program and its guides state are the ones that the evaluator applies.
//!
//! Each row gives a script at the limit, which must run, and one just past it, which must fail.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, spec_topic, Dialect, SPEC_PIPE};

const REFERENCE: &str = include_str!("../../../docs/reference/language-and-formats.md");
const SKILL: &str = include_str!("../../../skills/alchemesh/SKILL.md");

fn eval(script: &str) -> Result<(), String> {
    eval_script(&mut Scene::new(), Dialect::Pipe, script).map(|_| ())
}

/// `2,048` and `` `2048` `` both read as `2048`.
fn plain(text: &str) -> String {
    text.replace([',', '`'], "")
}

fn assert_limit(name: &str, limit: usize, script: impl Fn(usize) -> String) {
    eval(&script(limit)).unwrap_or_else(|e| panic!("{name}: {limit} must be allowed: {e}"));
    let err = eval(&script(limit + 1)).expect_err(name);
    assert!(err.contains(&limit.to_string()), "{name}: the error must state {limit}: {err}");
}

#[test]
fn placement_limit() {
    assert_limit("at=[...]", 512, |n| format!("p = box(1, 1, 1, at=[(2 * i, 0, 0) for i in range({n})])"));
}

#[test]
fn work_budget() {
    // `range(m)` is 2 values and m items, and each `_x` after it copies the m items and is 1 value.
    let items = 1_000_000;
    let copies = "_y = _x\n".repeat(78);
    let before = 2 + items + 78 * (1 + items);
    assert_limit("work budget", 80_000_000, |n| {
        format!("_x = range({items})\n{copies}_z = range({})", n - before - 2)
    });
}

#[test]
fn macro_depth_limit() {
    assert_limit("macro depth", 16, |n| {
        let chain: String = (1..n).map(|i| format!("def f{i}(a) = f{}(a)\n", i - 1)).collect();
        format!("def f0(a) = a\n{chain}v = f{}(1)", n - 1)
    });
}

#[test]
fn statement_limit() {
    assert_limit("statements", 4096, |n| "a = 1\n".repeat(n));
}

#[test]
fn copy_limit() {
    assert_limit("array", 256, |n| format!("p = box(1, 1, 1) | array({n}, (2, 0, 0), union=false)"));
}

#[test]
fn every_text_says_how_large_a_part_can_be_and_how_to_divide_it_more_often() {
    let limits = spec_topic("limits").expect("limits topic exists");
    for (name, text) in [("limits topic", limits), ("SKILL.md", SKILL), ("language reference", REFERENCE)] {
        let text = plain(text);
        // A cube divided 9 times is 6 * 4^9 squares, and twice as many triangles in a file.
        for phrase in ["4000000", "8000000", "epeat it for more"] {
            assert!(text.contains(phrase), "{name} does not state \"{phrase}\"");
        }
        assert!(!text.contains("200,000 faces per"), "{name} still has the old limit");
    }
    assert!(SPEC_PIPE.contains("4M faces/part"));
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, "a = box(1, 1, 1) | subsurf(4) | subsurf(1)").expect("five levels");
    assert_eq!(scene.get_part("a").expect("the part").faces.len(), 6 * 4usize.pow(5));
}

#[test]
fn every_text_states_those_limits() {
    let topic = spec_topic("limits").expect("limits topic exists");
    let texts = [
        ("spec", SPEC_PIPE, ["4096 stmts", "80000000 work units", "512 at/batch", "16 macro depth", "256 array"]),
        (
            "limits topic",
            topic,
            [
                "4096 default",
                "Work budget: 80000000 units",
                "batches: 512 items",
                "16 call depth",
                "max 256 copies",
            ],
        ),
        (
            "SKILL.md",
            SKILL,
            [
                "eval:** 4096",
                "Work budget:** 80000000 units",
                "batches:** 512 items",
                "16 call depth",
                "max 256 copies",
            ],
        ),
        (
            "language reference",
            REFERENCE,
            [
                "statement limit is 4096",
                "work budget of 80000000 units",
                "up to 512 placements",
                "nest 16 deep",
                "4096 mesh instances",
            ],
        ),
    ];
    for (name, text, phrases) in texts {
        let text = plain(text);
        for phrase in phrases {
            assert!(text.contains(phrase), "{name} does not state \"{phrase}\"");
        }
    }
}
